"""Run from project root with python -m unittest discover -s backend."""
import base64
import io
import unittest

import numpy as np
from rasterio import Affine
from rasterio.io import MemoryFile
from rasterio.warp import transform

from app import app
from terrain import analyze, corridor, index


TR = Affine(30,0,420000,0,-30,4270000)


class TerrainTests(unittest.TestCase):
    def test_plane(self):
        z = np.tile(np.arange(7.)*30,(7,1))
        for kind,expected in [('aspect',270),('slope',45),('tpi',0),
                              ('relief',60),('tri',30*np.sqrt(6))]:
            np.testing.assert_allclose(index(z,30,kind)[1:-1,1:-1],expected)
        self.assertTrue(np.isnan(index(z*0,30,'aspect')).all())
        self.assertAlmostEqual(index(z*0,30,'shade')[1,1],255/np.sqrt(2))

    def test_mask_and_path(self):
        z = np.zeros((7,7))
        opts = dict(a='0,3',b='6,3',kind='corridor',tolerance=0)
        d = analyze(z,TR,32647,opts)
        self.assertAlmostEqual(d['length'],180)
        self.assertAlmostEqual(d['area'],7*900)
        opts['tolerance']=50
        self.assertGreater(corridor(z,TR,32647,opts)[2]['area'],d['area'])
        with MemoryFile(base64.b64decode(d['tif'])) as mem, mem.open() as src:
            self.assertEqual(src.transform,TR)
            self.assertEqual(src.crs.to_epsg(),32647)
            self.assertEqual(src.read(1).sum(),7)
        line = d['geo']['features'][-1]['geometry']
        lon,lat = line['coordinates'][0]
        x,y = transform(4326,32647,[lon],[lat])
        np.testing.assert_allclose([x[0],y[0]],(420015,4269895),rtol=0,atol=.02)

    def test_nodata(self):
        z = np.zeros((6,6))
        z[:,2] = np.nan
        for a,b in [('0,0','5,5'),('2,2','4,4'),('1,1','1,1'),('-1,1','1,1')]:
            with self.assertRaises(ValueError):
                corridor(z,TR,32647,dict(a=a,b=b))
        z[4,2] = 0
        mask,path,_ = corridor(z,TR,32647,dict(a='0,0',b='5,0'))
        self.assertIn((420075,4269865),path)
        self.assertEqual(mask[:,2].sum(),1)

    def test_upload(self):
        with MemoryFile() as mem:
            with mem.open(driver='GTiff',height=80,width=900,dtype='int16',count=1,
                          crs=4326,transform=Affine(.0002,0,100,0,-.0002,38),nodata=-9999) as src:
                src.write(np.tile(np.arange(900,dtype='int16'),(80,1)),1)
            data = mem.read()
        client = app.test_client()
        for kind in ('elevation','slope','aspect','tri','tpi','relief','shade'):
            r = client.post('/api/terrain',data=dict(file=(io.BytesIO(data),'dem.tif'),kind=kind))
            self.assertEqual(r.status_code,200,r.status)
            self.assertLessEqual(r.json['width'],512)
            self.assertEqual(r.json['epsg'],32647)
        r = client.post('/api/terrain',data=dict(file=(io.BytesIO(b'bad'),'bad.tif')))
        self.assertEqual(r.status_code,400)

    def test_indicators(self):
        for code in ('STOCK','EVI'):
            r = app.test_client().get('/api/remote-sensing?indicator='+code)
            self.assertEqual(r.json['count'],8)
    def test_change(self):
        def scene(values):
            with MemoryFile() as mem:
                with mem.open(driver='GTiff',height=3,width=3,dtype='float32',count=1,
                              crs=32647,transform=TR) as src:
                    src.write(np.tile(values,(3,1)).astype('float32'),1)
                return io.BytesIO(mem.read()),'scene.tif'
        r=app.test_client().post('/api/terrain',data=dict(kind='compare',threshold='.05',
            before=scene([.3,.3,.3]),after=scene([.1,.32,.5])))
        self.assertEqual(r.status_code,200)
        np.testing.assert_allclose(r.json['areas'],[.0027]*3)
        with MemoryFile(base64.b64decode(r.json['tif'])) as mem, mem.open() as src:
            np.testing.assert_allclose(src.read(1)[0],[-.2,.02,.2],atol=1e-6)
