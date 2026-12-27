"use strict";
// Offline art contract, bounded loading, shared screen transform and exact top-face hits.
const OrchestraScene={manifest:null,ready:false,disabled:false,images:new Map(),bytes:0,loads:0,geometry:null,warning:""};
function orchestraManifest(m) {
    const point=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
    const polygon=p=>Array.isArray(p)&&p.length>=3&&p.length<=96&&p.every(point);
    const file=p=>typeof p==="string"&&/^[a-z0-9_/-]+\.png$/.test(p)&&!p.includes("..")&&!p.startsWith("/");
    if(!m||m.schema_version!==1||!point(m.canvas)||!m.canvas.every(v=>Number.isInteger(v)&&v>0&&v<=4096)||
       !Array.isArray(m.sections)||m.sections.length!==17||!Array.isArray(m.resources)||m.resources.length>64||!point(m.conductor_px))throw Error("Invalid hall manifest");
    const paths=new Set(),ids=new Set();let bytes=0;
    for(const r of m.resources) {
        if(!r||!file(r.path)||paths.has(r.path)||!point(r.size)||!r.size.every(v=>Number.isInteger(v)&&v>0&&v<=4096))throw Error("Invalid hall resource");
        paths.add(r.path);bytes+=r.size[0]*r.size[1]*4;
    }
    if(bytes>32*1024*1024)throw Error("Hall images exceed 32 MiB");
    for(const mode of ["dark","light"])if(!paths.has(m.background && m.background[mode]))throw Error("Missing hall background");
    if(m.background_rect) {
        const r=m.background_rect;
        if(!Array.isArray(r)||r.length!==4||!r.every(Number.isInteger)||r[0]>0||r[1]!==0||r[2]<m.canvas[0]||r[2]>4096||r[3]!==m.canvas[1]||r[0]+r[2]<m.canvas[0])throw Error("Invalid architecture overscan");
        for(const mode of ["dark","light"]) {const image=m.resources.find(v=>v.path===m.background[mode]);if(image.size[0]!==r[2]||image.size[1]!==r[3])throw Error("Overscan image dimensions");}
    }
    if(!Array.isArray(m.foreground)||m.foreground.length>4)throw Error("Invalid hall foreground");
    for(const layer of m.foreground) {
        if(!layer||!Array.isArray(layer.rect)||layer.rect.length!==4||!layer.rect.every(v=>Number.isInteger(v)&&v>=0)||
           layer.rect[2]<1||layer.rect[3]<1||layer.rect[0]+layer.rect[2]>m.canvas[0]||layer.rect[1]+layer.rect[3]>m.canvas[1])throw Error("Invalid foreground crop");
        for(const mode of ["dark","light"])if(!paths.has(layer.images&&layer.images[mode]))throw Error("Missing foreground image");
    }
    for(const s of m.sections) {
        if(!s||!/^[a-z][a-z0-9_]{0,63}$/.test(s.id)||ids.has(s.id)||!polygon(s.polygon_px)||
           !point(s.anchor_px)||!Array.isArray(s.rect)||s.rect.length!==4||!s.rect.every(v=>Number.isInteger(v)&&v>=0)||s.rect[2]<1||s.rect[3]<1||
           s.rect[0]+s.rect[2]>m.canvas[0]||s.rect[1]+s.rect[3]>m.canvas[1]||
           !Array.isArray(s.reflection_px)||!s.reflection_px.every(polygon)||!Number.isInteger(s.draw_order))throw Error("Invalid hall section");
        for(const p of s.polygon_px)if(p[0]<s.rect[0]-1||p[1]<s.rect[1]-1||p[0]>s.rect[0]+s.rect[2]+1||p[1]>s.rect[1]+s.rect[3]+1)throw Error("Hall cap outside crop");
        for(const mode of ["dark","light"])if(!paths.has(s.images && s.images[mode]))throw Error("Missing independent hall cap");
        if(s.glow_paths_px&&(!Array.isArray(s.glow_paths_px)||s.glow_paths_px.length!==3||!s.glow_paths_px.every(polygon)))throw Error("Invalid molded-edge lighting paths");
        ids.add(s.id);
    }
    return m;
}
function orchestraSceneFail(e) {
    const a=OrchestraScene;a.disabled=true;a.ready=false;a.images.clear();a.bytes=0;a.geometry=null;a.warning=String(e);
    console.log("Classical 2.5D: using stable 2D chart: "+e);
}
function orchestraSceneInit() {
    const a=OrchestraScene;if(a.manifest||a.disabled)return;
    try {
        const root=THEME_ROOT+"assets\\orchestra-25d\\",raw=utils.ReadTextFile(root+"manifest.json",65001);
        if(raw.length>262144)throw Error("Hall manifest too large");
        a.manifest=orchestraManifest(JSON.parse(raw));
        // Preload once, at startup; no disk access/image creation in paint callbacks.
        const jobs=a.manifest.resources.slice();let inflight=0;
        const pump=()=>{
            if(a.disabled)return;
            while(inflight<2&&jobs.length) {
                const r=jobs.shift();inflight++;
                d2d.LoadImageAsyncV2(0,root+r.path.replace(/\//g,"\\")).then(img=>{
                    if(a.disabled)return;
                    if(!img||img.Width!==r.size[0]||img.Height!==r.size[1])throw Error("Hall image dimensions: "+r.path);
                    a.images.set(r.path,img);a.bytes+=img.Width*img.Height*4;a.loads++;
                }).catch(orchestraSceneFail).then(()=>{
                    inflight--;if(a.disabled)return;
                    if(!jobs.length&&!inflight){a.ready=true;console.log("Classical 2.5D ready: "+a.loads+" images / "+a.bytes+" RGBA bytes");window.Repaint();}
                    else pump();
                });
            }
        };pump();
    }catch(e){orchestraSceneFail(e);}
}
function orchestraContains(poly,x,y) {
    let inside=false;
    for(let i=0,j=poly.length-2;i<poly.length;j=i,i+=2) {
        const ax=poly[j],ay=poly[j+1],bx=poly[i],by=poly[i+1];
        const cross=(x-ax)*(by-ay)-(y-ay)*(bx-ax);
        if(Math.abs(cross)<.0001&&x>=Math.min(ax,bx)&&x<=Math.max(ax,bx)&&y>=Math.min(ay,by)&&y<=Math.max(ay,by))return true;
        if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)inside=!inside;
    }
    return inside;
}
function orchestraFit(x,y,w,h,canvas) {
    // Preserve the whole architecture and lower forecourt, never crop the canopy.
    const scale=Math.min(w/canvas[0],h/canvas[1]);
    return {scale,ox:x+(w-canvas[0]*scale)/2,oy:y+(h-canvas[1]*scale)/2,cover:false};
}
function orchestraGeometry(x,y,w,h,layout) {
    const a=OrchestraScene,m=a.manifest;
    if(!a.ready||a.disabled||!m||w<dp(700)||h<dp(300))return null;
    const fit=orchestraFit(x,y,w,h,m.canvas);
    if(fit.scale<.38*dp(100)/100)return null;
    const key=JSON.stringify([x,y,w,h,dp(100),typeof TEXT_SCALE==="number"?TEXT_SCALE:1,typeof FONT_FAMILY==="undefined"?"":FONT_FAMILY]);
    if(a.geometry&&a.geometry.key===key&&a.geometry.layout===layout)return a.geometry;
    const meta=new Map((OrchestraChart.config||chartDefault()).sections.map(s=>[s.id,s]));
    const project=p=>[fit.ox+p[0]*fit.scale,fit.oy+p[1]*fit.scale];
    const g={key,hall25d:true,x,y,w,h,layout,...fit,sections:[],canvas:m.canvas};
    for(const row of m.sections.slice().sort((a,b)=>a.draw_order-b.draw_order)) {
        const s=layout.sections.find(s=>s.id===row.id)||{id:row.id,name:row.id.toUpperCase(),family:row.family};
        const poly=row.polygon_px.map(project).flat(),p=project(row.anchor_px);
        const xs=poly.filter((_,i)=>i%2===0),ys=poly.filter((_,i)=>i%2===1);
        const item={s,meta:meta.get(row.id),art:row,polygon:poly,p,bbox:[Math.min(...xs),Math.min(...ys),Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys)],
            reflections:row.reflection_px.map(face=>face.map(project).flat()),seats:[]};
        if(!item.meta)throw Error("Unknown hall section ID: "+row.id);
        orchestraPresentation(item,fit.scale);
        if(row.glow_paths_px)item.glowPaths=row.glow_paths_px.map(path=>path.map(project).flat());
        item.glowPaths=item.glowPaths.map(path=>{
            const safe=[];
            for(let i=0;i<path.length;i+=2){let px=path[i],py=path[i+1];for(let n=0;n<12&&!orchestraContains(poly,px,py);n++){px+=(p[0]-px)*.06;py+=(p[1]-py)*.06;}safe.push(px,py);}
            return safe;
        });
        g.sections.push(item);
    }
    g.conductor=project(m.conductor_px);
    if(g.sections.some(s=>s.bbox[1]<y+dp(12)||s.bbox[1]+s.bbox[3]>y+h))return null;
    return a.geometry=g;
}
function orchestraHitAt(g,x,y) {
    if(!g||!g.hall25d)return null;
    for(let i=g.sections.length-1;i>=0;i--)if(orchestraContains(g.sections[i].polygon,x,y))return g.sections[i];
    return null;
}
