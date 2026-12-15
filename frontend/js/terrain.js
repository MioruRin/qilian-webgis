function setupTerrain(map) {
    const el = id => document.getElementById('t'+id);
    const dialog = document.getElementById('terrain');
    const view = el('View'), ctx = view.getContext('2d');
    const help = {
        corridor:'依次点选起点与终点。权重越大越倾向缓坡，容差越大走廊越宽。仅考虑地形，供初步选线。',
        elevation:'分析网格的海拔高度，单位为米。',
        slope:'坡面与水平面的夹角，0° 为平地。',
        aspect:'从格网北方向顺时针计算下坡方向，平地留空。',
        relief:'3 × 3 窗口内的最高与最低高程之差。',
        tpi:'中心高程减去周围 8 格均值。正值相对凸起，负值相对低洼。',
        tri:'中心与相邻 8 格高差平方和的平方根，值越大越崎岖。',
        shade:'西北光源，太阳高度角 45°，亮度范围 0 至 255。'
    };
    let loading = false, file, source, base, image, points = [], result, layer, job = 0;
    const isPath = () => el('Kind').value === 'corridor';
    function status(text) { el('Status').textContent = text; }
    function hideExports() {
        for (const name of ['Tif','Png','Geo','Map']) el(name).hidden = true;
    }
    function paint() {
        if (!image) return;
        view.width = image.width; view.height = image.height;
        view.style.maxWidth = (430*image.width/image.height)+'px';
        ctx.drawImage(image,0,0);
        points.forEach(([x,y],i) => {
            const r = Math.max(1,Math.min(view.width,view.height)/42);
            ctx.beginPath(); ctx.arc(x+.5,y+.5,r,0,2*Math.PI);
            ctx.fillStyle = i ? '#ff8662':'#fff'; ctx.fill();
            ctx.strokeStyle = '#102839'; ctx.lineWidth = r/4; ctx.stroke();
        });
    }
    function reset(clear=true) {
        if (!base && loading) return;
        job++;
        hideExports();
        if (clear) points = [];
        el('Params').hidden = !isPath();
        el('Help').textContent = help[el('Kind').value];
        el('Run').textContent = isPath() ? '提取走廊' : '计算指标';
        el('Run').disabled = !base || (isPath() && points.length!==2);
        if (!base) return;
        image = base;
        paint();
        el('Legend').textContent = '高程底图 · 深色低，浅色高';
        status(isPath() ? ['请在图上点选起点','请点选终点','白色为起点，橙色为终点。点击提取走廊。'][points.length] : '点击计算指标生成分析图。');
    }
    function download(id,type,data,ext,kind) {
        const a = el(id);
        a.hidden = false;
        a.href = 'data:'+type+';base64,'+data;
        a.download = (file ? file.name.replace(/\.tiff?$/i,''):'合成示例')+'_'+kind+'.'+ext;
    }
    async function run(initial) {
        loading = initial;
        const token = ++job;
        hideExports();
        el('Run').disabled = true;
        const kind = initial ? 'elevation' : el('Kind').value;
        const form = new FormData();
        if (file) form.append('file',file); else form.append('demo','1');
        form.append('kind',kind);
        if (kind==='corridor') {
            form.append('a',points[0]); form.append('b',points[1]);
            form.append('weight',el('Weight').value);
            form.append('tolerance',el('Tolerance').value);
        }
        status('正在处理地形…');
        try {
            const response = await fetch('/api/terrain',{method:'POST',body:form});
            if (response.status===413) throw Error('文件过大，请先裁剪。');
            const d = await response.json();
            if (!response.ok) throw Error(d.error || '处理失败');
            const img = new Image();
            img.src = 'data:image/png;base64,'+d.png;
            await img.decode();
            if (token!==job) return;
            el('Source').textContent = source+'　·　'+d.width+' × '+d.height+'　·　'+d.cell.toFixed(2)+' m　·　EPSG:'+d.epsg;
            if (initial) { loading = false; base = img; reset(); return; }
            image = img; result = d; paint();
            download('Tif','image/tiff',d.tif,'tif',kind);
            download('Png','image/png',d.png,'png',kind);
            if (d.geo) {
                download('Geo','application/geo+json',btoa(JSON.stringify(d.geo)),'geojson',kind);
                el('Map').hidden = !file;
                el('Legend').textContent = '红线 · 最小成本路径　　青色 · 可选走廊　　栅格导出为 0 / 1 掩膜';
                status('路径 '+(d.length/1000).toFixed(3)+' km　·　走廊 '+(d.area/1e6).toFixed(4)+' km²'+(file?'':'　·　合成示例不叠加到真实地图'));
            } else {
                el('Legend').innerHTML = d.low.toFixed(2)+'<i></i>'+d.high.toFixed(2);
                if (kind==='shade') el('Legend').querySelector('i').style.background='linear-gradient(90deg,black,white)';
                status('有效像元 '+d.count.toLocaleString()+(kind==='aspect'?'':'　·　均值 '+d.mean.toFixed(2)));
            }
        } catch (e) {
            if (job===token) status(e.message);
        } finally {
            if (job===token) {
                loading = false;
                el('Run').disabled = !base;
            }
        }
    }
    function load(f) {
        loading = false;
        file = f;
        source = f ? f.name : '合成山地 · 非实测';
        el('Source').textContent = source;
        base = image = null;
        ctx.clearRect(0,0,view.width,view.height);
        el('Legend').textContent = '';
        reset();
        if (f && f.size>64*1024**2) return status('文件超过 64 MB，请裁剪。');
        run(true);
    }
    el('Open').onclick = () => dialog.showModal();
    el('Close').onclick = () => dialog.close();
    el('Local').onclick = async ()=>{
        try {
            const r=await fetch('/data/qilian.tif');
            if(!r.ok) throw Error();
            load(new File([await r.blob()],'祁连山区域高程.tif'));
        } catch {status('高程载入失败');}
    };
    el('Demo').onclick = () => load(null);
    el('File').onchange = e => {
        if (e.target.files.length) load(e.target.files[0]);
        e.target.value = '';
    };
    el('Run').onclick = () => run(false);
    el('Reset').onclick = el('Kind').onchange = () => reset();
    el('Weight').oninput = el('Tolerance').oninput = () => {
        el('W').value = el('Weight').value;
        el('P').value = el('Tolerance').value+'%';
        reset(false);
    };
    view.onclick = e => {
        if (!base || !isPath()) return;
        if (points.length===2) points = [];
        const box = view.getBoundingClientRect();
        points.push([Math.floor((e.clientX-box.left)*view.width/box.width),
                     Math.floor((e.clientY-box.top)*view.height/box.height)]);
        reset(false);
    };
    el('Remove').onclick = () => {
        if (layer) layer.remove();
        layer = null;
        el('Remove').hidden = true;
    };
    el('Map').onclick = () => {
        el('Remove').click();
        layer = L.geoJSON(result.geo,{style:f=>f.properties.kind==='route'
            ? {weight:3,color:'#ff5e45'}:{weight:1,color:'#1beada',fillOpacity:.45}}).addTo(map);
        map.fitBounds(layer.getBounds(),{padding:[24,24],maxZoom:17});
        el('Remove').hidden = false;
        dialog.close();
    };
    reset();
}
