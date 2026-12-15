function setupAtlas(state,defs,ensure,hide,stopMeasure){
 const map=state.map, panel=document.querySelector('#atlas'), home=panel.parentElement;
 const $=s=>panel.querySelector(s);
 const colors=['#e55066','#cc789c','#229ec3','#2985a8','#de9c3c','#859986','#f36952','#06ad80','#8562ca','#cd5263'];
 const keys=['boundary','watersheds','rivers','lakes','roads','provinces','stations','wildlife','plants','human_activities'];
 panel.innerHTML=`<div class="atlasHead">图层管理 <small id="layerCount"></small><button id="closeAtlas">×</button></div>
 <div class="segment"><button id="relief">山地晕渲</button><button id="sat">卫星影像</button></div>
 <div class="segment"><button id="vectors" class="on">专题图层</button><button id="spectral">波段与指数</button></div>
 <div id="vectorList">${keys.map((k,i)=>(i===0?'<h4>地理要素</h4>':i===6?'<h4>监测点位</h4>':'')+
 '<label class="vrow"><i style="background:'+colors[i]+'"></i>'+defs[k].label+'<input type="checkbox" data-key="'+k+'"></label>').join('')}</div>
 <div id="bands" hidden><div class="actions"><button id="sample">模拟示例</button><button id="upload">导入影像</button></div>
 <input hidden type="file" accept=".tif,.tiff" id="stack"><p id="source">多波段 GeoTIFF · 最多 16 波段<br>指数计算请使用 0–1 反射率。</p>
 <div id="channels"></div></div>
 <button id="probe">⊕　地图探针</button><p id="probeHint"></p>`;
 const overview=document.querySelector('#overview');
 overview.innerHTML=`<small>QILIAN MOUNTAINS　 /　01</small><h2>公园概览</h2><div class="metric"><b>50,200</b> km²　公园面积</div>
 <div class="split"><span></span></div><div class="pair">甘肃 34,400 <span>青海 15,800</span></div>
 <div class="kpis"><div><b>8</b>监测站</div><div><b>19</b>植物点</div><div><b>305</b>活动点</div></div>
 <h3>植被指数 <small>NDVI　2013 – 2022</small></h3><div id="trend"></div>
 <div class="actions"><button id="showDem">地形分析 ↗</button><button id="showPair">双期对比 ↗</button></div>`;
 document.querySelector('#showDem').onclick=()=>document.querySelector('#tOpen').click();
 document.querySelector('#showPair').onclick=()=>document.querySelector('#compareOpen').click();
 fetch('/api/ndvi').then(r=>r.json()).then(d=>{
   const chart=echarts.init(document.querySelector('#trend'));
   chart.setOption({grid:{top:14,left:32,right:19,bottom:26},tooltip:{trigger:'axis'},xAxis:{type:'category',data:d.years,boundaryGap:false,axisLabel:{fontSize:10},axisLine:{show:false},axisTick:{show:false}},yAxis:{min:.4,max:.8,interval:.2,axisLabel:{fontSize:10},splitLine:{lineStyle:{color:'#e2e8e3'}}},series:[{type:'line',name:'年度均值',data:d.series.ndvi_mean,itemStyle:{color:'#137764'},symbolSize:6,areaStyle:{color:new echarts.graphic.LinearGradient(0,0,0,1,[{offset:0,color:'#76cfaa'},{offset:1,color:'#ffffff'}])}}]});
   new ResizeObserver(()=>{if(chart.getDom().clientWidth)chart.resize()}).observe(chart.getDom());
 });
 state.updateAtlas=()=>{
   const sat=map.hasLayer(state.baseImagery);
   $('#sat').classList.toggle('on',sat); $('#relief').classList.toggle('on',!sat);
   panel.querySelectorAll('[data-key]').forEach(el=>el.checked=!!state.layerVisible[el.dataset.key]);
   $('#layerCount').textContent=keys.filter(k=>state.layerVisible[k]).length+' / 10';
 };
 state.closeAtlas=()=>{home.append(panel);panel.classList.remove('floating');};
 state.openAtlas=()=>{
   if(panel.classList.contains('floating')) return state.closeAtlas();
   if(state.module==='home'&&!document.querySelector('.hideLeft')) return $($('#bands').hidden?'#spectral':'#vectors').click();
   document.querySelector('#mapRegion').append(panel);panel.classList.add('floating');state.updateAtlas();
 };
 $('#closeAtlas').onclick=state.closeAtlas;
 $('#sat').onclick=()=>{if(!map.hasLayer(state.baseImagery))document.querySelector('#baseToggle').click()};
 $('#relief').onclick=()=>{if(map.hasLayer(state.baseImagery))document.querySelector('#baseToggle').click()};
 $('#vectorList').onchange=e=>e.target.checked?ensure(e.target.dataset.key):hide(e.target.dataset.key);
 for(const key of ['vectors','spectral']) $('#'+key).onclick=()=>{
   const v=key==='vectors';$('#bands').hidden=v;$('#vectorList').hidden=!v;
   $('#vectors').classList.toggle('on',v);$('#spectral').classList.toggle('on',!v);
 };
 let scene, layers=[], probe=false, seq=0, heights;
 const heightReady=fetch('/data/height.bin').then(r=>r.arrayBuffer()).then(buf=>heights=new Int16Array(buf)).catch(()=>null);
 const roles=['蓝','绿','红','近红外','短波红外 1','短波红外 2'];
 const nd=(a,b)=>Math.abs(a+b)<1e-7?NaN:(a-b)/(a+b);
 const indices=[
 ['NDVI 植被',[3,2],nd],['NDWI 水体',[1,3],nd],['NDMI 水分',[3,4],nd],
 ['NDBI 建成区',[4,3],nd],['NBR 燃烧',[3,5],nd],['GNDVI 绿光',[3,1],nd],
 ['NDSI 积雪',[1,4],nd],['SAVI 土壤调节',[3,2],(n,r)=>1.5*(n-r)/(n+r+.5)],
 ['EVI 增强植被',[3,2,0],(n,r,b)=>2.5*(n-r)/(n+6*r-7.5*b+1)]];
 const pane=map.createPane('spectral');pane.style.zIndex=350;pane.style.pointerEvents='none';
 const badge=document.createElement('button');
 badge.id='activeRaster';badge.hidden=true;
 document.querySelector('#mapRegion').append(badge);
 badge.onclick=()=>{clear();panel.querySelectorAll('.bandRow input[type=checkbox]').forEach(el=>el.checked=false)};
 function clear(){badge.hidden=true;layers.forEach(l=>l.overlay?.remove());layers=[];map.closePopup();}
 function render(l){
   const {width:w,height:h,bounds}=scene;
   const canvas=document.createElement('canvas'); canvas.width=w;canvas.height=h;
   const ctx=canvas.getContext('2d'),img=ctx.createImageData(w,h);
   for(let i=0;i<w*h;i++){
     const v=l.data[i]; if(!Number.isFinite(v))continue;
     const t=Math.max(0,Math.min(1,(v-l.min)/(l.max-l.min||1)));
     const a=t<.5?[154,70,39]:[247,235,177], b=t<.5?[247,235,177]:[0,99,74];
     for(let c=0;c<3;c++) img.data[4*i+c]=l.index?a[c]+(b[c]-a[c])*(t<.5?2*t:2*t-1):255*t;
     img.data[4*i+3]=255;
   }
   ctx.putImageData(img,0,0);
   l.overlay=L.imageOverlay(canvas.toDataURL(),scene.extent,{pane:'spectral',opacity:.85});
 }
 function build(){
   clear();
   const bands=scene.bands;
   const mapping=Array.from(panel.querySelectorAll('#mapping select'),s=>+s.value);
   bands.forEach((data,i)=>{
      let min=Infinity,max=-Infinity;
      for(const v of data)if(Number.isFinite(v)){min=Math.min(min,v);max=Math.max(max,v)}
      layers.push({name:'B'+(i+1)+' '+roles.filter((_,j)=>mapping[j]===i).join(' '),data,min,max});
   });
   for(const [name,ids,fn] of indices){
     const src=ids.map(j=>bands[mapping[j]]);
     if(src.includes(undefined)||new Set(src).size!==ids.length)continue;
     const data=Float32Array.from(src[0],(_,i)=>fn(...src.map(a=>a[i])));
     layers.push({name,data,index:true,min:-1,max:1});
   }
   $('#rows').innerHTML=layers.map((l,i)=>(i===bands.length?'<h4>指数　−1　棕 → 黄 → 绿　1</h4>':'')+
   '<div class="bandRow"><label><input type="checkbox"> '+l.name+'</label><input aria-label="透明度" type="range" min="0" max="100" value="85"></div>').join('');
   panel.querySelectorAll('.bandRow').forEach((row,i)=>{
     const l=layers[i], [check,alpha]=row.querySelectorAll('input');
     check.onchange=()=>{
       if(!l.overlay) render(l);
       l.overlay.setOpacity(+alpha.value/100);
       if(check.checked)l.overlay.addTo(map).bringToFront();else l.overlay.remove();
       const active=layers.filter(v=>v.overlay && map.hasLayer(v.overlay)).sort((a,b)=>a.order-b.order);
       if(check.checked)l.order=performance.now();
       const top=check.checked?l:active[active.length-1];
       badge.hidden=!top;
       if(top)badge.textContent=(scene.demo?'模拟 · ':'导入 · ')+top.name+'　× 清除栅格';
     };
     alpha.oninput=()=>l.overlay?.setOpacity(+alpha.value/100);
   });
 }
 async function load(file){
    const token=++seq,body=new FormData();
    if(file)body.append('file',file);else body.append('demo','1');
    $('#source').textContent='载入中…';clear();scene=null;$('#channels').replaceChildren();
    try{
      const res=await fetch('/api/spectrum',{method:'POST',body});
      if(!res.ok)throw Error('请使用带坐标系的 GeoTIFF，≤64 MB、16 波段、1600 万像元');
      const d=await res.json();if(seq!==token)return;
      d.bands=d.bands.map(s=>new Float32Array(Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer));
      const [x,y,X,Y]=d.bounds;
      d.extent=[[x,y],[X,Y]].map(pt=>L.CRS.EPSG3857.unproject(L.point(pt)));
      d.demo=!file;scene=d;
      $('#source').textContent=(file?file.name:'祁连山 · 高程衍生模拟光谱')+' · '+d.width+'×'+d.height+' · 单波段灰度，后开启的图层在上';
      $('#channels').innerHTML='<details id="mapping"><summary>波段对应关系 · 请核对</summary>'+roles.map((r,i)=>'<label>'+r+'<select><option value="-1">无</option>'+d.bands.map((_,j)=>'<option value="'+j+'" '+(i===j?'selected':'')+'>B'+(j+1)+'</option>').join('')+'</select></label>').join('')+'</details><div id="rows"></div>';
      $('#mapping').onchange=build;build();
      map.fitBounds(d.extent,{padding:[20,20]});
      panel.querySelectorAll('.bandRow input[type=checkbox]')[d.bands.length>=4?d.bands.length:0].click();
    }catch(e){if(token===seq)$('#source').textContent=e.message;}
 }
 $('#sample').onclick=()=>load(null);
 $('#upload').onclick=()=>$('#stack').click();
 $('#stack').onchange=e=>{if(e.target.files.length)load(e.target.files[0]);e.target.value=''};
 function endProbe(){
   probe=false;map.getContainer().classList.remove('select-area');map.getContainer().style.cursor='';
   $('#probe').textContent='⊕　地图探针';$('#probeHint').textContent='';map.closePopup();
 }
 state.endProbe=endProbe;
 $('#probe').onclick=()=>{
   if(probe)return endProbe();
   stopMeasure();state.clearSpatial();probe=true;
   map.getContainer().classList.add('select-area');map.getContainer().style.cursor='crosshair';
   $('#probe').textContent='退出探针';$('#probeHint').textContent='点击地图读取数值 · Esc 退出';
 };
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&probe)endProbe()});
 map.on('click',async e=>{
    await heightReady;
    if(!probe)return;
    let html='<b>像元探针</b>　'+e.latlng.lng.toFixed(4)+'° E　'+e.latlng.lat.toFixed(4)+'° N';
    const xy=map.project(e.latlng,7),hx=Math.floor(xy.x)-96*256,hy=Math.floor(xy.y)-47*256;
    if(heights&&hx>=0&&hx<1792&&hy>=0&&hy<1280)html+='<p>区域高程约 '+heights[hy*1792+hx]+' m · 约 1 km 网格</p>';
    if(scene){
      html+=scene.demo?'<strong>模拟光谱 · 非实测</strong>':'<strong>导入影像 · 分析网格</strong>';
      const p=L.CRS.EPSG3857.project(e.latlng),[x,y,X,Y]=scene.bounds;
      const col=Math.floor((p.x-x)/(X-x)*scene.width),row=Math.floor((Y-p.y)/(Y-y)*scene.height);
      if(col>=0&&row>=0&&col<scene.width&&row<scene.height){
        html+='<div class="readings">'+layers.map(l=>{
          const v=l.data[row*scene.width+col];return '<div>'+l.name+'<b>'+(Number.isFinite(v)?v.toFixed(4):'—')+'</b></div>'
        }).join('')+'</div>';
      }else html+='<p>超出栅格范围</p>';
    }else html+='<p>请在「波段与指数」载入示例或影像。</p>';
    L.popup({maxWidth:360,minWidth:280,autoPanPaddingTopLeft:[60,90],className:'atlasPopup'}).setLatLng(e.latlng).setContent(html).openOn(map);
 });
}
