"use strict";
// Offline Blender atlas player. Recording time is the only animation phase clock.
// Pure contract/state functions are also exercised under Node; no score parser changes.
function classicalAnimationValidate(m) {
    const integer=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
    const file=s=>typeof s==="string" && /^[a-zA-Z0-9_.-]+\.png$/.test(s) && !s.includes("..");
    if(!m || m.schema_version!==1 || !Array.isArray(m.canvas) || m.canvas.length!==2 ||
       !m.canvas.every(v=>integer(v,1,4096)) || !integer(m.frames,2,60) || !integer(m.columns,1,8) ||
       !Number.isFinite(m.period) || m.period<.5 || m.period>10 || !file(m.background) ||
       !Array.isArray(m.groups) || !m.groups.length || m.groups.length>64 ||
       !Array.isArray(m.stations) || m.stations.length>160) throw Error("Invalid orchestra animation manifest");
    const ids=new Set(),stations=new Set(),sections=new Set(),files=new Set([m.background]),metadata=new Set();
    let bytes=m.canvas[0]*m.canvas[1]*4;
    for(const g of m.groups) {
        if(!g || typeof g.id!=="string" || !/^[a-z][a-z0-9_.]{0,95}$/.test(g.id) || ids.has(g.id) ||
           !/^[a-z][a-z0-9_]{0,63}$/.test(g.section_id) || !file(g.file) || !Array.isArray(g.rect) || g.rect.length!==4 ||
           !g.rect.every(v=>integer(v,0,4096)) || g.rect[2]<1 || g.rect[3]<1 ||
           g.rect[0]+g.rect[2]>m.canvas[0] || g.rect[1]+g.rect[3]>m.canvas[1] ||
           !Number.isFinite(g.phase) || g.phase<0 || g.phase>=1 || !Array.isArray(g.stations) || !g.stations.length) throw Error("Invalid animation group");
        if(files.has(g.file)) throw Error("Duplicate atlas filename");
        files.add(g.file);ids.add(g.id);sections.add(g.section_id);
        if(!integer(g.frame_count,m.frames+1,2*m.frames+1) || (g.section_id!=="conductor" && g.frame_count!==m.frames+1)) throw Error("Invalid frame count");
        const aw=g.rect[2]*m.columns,ah=g.rect[3]*Math.ceil(g.frame_count/m.columns);
        if(aw>4096 || ah>4096) throw Error("Atlas too large");
        bytes+=aw*ah*4;
        for(const id of g.stations) {
            if(typeof id!=="string" || stations.has(id)) throw Error("Duplicate animation station");
            stations.add(id);
        }
    }
    for(const s of m.stations) {
        const group=s && m.groups.find(g=>g.id===s.group);
        if(!s || !stations.has(s.id) || !group || !group.stations.includes(s.id) || group.section_id!==s.section_id ||
           !Array.isArray(s.head_px) || s.head_px.length!==2 || !s.head_px.every(Number.isFinite) ||
           !Array.isArray(s.rect_px) || s.rect_px.length!==4 || !s.rect_px.every(Number.isFinite)) throw Error("Invalid station mapping");
        if(metadata.has(s.id)) throw Error("Duplicate station metadata");
        metadata.add(s.id);
    }
    if(metadata.size!==stations.size-1 || !stations.has("conductor")) throw Error("Incomplete station metadata");
    // All idles share the same bounded cache; refuse an export that would thrash.
    if(bytes>64*1024*1024) throw Error("Animation atlas cache budget exceeded");
    return m;
}
function classicalAnimationFrame(m,g,activity,seconds,playing,reduce,energy=0) {
    const valid=activity && ["test","score_sync","score_unreviewed"].includes(activity.source);
    const active=valid && Array.isArray(activity.sections) && activity.sections.includes(g.section_id);
    if(!playing || reduce || !Number.isFinite(seconds) || seconds<0 || !valid) return 0;
    // Conductor has independent energy-modulated amplitude, not an instrument ID.
    if(g.section_id!=="conductor" && !active) return 0;
    const phase=((seconds/m.period+g.phase)%1+1)%1;
    const frame=1+Math.floor(phase*m.frames)%m.frames;
    return frame+(g.section_id==="conductor" && energy>.45 && g.frame_count===2*m.frames+1?m.frames:0);
}
function classicalAnimationRect(m,g,frame) {
    return [(frame%m.columns)*g.rect[2],Math.floor(frame/m.columns)*g.rect[3],g.rect[2],g.rect[3]];
}
const HallAnimation={manifest:null,disabled:false,cache:new Map(),queue:[],inflight:0,bytes:0,loads:0,errors:0,paints:0,
    root:null,budget:64*1024*1024,maxInflight:2,lastPaintCost:0,geometry:null};
