"use strict";
// Interpolate the painted sheets, never the render request sizes. Ink uses the same rectangle.
function scorePaperMove(dx,dy,scale=1,duration=175){
    const v=ScoreView;
    ScoreMotion.paper=null;
    if(REDUCE_MOTION||ScoreKeys.instant||v.pen||!v.readerOnly||!v.data||(!dx&&!dy&&scale===1))return;
    ScoreMotion.paper={dx,dy,scale,duration,start:performance.now(),doc:v.data.document_id};
    scoreAnimateFor(duration);
}
function scorePaperZoom(from,to){
    if(!from||!to)return;
    const scale=from.w/to.w;
    if(scale>=.74&&scale<=1.35&&Math.abs(from.x-to.x)<W*.28){
        scorePaperMove(from.x-to.x*scale,from.y-to.y*scale,scale);
    }else{
        // Switching between overview and fit-width should never sweep several screens.
        const k=scale>1 ? .07 : -.07;
        scorePaperMove(-W*k/2,-H*k/2,1+k);
    }
}
function scorePaperTransform(){
    const m=ScoreMotion.paper;
    if(!m)return null;
    const elapsed=(performance.now()-m.start)/m.duration;
    if(REDUCE_MOTION||elapsed>=1||m.doc!==ScoreView.data?.document_id){
        ScoreMotion.paper=null;return null;
    }
    const k=1-easeOutCubic(elapsed);
    return {x:m.dx*k,y:m.dy*k,scale:1+(m.scale-1)*k};
}
function scorePaperAt(page,t){
    if(!t)return page;
    return {...page,x:page.x*t.scale+t.x,y:page.y*t.scale+t.y,w:page.w*t.scale,h:page.h*t.scale};
}

// Keep a strip of the actual visible spreads. A new turn starts at the last painted
// offsets, including when the incoming spread reverses back out of the viewport.
function scoreGroupReady(pages){
    return pages.every(p=>scorePageImage(p)||ScoreHost.failedImages.has(scoreImageKey(p)));
}
function scoreDragOffset(){
    const v=ScoreView,g=v.gesture;
    return !REDUCE_MOTION&&g?.kind==="read"&&g.moved?v.mouse.x-g.x:0;
}
function scoreSpreadFrame(l,now){
    const pages=l.shown,w=l.viewport.w,ready=scoreGroupReady(pages);
    let s=ScoreMotion.spread;
    if(!s||s.groups!==l.groups){
        s=ScoreMotion.spread={groups:l.groups,target:pages,layers:[{pages,x:0}]};
    }
    l.waiting=!ready;
    // Keep the old spread readable until decoding finishes. The loader always
    // follows l.shown, even while a different set of pages is on screen.
    const hold=!ready&&s.target!==pages&&scoreGroupReady(s.target);
    const dx=scoreDragOffset();
    if(REDUCE_MOTION||ScoreView.pen||s.snap){
        if(!hold)s.target=pages;
        s.layers=[{pages:s.target,x:0}];
        s.turn=null;s.drag=false;
    }else if(dx&&s.target===pages&&!s.turn&&ready){
        const side=-Math.sign(dx),neighbor=l.groups[pages[0].group+side]?.pages;
        if(neighbor&&scoreGroupReady(neighbor)){
            const x=Math.max(-w,Math.min(w,dx));
            s.layers=[{pages,x},{pages:neighbor,x:x+side*w}];
        }else{
            s.layers=[{pages,x:0}];
        }
        s.drag=true;
    }else if(!hold&&(s.target!==pages||s.drag)){
        const dir=Math.sign(pages[0].index-s.target[0].index);
        const strip=s.layers.slice();
        let dest=strip.find(a=>a.pages===pages);
        if(!dest){
            const edge=dir>0?Math.max(...strip.map(a=>a.x)):Math.min(...strip.map(a=>a.x));
            dest={pages,x:edge+dir*w};
            strip.push(dest);
        }
        s.target=pages;s.drag=false;s.turn=null;
        if(dest.x&&ready&&strip.every(a=>scoreGroupReady(a.pages))){
            const ms=Math.max(175,Math.min(360,240*Math.abs(dest.x)/w));
            s.turn={strip,dx:dest.x,start:now,ms};
            scoreAnimateFor(ms);
        }else s.layers=[{pages,x:0}];
    }
    if(!hold)s.snap=false;
    if(s.turn){
        // The same smoothstep as the instrument chart keeps the middle of a wide turn readable.
        const t=s.turn,k=chartSmooth((now-t.start)/t.ms);
        const offset=Math.round(t.dx*k);
        if(k===1){
            s.layers=[{pages:s.target,x:0}];s.turn=null;
        }else s.layers=t.strip.map(a=>({pages:a.pages,x:a.x-offset})).filter(a=>Math.abs(a.x)<w);
    }
    const opacity=scoreValue("spread:"+s.target[0].number,hold||ready?1:0,145);
    const visible=[];
    for(const a of s.layers)for(const p of a.pages){
        const x=p.x+a.x;
        if(x+p.w>l.viewport.x&&x<l.viewport.x+w)visible.push(a.x?{...p,x}:p);
    }
    l.opacity=opacity;
    return visible;
}

// Rectangles are page-relative. Blend only neighboring bars on one system;
// crossing a system break must never highlight the notes in between.
function scoreMarkChange(previous,current,now){
    const s=ScoreFollow,last=ScoreMotion.mark;
    ScoreMotion.mark=null;
    if(REDUCE_MOTION||fb.IsPaused||!previous||!current||s.index.timed[s.index.timed.indexOf(previous)+1]!==current)return;
    const from=s.index.measures.get(previous.measure_id),to=s.index.measures.get(current.measure_id);
    const [x,y,w,h]=from.rect,[nx,ny,nw,nh]=to.rect;
    const slide=!from.page_only&&!to.page_only&&from.page===to.page&&nx>x&&
        Math.abs(nx-x-w)<Math.min(w,nw)*.6&&Math.abs(ny+nh/2-y-h/2)<Math.min(h,nh)*.35;
    const rect=slide&&last?.slide?scoreMarkRect(last,now):from.rect;
    const ms=slide?175:145;
    ScoreMotion.mark={from,to,rect,slide,start:now,ms};
    scoreAnimateFor(ms);
}
function scoreMarkRect(mark,now){
    const k=chartSmooth((now-mark.start)/mark.ms);
    return mark.rect.map((n,i)=>n+(mark.to.rect[i]-n)*k);
}
