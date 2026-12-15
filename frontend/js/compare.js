(() => {
    const panel=document.getElementById('ndviCompare');
    const get=s=>panel.querySelector(s);
    document.getElementById('compareOpen').onclick=()=>panel.showModal();
    get('#closeCompare').onclick=()=>panel.close();
    const form=get('form'), slider=get('[type=range]'), toggle=get('#diffView');
    const [right,left]=panel.querySelectorAll('img');
    let data, diff=false, epoch=0;
    const draw=()=>{
        right.src='data:image/png;base64,'+(diff?data.png:data.after);
        left.src='data:image/png;base64,'+data.before;
        left.hidden=diff;
        slider.parentElement.hidden=diff;
        toggle.textContent=diff?'返回卷帘':'查看变化分区';
        slider.oninput();
    };
    slider.oninput=()=>left.style.clipPath='inset(0 '+(100-slider.value)+'% 0 0)';
    toggle.onclick=()=>{diff=!diff;draw();};
    form.oninput=()=>{
        epoch++;
        get('section').hidden=true;
        get('output').textContent='';
    };
    get('#pairDemo').onclick=()=>run(null);
    form.onsubmit=e=>run(e);
    async function run(e){
        e?.preventDefault();
        form.oninput();
        const token=epoch;
        const body=new FormData(form);
        if(!e)body.append('demo','1');
        body.append('kind','compare');
        get('output').textContent='正在对齐两期影像…';
        try {
            if(body.get('before').size+body.get('after').size>64*1024**2) throw Error('请裁剪至合计 64 MiB 以内');
            const res=await fetch('/api/terrain',{method:'POST',body});
            const d=await res.json();
            if(token!==epoch) return;
            if(!res.ok) throw Error(d.error||'无法分析');
            data=d; diff=false; slider.value=50;
            get('output').textContent=(e?'':'模拟示例 · 非实测 · ')+'后期减前期 · 平均变化 '+d.mean.toFixed(4)+' · 分辨率 '+d.cell.toFixed(1)+' m · '+d.areas.map((a,i)=>['橙色下降','灰色稳定','绿色上升'][i]+' '+a.toFixed(4)+' km²').join(' / ');
            get('a').href='data:image/tiff;base64,'+d.tif;
            get('section').hidden=false;
            draw();
        } catch(err) {if(token===epoch) get('output').textContent=err.message;}
    };
})();
