function setupSpatial(state, resize, stopMeasure) {
    const map = state.map;
    const box = document.createElement('details');
    box.id = 'spatial';
    box.innerHTML = `<summary>空间工具</summary>
    <div><button id="foldLeft">左侧栏</button><button id="foldRight">右侧栏</button><button id="baseToggle">开启影像</button></div>
    <form><input placeholder="站名、编号或经度,纬度" aria-label="搜索定位"><button>定位</button></form>
    <div><button id="rect">框选统计</button><button id="poly">多边形测量</button>
    <button id="done">完成</button><button id="wipe">清除</button></div>
    <output aria-live="polite"></output><a hidden download="区域统计.geojson">导出区域与统计</a>`;
    document.getElementById('mapRegion').append(box);
    const find = s=>box.querySelector(s);
    const say = msg=>find('output').textContent=msg;
    const group = L.layerGroup().addTo(map);
    let points=[], mode='', version=0;
    for (const side of ['Left','Right']) {
        find('#fold'+side).onclick = ()=>{
            document.querySelector('.app-main').classList.toggle('hide'+side);
            map.invalidateSize(); resize();
        };
    }
    find('#baseToggle').onclick = e=>{
        const visible = map.hasLayer(state.baseImagery);
        for (const layer of [state.baseImagery,state.baseLabel]) visible ? layer.remove() : layer.addTo(map);
        state.updateAtlas();
        e.target.textContent = visible ? '开启影像':'关闭影像';
    };
    function clear() {
        state.endProbe?.();
        version++; mode=''; points=[]; group.clearLayers(); say('');
        map.getContainer().classList.remove('select-area'); map.getContainer().style.cursor='';
        find('a').hidden=true;
    }
    state.clearSpatial=clear;
    find('#wipe').onclick=clear;
    const layers=['stations','wildlife','plants','human_activities'];
    const names=['监测站','相机点','植物点','活动点'];
    const load=async name=>{
        const r=await fetch('/api/geojson/'+name);
        if (!r.ok) throw Error();
        return (await r.json()).features;
    };
    find('form').onsubmit=async e=>{
        e.preventDefault(); stopMeasure(); clear();
        const id=version, q=find('input').value.trim().toLowerCase();
        if(!q) return say('请输入站名或坐标');
        const pair=q.split(/[,，\s]+/);
        if(pair.length===2 && pair.every(v=>v && Number.isFinite(+v))) {
            const [x,y]=pair.map(Number);
            if(Math.abs(x)>180 || Math.abs(y)>85) return say('坐标超出地图范围');
            map.setView([y,x],13);
            L.marker([y,x]).addTo(group);
            return say('已定位至 '+x+', '+y);
        }
        try {
            const hits=(await load('stations')).filter(f=>[f.properties.name,f.properties.id].some(v=>String(v).toLowerCase().includes(q)));
            if(id!==version) return;
            if(!hits.length) return say('未匹配监测站');
            const markers=L.geoJSON(hits,{onEachFeature:(f,l)=>{
                const label=document.createElement('span');
                label.textContent=f.properties.name;
                l.bindTooltip(label,{permanent:true});
            }}).addTo(group);
            map.fitBounds(markers.getBounds(),{maxZoom:13});
            say('匹配 '+hits.length+' 站');
        } catch {if(id===version) say('站点加载失败');}
    };
    function start(type) {
        stopMeasure(); clear(); mode=type;
        map.closePopup(); map.getContainer().classList.add('select-area'); map.getContainer().style.cursor='crosshair';
        say(type==='rect'?'依次点击矩形的两个对角':'依次点击顶点，至少三个，最后点完成');
    }
    find('#rect').onclick=()=>start('rect');
    find('#poly').onclick=()=>start('poly');
    const cross=(a,b,c)=>(b.lng-a.lng)*(c.lat-a.lat)-(b.lat-a.lat)*(c.lng-a.lng);
    async function finish(){
        if(!mode || points.length<3) return say('请先选定区域');
        const id=++version;
        const ring=points.concat(points[0]);
        let sum=0;
        for(let i=0;i<points.length;i++){
            const a=ring[i],b=ring[i+1];
            for(let j=i+2;j<points.length;j++){
                const c=ring[j],d=ring[j+1];
                if(cross(a,b,c)*cross(a,b,d)<0 && cross(c,d,a)*cross(c,d,b)<0)
                    return say('边界交叉，请清除后重绘');
            }
            const rad=Math.PI/180;
            sum+=(b.lng-a.lng)*rad*(Math.sin(a.lat*rad)+Math.sin(b.lat*rad));
        }
        const area=Math.abs(sum)*6371.0088**2/2;
        if(!area) return say('面积为零，请重新选区');
        mode=''; map.getContainer().classList.remove('select-area'); map.getContainer().style.cursor='';
        group.clearLayers();
        const polygon=L.polygon(points,{color:'#37e6ca'}).addTo(group);
        const info='球面面积约 '+area.toFixed(4)+' km²';
        say(info+' · 统计中');
        function contains(f) {
            const [x,y]=f.geometry.coordinates;
            let inside=false;
            for(let i=1;i<ring.length;i++){
                const a=ring[i-1],b=ring[i];
                if((a.lat>y)!==(b.lat>y) && x<(b.lng-a.lng)*(y-a.lat)/(b.lat-a.lat)+a.lng) inside=!inside;
            }
            return inside;
        }
        try {
            const sets=await Promise.all(layers.map(load));
            if(id!==version) return;
            const counts=sets.map(s=>s.filter(contains).length);
            say(info+' · '+counts.map((v,i)=>names[i]+' '+v).join(' / '));
            const feature=polygon.toGeoJSON(9);
            feature.properties={area_km2:area,...Object.fromEntries(layers.map((k,i)=>[k,counts[i]]))};
            find('a').href='data:application/geo+json;charset=utf-8,'+encodeURIComponent(JSON.stringify(feature));
            find('a').hidden=false;
        } catch {if(id===version) say(info+' · 点位统计失败');}
    }
    find('#done').onclick=finish;
    map.on('click',e=>{
        if(!mode) return;
        points.push(e.latlng);
        if(mode==='rect' && points.length===2) {
            const [a,b]=points;
            if(a.lat===b.lat || a.lng===b.lng) {points.pop();return say('请另选一个对角');}
            points=[a,L.latLng(a.lat,b.lng),b,L.latLng(b.lat,a.lng)];
            return finish();
        }
        group.clearLayers();
        L.polyline(points,{color:'#37e6ca',interactive:false}).addTo(group);
        points.forEach(p=>L.circleMarker(p,{radius:4,interactive:false}).addTo(group));
    });
}