function hallAnimationInit() {
    if(HallAnimation.manifest || HallAnimation.disabled) return;
    try {
        HallAnimation.root=THEME_ROOT+"assets\\classical\\animation\\";
        const raw=utils.ReadTextFile(HallAnimation.root+"manifest.json",65001);
        if(raw.length>262144) throw Error("Manifest too large");
        HallAnimation.manifest=classicalAnimationValidate(JSON.parse(raw));
    } catch(e) {
        HallAnimation.disabled=true;
        console.log("Classical animation: safe vector fallback: "+e);
    }
}
function hallAnimationImage(file,w,h) {
    const a=HallAnimation;
    if(a.disabled) return null;
    const old=a.cache.get(file);
    if(old) return old.image;
    a.cache.set(file,{image:null});a.queue.push({file,w,h});hallAnimationPump();return null;
}
function hallAnimationPump() {
    const a=HallAnimation;
    while(!a.disabled && a.inflight<a.maxInflight && a.queue.length) {
        const job=a.queue.shift();a.inflight++;
        d2d.LoadImageAsyncV2(0,a.root+job.file).then(img=>{
            if(!img || img.Width!==job.w || img.Height!==job.h) throw Error("Atlas dimensions: "+job.file);
            if(a.disabled) return;
            const bytes=img.Width*img.Height*4;
            if(a.bytes+bytes>a.budget) throw Error("Atlas cache budget");
            a.cache.set(job.file,{image:img});a.bytes+=bytes;a.loads++;
        }).catch(e=>{
            a.errors++;a.disabled=true;a.queue.length=0;a.cache.clear();a.bytes=0;
            console.log("Classical animation: safe vector fallback: "+e);
        }).then(()=>{
            a.inflight--;hallAnimationPump();
            if(!a.disabled && !a.inflight && !a.queue.length) console.log("Classical animation ready: "+a.loads+" images, "+a.bytes+" decoded RGBA bytes (64 MiB budget)");
            window.Repaint();
        });
    }
}
function hallAnimationGeometry(m,x,y,w,h) {
    const key=[x,y,w,h].join("|");
    if(HallAnimation.geometry && HallAnimation.geometry.key===key) return HallAnimation.geometry;
    const scale=Math.min(w/m.canvas[0],h/m.canvas[1]), ox=x+(w-m.canvas[0]*scale)/2,oy=y+(h-m.canvas[1]*scale)/2;
    const sections=Hall.layout.sections.map(s=>{
        const points=m.stations.filter(p=>p.section_id===s.id).map(p=>[ox+p.head_px[0]*scale,oy+p.head_px[1]*scale]);
        if(!points.length) throw Error("Unmapped section: "+s.id);
        const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
        const left=Math.min(...xs)-dp(8),right=Math.max(...xs)+dp(8),top=Math.min(...ys)-dp(7),bottom=Math.max(...ys)+dp(15);
        return {s,p:[(left+right)/2,(top+bottom)/2],sw:right-left,sh:bottom-top,seats:points};
    });
    return HallAnimation.geometry={key,animated:true,scale,ox,oy,sections};
}
function hallDrawAnimatedScene(gr,x,y,w,h,activity) {
    if((Hall.effectiveTemplate||Hall.template)!=="symphony" || w<dp(80) || h<dp(65)) return false;
    hallAnimationInit();const a=HallAnimation,m=a.manifest;
    if(a.disabled || !m) return false;
    const started=performance.now();
    const background=hallAnimationImage(m.background,...m.canvas),images=[];
    for(const g of m.groups) images.push(hallAnimationImage(g.file,g.rect[2]*m.columns,g.rect[3]*Math.ceil(g.frame_count/m.columns)));
    // Never mix vector characters with a partially ready photographic stage.
    if(!background || images.some(img=>!img)) return false;
    const geometry=hallAnimationGeometry(m,x,y,w,h),{scale,ox,oy}=geometry;
    Hall.geometry=geometry;
    const draw=(img,rect,source)=>gr.DrawImage(img,ox+rect[0]*scale,oy+rect[1]*scale,rect[2]*scale,rect[3]*scale,...source);
    draw(background,[0,0,...m.canvas],[0,0,...m.canvas]);
    for(let i=0;i<m.groups.length;i++) {
        const group=m.groups[i],frame=classicalAnimationFrame(m,group,activity,fb.PlaybackTime,fb.IsPlaying,REDUCE_MOTION,Hall.light);
        draw(images[i],group.rect,classicalAnimationRect(m,group,frame));
    }
    // Existing full-mix lighting remains a distinct runtime overlay.
    gr.FillSolidRect(ox,oy,m.canvas[0]*scale,m.canvas[1]*scale,withAlpha(C.accent,.015+Hall.light*.09));
    for(const item of geometry.sections) {
        const hot=hover && hover.id==="hall-section" && hover.data===item.s.id,selected=Hall.selected===item.s.id;
        if(hot||selected) for(const p of item.seats) box(gr,p[0]-dp(5),p[1]-dp(5),dp(10),dp(16),withAlpha(C.accent,.65));
        // Per-seat hit regions avoid large overlapping section rectangles. Register
        // in image depth order so foreground sections win just like the sprites.
    }
    for(const group of m.groups) {
        const item=geometry.sections.find(s=>s.s.id===group.section_id);
        if(item) for(const id of group.stations) {
            const s=m.stations.find(p=>p.id===id),r=s.rect_px;
            hits.add("hall-section",ox+r[0]*scale,oy+r[1]*scale,Math.max(dp(10),r[2]*scale),Math.max(dp(16),r[3]*scale),item.s.id);
        }
    }
    a.paints++;a.lastPaintCost=performance.now()-started;return true;
}
function hallAnimationDiagnostics() {
    const a=HallAnimation;
    return {enabled:!!a.manifest&&!a.disabled,ready:a.loads===a.cache.size&&a.loads>0,
        images:a.loads,decodedBytes:a.bytes,budgetBytes:a.budget,pending:a.queue.length,inflight:a.inflight,
        errors:a.errors,paintCalls:a.paints,lastPaintMs:a.lastPaintCost};
}
