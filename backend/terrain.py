"""Small-area DEM analysis. All distances and elevations are in metres."""
import base64
import io
import math
from heapq import heappop, heappush
from threading import BoundedSemaphore

import numpy as np
from flask import Blueprint, request
from PIL import Image
from rasterio import Affine
from rasterio.errors import RasterioError
from rasterio.features import shapes
from rasterio.io import MemoryFile
from rasterio.warp import calculate_default_transform, reproject, transform, transform_geom

terrain = Blueprint('terrain', __name__)
slots = BoundedSemaphore(2)
LIMIT = 512


def load_dem(file,target=None):
    payload = file.read()
    if len(payload) > 64*1024**2:
        raise ValueError('文件超过 64 MB，请裁剪')
    with MemoryFile(payload) as mem, mem.open(driver='GTiff') as src:
        if src.driver != 'GTiff' or src.count != 1 or not src.crs:
            raise ValueError('请选择带坐标系的单波段 DEM GeoTIFF')
        if src.width * src.height > 16_000_000 or src.dtypes[0].startswith('complex'):
            raise ValueError('请裁剪至 1600 万像元以内的实数 DEM')
        b = src.bounds
        (lon,), (lat,) = transform(src.crs, 4326, [(b.left+b.right)/2], [(b.top+b.bottom)/2])
        if not (-80 <= lat <= 84 and -180 <= lon <= 180):
            raise ValueError('影像中心超出 UTM 范围')
        crs = (32600 if lat >= 0 else 32700) + min(60, int((lon+180)//6)+1)
        tr, w, h = calculate_default_transform(src.crs, crs, src.width, src.height, *b)
        factor = max(1, w/LIMIT, h/LIMIT)
        tr = Affine(tr.a*factor,0,tr.c,0,tr.e*factor,tr.f)
        w, h = math.ceil(w/factor), math.ceil(h/factor)
        if min(w, h) < 3 or max(w,h) > LIMIT or tr.a * max(w,h) > 500000:
            raise ValueError('请使用跨度小于 500 km、宽高至少 3 像元的研究区')
        if target is not None:
            (h,w),tr,crs = target
        a = src.read(1, masked=True, out_dtype='float32').filled(np.nan)
        a *= src.scales[0]
        a += src.offsets[0]
        a[~np.isfinite(a)] = np.nan
        dem = np.empty((h,w), dtype='float32')
        reproject(a, dem, src_transform=src.transform, src_crs=src.crs,
                  dst_transform=tr, dst_crs=crs, src_nodata=np.nan, dst_nodata=np.nan)
        return dem, tr, crs


def example():
    y,x = np.mgrid[-1:1:300j,-1:1:420j]
    z = 2750 + 600*np.exp(-60*(x-.16*np.sin(y*5))**2)*(1-.96*np.exp(-55*(y-.3)**2))
    z += 90*np.cos(6*y+2*x)+40*np.sin(11*x+4*y)+100*y
    return z.astype('float32'), Affine(30,0,420000,0,-30,4270000), 32647


def index(z, cell, kind):
    if kind in ('elevation','delta_ndvi'):
        return z
    # One-sided derivatives at edges and alongside missing cells.
    p = np.pad(z,1,constant_values=np.nan)
    def derivative(a,b):
        valid = np.isfinite(a) & np.isfinite(b)
        return (np.where(np.isfinite(b),b,z)-np.where(np.isfinite(a),a,z))/(cell*np.where(valid,2,1))
    east = derivative(p[1:-1,:-2],p[1:-1,2:])
    south = derivative(p[:-2,1:-1],p[2:,1:-1])
    grade = np.hypot(east,south)
    grade[~np.isfinite(z)] = np.nan
    if kind == 'slope':
        return np.degrees(np.arctan(grade))
    if kind == 'aspect':
        return np.where(grade>0, np.degrees(np.arctan2(-east,south))%360, np.nan)
    if kind == 'shade':
        return np.clip(255*(1+(east+south)/math.sqrt(2))/np.sqrt(2*(1+grade**2)),0,255)
    win = np.lib.stride_tricks.sliding_window_view(p,(3,3))
    if kind == 'relief':
        return win.max((2,3))-win.min((2,3))
    delta = win-z[:,:,None,None]
    if kind == 'tpi':
        return -delta.sum((2,3))/8
    if kind == 'tri':
        return np.sqrt((delta**2).sum((2,3)))
    raise ValueError('未知地形指标')


def distances(cost, start):
    h,w = cost.shape
    values = cost.ravel().tolist()
    dist = [math.inf]*len(values)
    prev = [-1]*len(values)
    dist[start] = 0
    queue = [(0,start)]
    moves = [(dy,dx,math.hypot(dx,dy)/2) for dx in (-1,0,1) for dy in (-1,0,1) if dx or dy]
    while queue:
        d,i = heappop(queue)
        if d != dist[i]:
            continue
        y,x = divmod(i,w)
        for dy,dx,f in moves:
            if not (0<=x+dx<w and 0<=y+dy<h):
                continue
            if dx and dy and not (math.isfinite(values[i+dx]) and math.isfinite(values[i+dy*w])):
                continue
            j = i+dy*w+dx
            new = d+(values[i]+values[j])*f
            if new < dist[j]:
                dist[j],prev[j] = new,i
                heappush(queue,(new,j))
    return np.array(dist).reshape(cost.shape),prev


def corridor(z,tr,crs,params):
    weight = float(params.get('weight',5))
    tolerance = float(params.get('tolerance',10))
    if not (0<=weight<=100 and 0<=tolerance<=100):
        raise ValueError('坡度权重和容差应在 0 至 100 之间')
    h,w = z.shape
    def point(key):
        x,y = map(int,params.get(key,'').split(','))
        if not (0<=x<w and 0<=y<h and np.isfinite(z[y,x])):
            raise ValueError('端点位于无数据区，请重新选点')
        return y*w+x
    a,b = point('a'),point('b')
    if a == b:
        raise ValueError('请选两个不同像元')
    grade = np.tan(np.radians(index(z,tr.a,'slope')))
    cost = (1+weight*grade**2)*tr.a
    da,prev = distances(cost,a)
    best = da.flat[b]
    if not np.isfinite(best):
        raise ValueError('无可达路径，请检查 NoData 隔断')
    db,_ = distances(cost,b)
    mask = da+db <= best*(1+tolerance/100+1e-10)
    path = []
    while b!=-1:
        path.append((tr.c+tr.a*(b%w+.5),tr.f+tr.e*(b//w+.5)))
        b = prev[b]
    path.reverse()
    length = sum(math.dist(i,j) for i,j in zip(path,path[1:]))
    def feature(g,kind):
        return dict(type='Feature',properties=dict(kind=kind,weight=weight,tolerance=tolerance,
                    demo='demo' in params),geometry=transform_geom(crs,4326,g,precision=7))
    features = [feature(g,'corridor') for g,v in shapes(mask.astype('uint8'),mask=mask,transform=tr)]
    features.append(feature(dict(type='LineString',coordinates=path),'route'))
    return mask, path, dict(length=length,area=float(mask.sum()*tr.a**2),
                            geo=dict(type='FeatureCollection',features=features))


def encode(buf):
    return base64.b64encode(buf).decode('ascii')


def analyze(z,tr,crs,params):
    kind = params.get('kind','elevation')
    result = dict(cell=tr.a,epsg=crs,width=z.shape[1],height=z.shape[0])
    data = index(z,tr.a,'elevation' if kind=='corridor' else kind)
    valid = np.isfinite(data)
    if not valid.any():
        raise ValueError('无有效像元，平地没有坡向')
    vals = data[valid]
    lo,hi = map(float,(vals.min(),vals.max()))
    result.update(low=lo,high=hi,mean=float(vals.mean()),count=int(vals.size))
    scale = np.linspace(lo,hi if hi>lo else lo+1,5)
    colors = [(18,57,76),(26,120,119),(142,176,110),(198,159,105),(252,245,222)]
    if kind=='shade':
        colors = [(i,i,i) for i in (0,64,128,192,255)]
    rgba = np.zeros((*data.shape,4),dtype='uint8')
    for i,channel in enumerate(zip(*colors)):
        rgba[:,:,i][valid] = np.interp(vals,scale,channel)
    rgba[:,:,3][valid] = 255
    if kind=='corridor':
        mask,path,extra = corridor(z,tr,crs,params)
        result.update(extra)
        rgba[mask,:3] = .35*rgba[mask,:3] + np.array([10,157,146])
        for x,y in path:
            col,row = (x-tr.c)/tr.a,(y-tr.f)/tr.e
            rgba[int(row),int(col)] = [255,68,49,255]
        data = np.where(valid,mask.astype(float),np.nan)
    buf = io.BytesIO()
    Image.fromarray(rgba).save(buf,format='PNG')
    result['png'] = encode(buf.getvalue())
    with MemoryFile() as mem:
        with mem.open(driver='GTiff',width=z.shape[1],height=z.shape[0],count=1,
                      dtype='float32',crs=crs,transform=tr,nodata=np.nan,compress='deflate') as dst:
            dst.write(data.astype('float32'),1)
            dst.set_band_description(1,kind)
            dst.update_tags(source='synthetic' if 'demo' in params else ('NDVI' if kind=='delta_ndvi' else 'DEM'),**dict(params))
        result['tif'] = encode(mem.read())
    return result


@terrain.post('/api/terrain')
def run():
    if not slots.acquire(blocking=False):
        return {'error':'计算繁忙，请稍后重试'},429
    try:
        if request.form.get('kind') == 'compare':
            if 'demo' in request.form:
                from pathlib import Path
                a,tr,crs=load_dem(io.BytesIO((Path(__file__).parent.parent/'frontend/data/qilian.tif').read_bytes()))
                y,x=np.indices(a.shape)
                v=.12+.65*np.exp(-((a-3200)/700)**2)
                return change(v,v+.12*np.sin(x/55)*np.cos(y/40),tr,crs,float(request.form['threshold']),True)
            if not all(k in request.files for k in ('before','after')):
                raise ValueError('请选择两期影像')
            return compare(request.files['before'],request.files['after'],float(request.form['threshold']))
        if request.form.get('kind') == 'delta_ndvi':
            raise ValueError('请选择两期影像')
        if 'demo' in request.form:
            dem = example()
        elif 'file' in request.files:
            dem = load_dem(request.files['file'])
        else:
            return {'error':'请选择 DEM'},400
        return analyze(*dem,request.form)
    except ValueError as exc:
        return {'error':str(exc)},400
    except (RasterioError,OverflowError,TypeError,OSError):
        return {'error':'无法读取 DEM，请检查文件及坐标系'},400
    finally:
        slots.release()

def compare(first, second, threshold):
    """Compute later minus earlier NDVI on the first scene's analysis grid."""
    if not 0 <= threshold <= 2:
        raise ValueError('变化阈值应在 0 到 2 之间')
    a,tr,crs = load_dem(first)
    b,_,_ = load_dem(second, (a.shape,tr,crs))
    return change(a,b,tr,crs,threshold,False)


def change(a,b,tr,crs,threshold,demo):
    if not 0<=threshold<=2:
        raise ValueError('阈值应在 0 到 2 之间')
    valid = np.isfinite(a) & np.isfinite(b)
    if not valid.any():
        raise ValueError('两期影像没有共同有效区域')
    if np.any(np.abs(a[valid])>1) or np.any(np.abs(b[valid])>1):
        raise ValueError('请提供已缩放至 [-1,1] 的 NDVI，并正确设置 NoData')
    diff = np.where(valid,b-a,np.nan)
    d = analyze(diff,tr,crs,{'kind':'delta_ndvi','threshold':threshold,**({'demo':'1'} if demo else {})})
    def preview(data,colors,breaks):
        rgba = np.zeros((*a.shape,4),dtype='uint8')
        for i,c in enumerate(zip(*colors)):
            rgba[:,:,i][valid] = np.interp(data[valid],breaks,c)
        rgba[:,:,3][valid] = 255
        buf = io.BytesIO()
        Image.fromarray(rgba).save(buf,format='PNG')
        return encode(buf.getvalue())
    palette = [(24,64,139),(192,154,101),(241,221,144),(83,173,101),(3,65,46)]
    d['before'],d['after'] = [preview(x,palette,[-1,0,.25,.55,1]) for x in (a,b)]
    cls = (diff>threshold).astype(int)-(diff < -threshold).astype(int)
    d['png'] = preview(cls,[(210,97,59),(217,223,216),(16,139,105)],[-1,0,1])
    d['areas'] = [float(np.count_nonzero((cls==i)&valid)*tr.a**2/1e6) for i in (-1,0,1)]
    return d

@terrain.post('/api/spectrum')
def spectrum():
    """Return co-registered float32 bands in Web Mercator for browser probing."""
    from pathlib import Path
    if not slots.acquire(blocking=False):
        return {'error':'服务繁忙，请稍后再试'},429
    try:
        demo = 'demo' in request.form
        raw = ((Path(__file__).parent.parent/'frontend/data/qilian.tif').read_bytes()
               if demo else request.files['file'].read())
        with MemoryFile(raw) as mem, mem.open(driver='GTiff') as src:
            if not src.crs or src.driver!='GTiff' or src.width*src.height>16000000 or src.count>16:
                raise ValueError('需带坐标系的 GeoTIFF，最多 16 波段、1600 万像元')
            tr,w,h = calculate_default_transform(src.crs,3857,src.width,src.height,*src.bounds)
            k = max(1,w/512,h/512)
            w,h = round(w/k),round(h/k)
            if min(w,h)<2:
                raise ValueError('影像范围过窄')
            tr = Affine(tr.a*k,0,tr.c,0,tr.e*k,tr.f)
            bands=[]
            for i in range(src.count):
                a=src.read(i+1,masked=True,out_dtype='float32').filled(np.nan)
                a*=src.scales[i]
                a+=src.offsets[i]
                b=np.empty((h,w),dtype='<f4')
                reproject(a,b,src_transform=src.transform,src_crs=src.crs,dst_transform=tr,
                          dst_crs=3857,src_nodata=np.nan,dst_nodata=np.nan)
                bands.append(b)
            if demo:
                z=bands[0]
                v=np.exp(-((z-3250)/800)**2)
                bands=[.16-.1*v,.18-.06*v,.23-.18*v,.24+.31*v,.34-.21*v,.27-.19*v]
            return dict(width=w,height=h,bounds=[tr.c,tr.f+h*tr.e,tr.c+w*tr.a,tr.f],
                        bands=[encode(b.astype('<f4').tobytes()) for b in bands])
    except (ValueError,RasterioError,OSError,KeyError):
        return {'error':'请检查 GeoTIFF 坐标系、波段数（≤16）和尺寸（≤1600 万像元）'},400
    finally:
        slots.release()
