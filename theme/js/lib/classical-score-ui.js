"use strict";
const ScoreView={readerOnly:true,data:null,index:null,document:null,path:"",hash:null,scroll:0,pan:0,zoom:1,fit:"page",follow:false,annotate:false,
    sidebar:"",thumbs:true,sources:false,browsing:null,selected:"",gesture:null,layout:null,notice:"导入 PDF 总谱，开始阅读",undo:[],saving:false,
    focusPage:0,pen:false,ink:[],inkError:"",motion:null,lastOccurrence:"",flashUntil:0,mouse:{x:0,y:0},candidate:null,
    sideMotion:null,sideProgress:1,sideClosing:"",sideOffset:0};
function scoreWake(){window.Repaint();clock.wake();}
function scoreNotice(text){
    const v=ScoreView;v.notice=String(text);
    if(v.data&&v.readerOnly&&!scoreOverlay()&&!scoreLanding()){
        v.feedback=v.notice;
        if(v.feedbackTimer)window.ClearTimeout(v.feedbackTimer);
        v.feedbackTimer=window.SetTimeout(()=>{v.feedback="";v.feedbackTimer=0;scoreWake();},3800);
    }
    scoreWake();
}
function scorePalette(){
    const emphasis=((C.bg>>>16)&255)>150?deviceMix(C.accent,C.fg,.46):C.accent;
    return {fg:C.fg,muted:C["text-muted"]||C["fg-soft"],accent:C.accent,emphasis,screen:C.bg,edge:C["line-dim"]||C.hair};
}
function scoreText(gr,text,x,y,w,color=scorePalette().fg){scoreLabel(gr,text,x,y,w,scoreUnit(22),10,700,color);}
function scoreInside(r,x,y){return r&&x>=r.x&&x<=r.x+r.w&&y>=r.y&&y<=r.y+r.h;}
// Pack full-height pages into spreads. At a larger zoom, keep one continuous vertical strip.
function scoreReaderGeometry(shell){
    const v=ScoreView,m=dp(12),w=W-2*m,thin=w<scoreUnit(860),gap=dp(8),pad=dp(4);
    const toolbar={x:m,y:0,w,h:scoreUnit(thin?63:33)};
    const viewport={x:m,y:toolbar.h+pad,w,h:Math.max(1,H-toolbar.h-2*pad)};
    const source=v.document?v.document.pages:v.data.pages;
    const spread=v.fit==="page"&&v.zoom===1,cache=ScoreMotion.layout;
    // Only the visible sheet transforms change during animation. Keep the PDF layout stable.
    if(cache&&cache.source===source&&cache.pages.length===source.length&&cache.w===w&&cache.m===m&&
       cache.toolbar.h===toolbar.h&&cache.viewport.h===viewport.h&&cache.gap===gap&&
       cache.fit===v.fit&&cache.zoom===v.zoom&&cache.pan===v.pan&&cache.scroll===v.scroll){
        if(spread&&source.length)cache.shown=cache.groups[cache.pages[Math.min(v.focusPage,source.length-1)].group].pages;
        return cache;
    }
    const pages=[],groups=[];
    let position=0,group=null,pageWidth=0;
    for(const page of source){
        const base=v.fit==="width"?w:Math.min(w,viewport.h*page.width/page.height);
        const pw=base*v.zoom,ph=pw*page.height/page.width;
        const p={number:page.number,w:pw,h:ph,index:pages.length};
        if(spread){
            if(!group||group.width+gap+pw>w+.01){
                group={width:0,pages:[]};groups.push(group);
            }
            if(group.pages.length)group.width+=gap;
            p.group=groups.length-1;p.x=group.width;p.y=viewport.y+(viewport.h-ph)/2;
            group.pages.push(p);group.width+=pw;
        }else{
            p.x=m+Math.max(0,(w-pw)/2)-Math.min(v.pan,Math.max(0,pw-w));
            p.y=viewport.y+position-v.scroll;position+=ph+gap;
        }
        pages.push(p);pageWidth=Math.max(pageWidth,pw);
    }
    let shown=pages;
    if(spread&&pages.length){
        let widest=0;
        for(const g of groups){
            widest=Math.max(widest,g.width);
            for(const p of g.pages)p.x+=m+(w-g.width)/2;
        }
        // Keep the outer gutters still. Adjacent spreads meet at the normal paper gap.
        const inset=Math.max(0,Math.floor((w-widest-gap)/2));
        viewport.x+=inset;viewport.w-=inset*2;
        shown=groups[pages[Math.min(v.focusPage,pages.length-1)].group].pages;
    }
    return ScoreMotion.layout={...shell,m,w,header:0,bottom:0,toolbar,viewport,pages,shown,spread,groups,pageWidth,
        source,gap,fit:v.fit,zoom:v.zoom,pan:v.pan,scroll:v.scroll,
        total:position,maxScroll:Math.max(0,position-gap-viewport.h),left:0,right:0,narrow:thin,tiny:w<scoreUnit(395)};
}
function scoreGeometry(){
    const v=ScoreView,u=scoreUnit,shell=scoreShellLayout(),{m,w,header,bottom,compact}=shell;
    const narrow=W<u(850),tiny=W<u(500),overlay=scoreOverlay()||scoreLanding();
    if(v.readerOnly&&!overlay&&v.data)return scoreReaderGeometry(shell);
    const toolbar={x:m,y:header,w,h:overlay?0:u(tiny?100:narrow?68:36)};
    const left=!narrow&&v.thumbs&&!overlay?u(112):0,right=!v.readerOnly&&!narrow&&(v.sidebar||v.sideClosing)?u(240):0;
    const top=header+toolbar.h+dp(8);
    const viewport={x:m+left,y:top,w:Math.max(1,w-left-right),h:Math.max(1,H-top-bottom-dp(7))};
    const base=v.data&&v.data.pages[0],available=viewport.w-dp(24);
    const pageWidth=Math.max(dp(140),v.fit==="page"&&base?Math.min(available,(viewport.h-dp(24))*base.width/base.height)*v.zoom:available*v.zoom);
    let position=dp(12);const pages=[];
    for(const p of v.data?(v.readerOnly&&v.document?v.document.pages:v.data.pages):[]){const h=pageWidth*p.height/p.width;pages.push({number:p.number,index:pages.length,x:viewport.x+Math.max(dp(12),(viewport.w-pageWidth)/2)-v.pan,y:viewport.y+position-v.scroll,w:pageWidth,h});position+=h+dp(20);}
    return {...shell,toolbar,viewport,pages,pageWidth,total:position,maxScroll:Math.max(0,position-viewport.h),left,right,narrow,tiny};
}
function scoreScene(){
    if(!scoreOverlay())return scoreLanding()?"home":"reader";
    const a=ScoreAcquire;
    if(a.picker)return "pick";
    if(a.conversion)return ScoreConversion.review?"review":"recognition";
    if(a.detail)return a.info>=0?"edition":"versions";
    return "library";
}
function scoreBeginFrame(){
    const m=ScoreMotion,scene=scoreScene();
    ScoreKeys.items.length=0;
    m.frame++;
    if(m.scene!==scene){
        ScoreKeys.focus="";
        m.paper=null;m.spread=null;m.mark=null;
        if(m.scene&&m.scene!=="outside"&&scene!=="reader"&&!REDUCE_MOTION&&!ScoreKeys.instant){
            m.since=performance.now();scoreAnimateFor(165);
        }else m.since=-1;
        m.scene=scene;
    }
}
function scoreEndFrame(gr,l){
    const m=ScoreMotion,now=performance.now();
    if(ScoreKeys.focus){
        const r=ScoreKeys.items.find(a=>a.id===ScoreKeys.focus);
        if(r){
            const d=dp(2);
            scoreFrame(gr,{x:r.x+d,y:r.y+d,w:r.w-2*d,h:r.h-2*d},C.accent);
        }else ScoreKeys.focus="";
    }
    ScoreKeys.instant=false;
    for(const [id,t] of m.values)if(t.frame!==m.frame)m.values.delete(id);
    if(!REDUCE_MOTION&&m.since>=0&&now-m.since<165){
        const fade=Math.pow(1-(now-m.since)/165,3);
        gr.FillSolidRect(0,l.header+HAIR,W,Math.max(0,H-l.header-l.bottom-HAIR),withAlpha(C.bg,fade*.36));
    }
    // Scrolling and asynchronous results can change the target under a stationary pointer.
    if(m.inside&&!ScoreView.gesture){
        const {target,cursor}=scorePointerTarget();
        if(listeningControlKey(target)!==ListeningAppearance.hot||cursor!==m.cursor){
            m.recheck=true;clock.wake();
        }
    }
}
function scorePageCues(gr,l){
    if(!l.spread||l.shown.length<2||ScoreView.pen)return;
    const size=dp(2);
    for(const p of l.displayed){
        const hot=ListeningAppearance.controls.get("score-sheet:"+p.number)?.hover.value||0;
        if(!hot)continue;
        const line=Math.min(p.w/4,scoreUnit(26))*hot,colour=withAlpha(C.accent,hot);
        for(const left of [false,true])for(const top of [false,true]){
            const x=left?p.x-size:p.x+p.w,y=top?p.y-size:p.y+p.h;
            gr.FillSolidRect(left?x:x+size-line,y,line,size,colour);
            gr.FillSolidRect(x,top?y:y+size-line,size,line,colour);
        }
    }
    const p=l.displayed.find(p=>p.index===ScoreView.focusPage);
    if(p){
        const marker=scoreUnit(34),at=p.x+p.w/2;
        if(at>l.viewport.x&&at<l.viewport.x+l.viewport.w)
            gr.FillSolidRect(Math.round(at-marker/2),p.y+p.h+HAIR,marker,size,withAlpha(C.accent,l.opacity));
    }
}
function scoreDraw(gr){
    const v=ScoreView,l=v.layout=scoreGeometry(),p=scorePalette(),alpha=ListeningView.alpha;ListeningView.alpha=1;
    try{
        scoreBeginFrame();
        gr.FillSolidRect(0,0,W,H,C.bg);
        if(l.header)scoreHeader(gr,l);
        if(scoreOverlay()){acquireDraw(gr,l);return;}
        if(scoreLanding()){scoreLandingDraw(gr,l);return;}
        const now=performance.now(),spread=l.spread&&l.shown.length;
        if(!spread)ScoreMotion.spread=null;
        const targets=spread?scoreSpreadFrame(l,now):l.shown||l.pages;
        if(v.readerOnly)scoreReaderBar(gr,l);
        else{
            const buttons=[["import","导入总谱"],["recognize","识别乐章"],["width","适合宽度"],["page","整页"],["minus","−"],["plus","＋"],
                ["follow",v.follow?"跟随中":"跟随播放"],["return","回到当前"],["annotate",v.annotate?"结束标注":"标注"]];
            const cols=l.tiny?4:l.narrow?6:buttons.length,bw=(l.toolbar.w-dp(4)*(cols-1))/cols,bh=scoreUnit(28);
            buttons.forEach(([id,title],i)=>scoreButton(gr,id,title,{x:l.m+(i%cols)*(bw+dp(4)),y:l.toolbar.y+dp(4)+Math.floor(i/cols)*(bh+dp(4)),w:bw,h:bh},id==="follow"?v.follow:id==="annotate"?v.annotate:false,
                id==="import"||(["follow","return"].includes(id)?!!(v.index&&v.index.timed.length):!!v.data)));
        }
        if(l.left)gr.FillSolidRect(l.viewport.x-dp(5),l.viewport.y,HAIR,l.viewport.h,p.edge);
        gr.PushClip(l.viewport.x,l.viewport.y,l.viewport.w,l.viewport.h);
        if(!v.data)scoreText(gr,v.readerOnly?"选择录音后导入 PDF；滚轮阅读，按住 Ctrl 滚轮缩放":"选择录音后导入 PDF；原谱保留，识别在本机完成",l.viewport.x+dp(24),l.viewport.y+dp(30),l.viewport.w-dp(48),p.muted);
        const current=v.readerOnly?null:ScoreModel.current(v.index,fb.PlaybackTime,classicalRecordingIdentity(fb.IsPlaying?fb.GetNowPlaying():null));
        l.displayed=[];
        const transform=v.readerOnly?scorePaperTransform():null;
        for(const target of targets){
            const page=scorePaperAt(target,transform);
            if(page.y+page.h<l.viewport.y||page.y>l.viewport.y+l.viewport.h)continue;
            l.displayed.push(page);
            const image=scorePageImage(target);
            const ready=spread?l.opacity:scoreValue("image:"+v.data.document_id+":"+target.number,image?1:0,145);
            if(image&&ready>0){
                gr.DrawImage(image,page.x,page.y,page.w,page.h,0,0,image.Width,image.Height,0,Math.round(255*ready));
                if(v.readerOnly){scoreFollowDraw(gr,page,now,ready);scoreInkDraw(gr,page,ready);}
            }else if(ScoreHost.failedImages.has(scoreImageKey(target))){
                gr.FillSolidRect(page.x,page.y,page.w,page.h,0xfffaf9f5);
                const cx=Math.max(page.x,l.viewport.x),cw=Math.min(page.x+page.w,l.viewport.x+l.viewport.w)-cx;
                const cy=(Math.max(page.y,l.viewport.y)+Math.min(page.y+page.h,l.viewport.y+l.viewport.h))/2;
                const missing=v.missingSource;
                scoreLabel(gr,missing?"找不到原 PDF，请重新导入":"第 "+page.number+" 页载入失败",cx,cy-scoreUnit(35),cw,scoreUnit(26),11,600,0xff514b43,true);
                const bw=Math.min(scoreUnit(100),cw);
                scoreButton(gr,missing?(v.browsing?"sources":"import"):"retry-page",missing?(v.browsing?"返回当前":"重新导入"):"重试载入",
                    {x:cx+(cw-bw)/2,y:cy,w:bw,h:scoreUnit(28)},false,true,"primary");
            }else{
                gr.FillSolidRect(page.x,page.y,page.w,page.h,withAlpha(C.fg,.05));
                if(!spread)scoreLabel(gr,"正在载入第 "+page.number+" 页",page.x,Math.max(page.y,l.viewport.y)+dp(12),page.w,scoreUnit(22),10,500,p.muted,true);
            }
            for(const m of v.readerOnly?[]:v.data.measures.filter(m=>m.page===page.number)){
                const r=scorePageRect(page,m.rect),active=current&&current.measure_id===m.id,selected=m.id===v.selected;
                if(active){gr.FillSolidRect(r.x,r.y,r.w,r.h,withAlpha(p.accent,.13));gr.FillSolidRect(r.x,r.y,dp(3),r.h,p.accent);}
                if(selected||v.sidebar==="sync")hallLightingBox(gr,r.x,r.y,r.w,r.h,selected?p.accent:withAlpha(0xff955317,.4));
            }
            for(const a of v.readerOnly?[]:v.data.annotations.filter(a=>a.page===page.number)){
                const r=scorePageRect(page,a.rect),flash=!REDUCE_MOTION&&performance.now()<v.flashUntil;
                gr.FillSolidRect(r.x,r.y,r.w,r.h,withAlpha(0xffd9a441,flash?.28:.18));hallLightingBox(gr,r.x,r.y,r.w,r.h,0xff955317);
                if(a.type!=="range")scoreText(gr,a.type==="text"?"注":"◆",r.x,r.y,Math.max(dp(22),r.w),0xff955317);
            }
            if(v.gesture&&["annotate","region"].includes(v.gesture.kind)&&v.gesture.page===page.number){const r=scorePageRect(page,ScoreModel.normalize(v.gesture.nx,v.gesture.ny,v.gesture.ex,v.gesture.ey));hallLightingBox(gr,r.x,r.y,r.w,r.h,p.accent);}
        }
        gr.PopClip();
        if(v.readerOnly){scorePageCues(gr,l);scoreReaderNotice(gr,l);}
        if(l.left&&v.data)scoreStrip(gr,l);
        if(l.right)scoreDrawSidebar(gr,l);
        if(v.readerOnly){
            if(typeof SegmentPlayer!=="undefined"&&SegmentPlayer.mode!=="normal")
                scoreButton(gr,"stop-mode","结束片段",{x:l.m,y:H-scoreUnit(33),w:scoreUnit(82),h:scoreUnit(26)},true);
            return;
        }
        const tag=current?"小节 "+v.index.measures.get(current.measure_id).label+"   /   "+fmtTime(fb.PlaybackTime||0):"PDF   /   "+l.pages.length+" 页";
        scoreFooter(gr,l,v.notice,tag);
    }finally{ListeningView.alpha=alpha;scoreEndFrame(gr,l);}
}
function scorePageRect(p,r){return {x:p.x+p.w*r[0],y:p.y+p.h*r[1],w:p.w*r[2],h:p.h*r[3]};}
function scoreDrawSidebar(gr,l){
    const v=ScoreView,kind=v.sidebar||v.sideClosing,x=l.viewport.x+l.viewport.w+dp(10)+dp(12)*(1-v.sideProgress),w=l.right-dp(20);let y=l.viewport.y;
    if(!v.data)return;
    const opacity=ListeningView.alpha;ListeningView.alpha=v.sideProgress;
    gr.PushClip(l.viewport.x+l.viewport.w,l.viewport.y,l.right,l.viewport.h);
    scoreText(gr,kind==="sync"?"同步校正":"标注列表",x,y,w,withAlpha(scorePalette().fg,v.sideProgress));y+=dp(30);
    const rows=kind==="sync"?v.data.issues:v.data.annotations,count=Math.max(1,Math.floor((l.viewport.h-dp(135))/dp(50)));
    v.sideOffset=Math.max(0,Math.min(Math.max(0,rows.length-count),v.sideOffset));
    if(!rows.length)scoreText(gr,kind==="sync"?"没有已报告的问题":"暂无标注",x,y,w,scorePalette().muted);
    for(const row of rows.slice(v.sideOffset,v.sideOffset+count)){
        scoreText(gr,(row.page?"第 "+row.page+" 页 · ":"")+(row.text||row.message||row.type),x,y,w);
        hits.add("score-side",x,y,w,dp(44),row);y+=dp(50);
    }
    if(kind==="sync"){
        scoreButton(gr,"correct","校正所选小节",{x,y:l.viewport.y+l.viewport.h-dp(72),w,h:dp(28)},false,!!v.selected);
        scoreButton(gr,"external","打开识谱工程",{x,y:l.viewport.y+l.viewport.h-dp(36),w,h:dp(28)},false,!!v.data.processing);
    }
    gr.PopClip();ListeningView.alpha=opacity;
}
function scoreSidebar(kind){
    const v=ScoreView;v.sideOffset=0;
    if(kind){v.sidebar=kind;v.sideClosing="";v.sideMotion={from:v.sideProgress,to:1,start:performance.now()};if(!v.layout||!v.layout.right)v.sideMotion.from=v.sideProgress=0;}
    else{v.sideClosing=v.sidebar;v.sidebar="";v.sideMotion={from:v.sideProgress,to:0,start:performance.now()};}
    if(REDUCE_MOTION){v.sideProgress=kind?1:0;v.sideClosing="";v.sideMotion=null;}
    scoreWake();
}
function scoreUpdate(now){
    if(ScoreMotion.recheck&&ScoreMotion.inside)scorePointer();
    const v=ScoreView;let moving=listeningAppearanceAnimate(now)||(!REDUCE_MOTION&&now<ScoreMotion.until);
    if(scoreOverlay()||scoreLanding()){window.Repaint();return moving;}
    if(v.sideMotion){const m=v.sideMotion,k=REDUCE_MOTION?1:Math.min(1,(now-m.start)/180);v.sideProgress=m.from+(m.to-m.from)*(1-Math.pow(1-k,3));if(k===1){v.sideMotion=null;if(!m.to)v.sideClosing="";}else moving=true;}
    if(v.motion){const k=REDUCE_MOTION?1:Math.min(1,(now-v.motion.start)/240);v.scroll=v.motion.from+(v.motion.to-v.motion.from)*(1-Math.pow(1-k,3));if(k===1)v.motion=null;else moving=true;}
    v.layout=scoreGeometry();v.scroll=Math.max(0,Math.min(v.layout.maxScroll,v.scroll));
    if(v.readerOnly)scoreFollowUpdate(now);
    const o=v.readerOnly?null:ScoreModel.current(v.index,fb.PlaybackTime,classicalRecordingIdentity(fb.IsPlaying?fb.GetNowPlaying():null));
    if(o&&o.id!==v.lastOccurrence){v.lastOccurrence=o.id;if(v.follow)scoreReveal(v.index.measures.get(o.measure_id),true);}
    scoreImages();scoreThumbs();window.Repaint();
    return moving||(!v.readerOnly&&fb.IsPlaying&&!fb.IsPaused)||(!REDUCE_MOTION&&(now<v.flashUntil||now<ScoreMotion.until));
}
function scoreThumbs(){
    const v=ScoreView,l=v.layout;if(!v.data||!l.left||[...ScoreHost.jobs.values()].filter(j=>j.action==="render").length>=2)return;
    const count=Math.max(1,Math.floor(l.viewport.h/scoreUnit(120))),focus=Math.max(0,Math.min(l.pages.indexOf(scoreCurrentPage())-1,l.pages.length-count));
    for(const p of l.pages.slice(focus,focus+count)){
        const key=v.data.document_id+":thumb:"+p.number;if(ScoreHost.thumbImages.has(key)||ScoreHost.loading.has(key)||ScoreHost.failedImages.has(key))continue;ScoreHost.loading.add(key);
        const job=scoreJob("render",{document_id:v.data.document_id,pages:[p.number],width:320},r=>{
            if(!r.ok){ScoreHost.loading.delete(key);ScoreHost.failedImages.add(key);return;}
            d2d.LoadImageAsyncV2(0,r.result[0].path).then(img=>{ScoreHost.loading.delete(key);ScoreHost.thumbImages.set(key,img);while(ScoreHost.thumbImages.size>16)ScoreHost.thumbImages.delete(ScoreHost.thumbImages.keys().next().value);scoreWake();},()=>{ScoreHost.loading.delete(key);ScoreHost.failedImages.add(key);});
        });if(!job){ScoreHost.loading.delete(key);ScoreHost.failedImages.add(key);}
        break; // Visible thumbnails are generated lazily, one job at a time.
    }
}
function scoreReveal(m,animate=false){
    if(!m||!ScoreView.layout)return;const v=ScoreView,l=v.layout,p=l.pages.find(p=>p.number===m.page);if(!p)return;
    const r=scorePageRect(p,m.rect),target=Math.max(0,Math.min(l.maxScroll,v.scroll+r.y-l.viewport.y-l.viewport.h*.22));
    if(animate&&r.y>=l.viewport.y&&r.y+r.h<=l.viewport.y+l.viewport.h*.85)return;
    if(animate&&!REDUCE_MOTION&&Math.abs(target-v.scroll)<l.viewport.h*1.5)v.motion={from:v.scroll,to:target,start:performance.now()};else{v.scroll=target;v.motion=null;}
    v.layout=scoreGeometry();scoreWake();
}
function scoreLocate(id,play=false){const v=ScoreView;if(v.readerOnly)return;const t=ScoreModel.target(v.index,id,classicalRecordingIdentity(fb.GetNowPlaying()));if(t===null){scoreNotice("该位置尚未可靠同步到当前录音");return;}if(classicalPlayerSeek(t,v.data.recording.identity)){if(play&&fb.IsPaused)fb.PlayOrPause();v.follow=true;scoreReveal(v.index.measures.get(v.index.occurrences.get(id).measure_id));}}
function scoreChooseMeasure(m,play=false){
    const v=ScoreView;v.selected=m.id;const options=v.data.occurrences.filter(o=>o.measure_id===m.id&&o.status!=="blocked");
    if(!options.length){scoreNotice("小节尚未同步；可在同步校正中处理");return;}
    let o=options[0];if(options.length>1){const menu=window.CreatePopupMenu();options.forEach((item,i)=>menu.AppendMenuItem(0,i+1,"第 "+item.pass+" 次 · "+fmtTime(item.start)));const id=menu.TrackPopupMenu(v.mouse.x,v.mouse.y,0);if(!id)return;o=options[id-1];}scoreLocate(o.id,play);
}
// Pen strokes belong to this PDF, even when another recording opens it.
function scoreInkPath(){return scoreRoot()+"documents\\"+ScoreView.data.document_id+"\\ink.json";}
function scoreInkLoad(){
    const v=ScoreView;v.ink=[];v.pen=false;v.inkError="";
    try{
        const path=scoreInkPath();
        if(utils.IsFile(path))v.ink=scoreJSON(path);
    }catch(e){v.inkError="无法读取批注";}
}
function scoreInkSave(){
    const v=ScoreView;
    try{utils.WriteTextFile(scoreInkPath(),JSON.stringify(v.ink),false);v.inkError="";}
    catch(e){v.inkError="批注未能保存";}
    scoreWake();
}
function scoreInkIndex(l){
    const v=ScoreView;
    if(!v.ink.length)return -1;
    const visible=new Set(l.shown.filter(p=>p.y<H&&p.y+p.h>l.viewport.y).map(p=>p.number));
    for(let i=v.ink.length-1;i>=0;i--)if(visible.has(v.ink[i].page))return i;
    return -1;
}
function scoreInkPoint(g,x,y){
    const nx=Math.round(10000*Math.max(0,Math.min(1,(x-g.p.x)/g.p.w)));
    const ny=Math.round(10000*Math.max(0,Math.min(1,(y-g.p.y)/g.p.h)));
    const a=g.points;
    if(!a.length||Math.hypot((nx-a[a.length-2])*g.p.w,(ny-a[a.length-1])*g.p.h)>=10000)a.push(nx,ny);
}
function scoreInkDraw(gr,page,opacity){
    const v=ScoreView;
    if(!v.ink.length&&v.gesture?.kind!=="ink")return;
    const ink=withAlpha(0xffcb371c,opacity),weight=Math.max(dp(1.4),page.w*.0034);
    function draw(stroke){
        if(stroke.page!==page.number)return;
        const a=stroke.points;
        let x=page.x+page.w*a[0]/10000,y=page.y+page.h*a[1]/10000;
        if(a.length===2)gr.FillEllipse(x-weight,y-weight,2*weight,2*weight,ink);
        for(let i=2;i<a.length;i+=2){
            const tx=page.x+page.w*a[i]/10000,ty=page.y+page.h*a[i+1]/10000;
            gr.DrawLine(x,y,tx,ty,weight,ink);x=tx;y=ty;
        }
    }
    gr.PushClip(page.x,page.y,page.w,page.h);
    v.ink.forEach(draw);
    if(v.gesture&&v.gesture.kind==="ink")draw(v.gesture);
    gr.PopClip();
}
function scoreCancelGesture(leave=false){
    const m=ScoreMotion,s=ListeningAppearance;
    const paint=ScoreView.gesture||s.hot||s.pressed;
    if(leave){m.inside=false;m.recheck=false;m.cursor=0;m.paper=null;ScoreKeys.focus="";}
    ScoreView.gesture=null;listeningControlCancel();
    if(paint)scoreWake();
}
function scorePointerTarget(){
    const v=ScoreView,{x,y}=v.mouse,g=v.gesture;
    if(g?.kind==="list-scroll")return {target:g.a,cursor:32645};
    if(g?.kind==="ink")return {target:null,cursor:32515};
    if(g?.kind==="read"&&g.moved)return {target:null,cursor:v.layout.spread?32644:32646};
    const hit=hits.at(x,y);
    if(hit?.id==="score-scroll")return {target:hit,cursor:y>=hit.data.top&&y<hit.data.top+hit.data.thumb?32645:32649};
    if(hit)return listeningControlEnabled(hit)?{target:hit,cursor:32649}:{target:null,cursor:32512};
    const point=v.readerOnly&&v.data&&!scoreOverlay()&&!scoreLanding()&&scorePoint(x,y);
    if(point){
        if(v.pen)return {target:null,cursor:32515};
        if(!v.layout.spread)return {target:null,cursor:32646};
        if(v.layout.shown.length>1)return {target:{id:"score-sheet",data:String(point.page)},cursor:32649};
        if(v.layout.groups.length>1)return {target:null,cursor:32644};
    }
    return {target:null,cursor:32512};
}
function scorePointer(){
    const m=ScoreMotion,{target,cursor}=scorePointerTarget();
    m.inside=true;m.cursor=cursor;m.recheck=false;
    window.SetCursor(cursor);
    listeningControlHover(target,ScoreView.mouse.x,ScoreView.mouse.y);
}
function scorePoint(x,y){const l=ScoreView.layout;if(!l||!scoreInside(l.viewport,x,y))return null;const p=(l.displayed||l.shown||l.pages).find(p=>scoreInside(p,x,y));return p?{page:p.number,nx:Math.max(0,Math.min(1,(x-p.x)/p.w)),ny:Math.max(0,Math.min(1,(y-p.y)/p.h)),p}:null;}
function scoreDown(x,y){
    const v=ScoreView,a=hits.at(x,y);v.mouse={x,y};scorePointer();
    ScoreKeys.focus="";ScoreKeys.instant=false;
    if(scoreOverlay()&&ScoreAcquire.picker)ScoreAcquire.picker.cursor=-1;
    if(listeningControlDown(a))return;
    if(a?.id==="score-scroll"){
        const {top,thumb}=a.data,inside=y>=top&&y<top+thumb;
        v.gesture={kind:"list-scroll",a,grab:inside?y-top:thumb/2};
        scoreListDrag(v.gesture,y);return;
    }
    if(a&&a.id.startsWith("score-")){v.gesture={kind:"hit",a,x,y};return;}
    if(scoreOverlay()||scoreLanding())return;
    const point=scorePoint(x,y);if(!point||!v.data)return;
    if(v.readerOnly&&v.pen){
        if(!scorePageImage(point.p))return;
        v.gesture={kind:"ink",page:point.page,p:point.p,points:[],x,y};
        scoreInkPoint(v.gesture,x,y);scoreWake();return;
    }
    v.motion=null;ScoreMotion.paper=null;v.gesture={...point,x,y,ex:point.nx,ey:point.ny,scroll:v.scroll,pan:v.pan,kind:v.readerOnly?"read":v.regionEdit?"region":v.annotate?"annotate":"read",moved:false};
    if(v.annotate)v.follow=false;
}
function scoreMove(x,y,mask){
    const v=ScoreView;v.mouse={x,y};
    if(ListeningAppearance.pressed&&!(mask&1))scoreCancelGesture();
    scorePointer();const g=v.gesture;if(!g)return;
    if(!(mask&1)){scoreCancelGesture();return;}
    if(g.kind==="list-scroll"){scoreListDrag(g,y);return;}
    g.moved=g.moved||Math.hypot(x-g.x,y-g.y)>dp(4);
    if(g.kind==="ink"){scoreInkPoint(g,x,y);scoreWake();return;}
    if(g.kind==="read"&&g.moved&&(v.follow||ScoreFollow.job))scoreFollowPause();
    if(g.kind==="read"&&g.moved&&!v.layout.spread){v.follow=false;v.scroll=Math.max(0,Math.min(v.layout.maxScroll,g.scroll-(y-g.y)));v.pan=Math.max(0,Math.min(Math.max(0,v.layout.pageWidth-v.layout.viewport.w+(v.readerOnly?0:dp(24))),g.pan-(x-g.x)));}
    if(g.kind==="annotate"||g.kind==="region"){g.ex=Math.max(0,Math.min(1,(x-g.p.x)/g.p.w));g.ey=Math.max(0,Math.min(1,(y-g.p.y)/g.p.h));}scoreWake();
}
async function scoreUp(x,y){
    const v=ScoreView,a=hits.at(x,y),g=v.gesture;v.gesture=null;
    v.mouse={x,y};scorePointer();
    if(g?.kind==="list-scroll"){scoreListDrag(g,y);return;}
    if(listeningControlUp(a)===true){scoreAction(a.data.id);return;}
    if(!g)return;
    if(g.kind==="hit"&&!g.moved&&a&&a.id===g.a.id&&a.data===g.a.data){if(a.id==="score-thumb")scoreGoPage(a.data);else if(a.id==="score-side"){const row=a.data;if(row.page)scoreReveal({page:row.page,rect:row.rect||[0,0,1,1]});if(row.occurrence_id)scoreLocate(row.occurrence_id);}return;}
    if(v.readerOnly){
        if(g.kind==="ink"){
            scoreInkPoint(g,x,y);v.ink.push({page:g.page,points:g.points});scoreInkSave();
        }else if(g.kind==="read"&&g.moved&&v.layout.spread){
            if(Math.abs(x-g.x)>dp(52))scoreTurn(x<g.x?1:-1);
            scoreWake();
        }else if(g.kind==="read"&&!g.moved){v.focusPage=g.p.index;scoreWake();}
        return;
    }
    if(g.kind==="region"){
        if(!g.moved)return;const id=v.regionEdit;v.regionEdit="";
        try{scorePersist(ScoreModel.edit(v.data,n=>{const m=n.measures.find(m=>m.id===id);m.page=g.page;m.rect=ScoreModel.normalize(g.nx,g.ny,g.ex,g.ey);m.user_geometry=true;}));}catch(e){scoreNotice(e);}return;
    }
    if(g.kind==="annotate"){
        const text=await scorePrompt("谱面标注","输入笔记（可留空）");if(text===null)return;
        const rect=g.moved?ScoreModel.normalize(g.nx,g.ny,g.ex,g.ey):ScoreModel.normalize(g.nx,g.ny,g.nx+.018,g.ny+.012);
        const m=ScoreModel.at(v.data,g.page,g.nx,g.ny),o=m&&v.data.occurrences.filter(o=>o.measure_id===m.id&&o.status!=="blocked");
        const note={id:"note-"+Date.now(),page:g.page,rect,type:g.moved?"range":text?"text":"point",text};if(o&&o.length===1)note.occurrence_id=o[0].id;
        scorePersist(ScoreModel.annotation(v.data,note));return;
    }
    if(g.kind==="read"&&!g.moved){
        const note=v.data.annotations.find(a=>a.page===g.page&&g.nx>=a.rect[0]&&g.nx<=a.rect[0]+a.rect[2]&&g.ny>=a.rect[1]&&g.ny<=a.rect[1]+a.rect[3]);
        if(note){if(note.occurrence_id)scoreLocate(note.occurrence_id);else if(note.time!==undefined)classicalPlayerSeek(note.time,v.data.recording.identity);else scoreNotice(note.text||"此标注尚未绑定播放位置");return;}
        const m=ScoreModel.at(v.data,g.page,g.nx,g.ny);if(m)scoreChooseMeasure(m);
    }
}
function scoreWheel(step){
    const v=ScoreView;
    if(v.gesture?.kind==="list-scroll")return;
    if(scoreOverlay()){
        ScoreKeys.focus="";
        if(ScoreAcquire.picker)ScoreAcquire.picker.cursor=-1;
        ScoreAcquire.offset=Math.max(0,ScoreAcquire.offset-step);scoreWake();return;
    }
    if(scoreLanding()||v.gesture?.kind==="ink")return;
    if(v.layout&&v.layout.right&&v.mouse.x>v.layout.viewport.x+v.layout.viewport.w){v.sideOffset=Math.max(0,v.sideOffset-step);scoreWake();return;}
    v.motion=null;
    if(utils.IsKeyPressed(0x11))scoreZoom(Math.pow(1.1,step));
    else if(v.layout&&v.layout.spread)scoreTurn(step>0?-1:1);
    else{
        const last=v.scroll;
        v.scroll=Math.max(0,Math.min(v.layout?v.layout.maxScroll:0,v.scroll-step*dp(72)));
        if(last!==v.scroll)scoreFollowPause();
        if(last!==v.scroll&&v.readerOnly){
            const prev=scorePaperTransform(),extra=prev?.scale===1?prev.y:0;
            scorePaperMove(0,v.scroll-last+extra,1,135);
        }
    }
    scoreWake();
}
function scoreZoom(factor,usePointer=true){
    const v=ScoreView,l=v.layout;if(!l||!v.data)return;
    if(!v.readerOnly){
        const y=v.mouse.y-l.viewport.y,old=v.zoom;v.zoom=Math.max(.35,Math.min(4,v.zoom*factor));
        const ratio=v.zoom/old;v.scroll=Math.max(0,(v.scroll+y)*ratio-y);
        v.pan=Math.max(0,(v.pan+v.mouse.x-l.viewport.x)*ratio-(v.mouse.x-l.viewport.x));v.follow=false;scoreWake();return;
    }
    const pt=usePointer?scorePoint(v.mouse.x,v.mouse.y):null;
    const target=pt?pt.p:scoreCurrentPage();if(!target)return;
    const cy=l.viewport.y+l.viewport.h/2,cx=l.viewport.x+l.viewport.w/2;
    const nx=pt?pt.nx:l.spread ? 0.5 : Math.max(0,Math.min(1,(cx-target.x)/target.w));
    const ny=pt?pt.ny:Math.max(0,Math.min(1,(cy-target.y)/target.h));
    v.focusPage=target.index;
    const next=v.zoom*factor;
    if(v.fit==="width"&&next<1)v.fit="page";
    v.zoom=next<=1.001?1:Math.min(4,next);
    v.scroll=0;v.pan=0;
    const fresh=scoreGeometry(),page=fresh.pages[v.focusPage];
    if(!fresh.spread){
        v.scroll=Math.max(0,Math.min(fresh.maxScroll,page.y+ny*page.h-(pt?v.mouse.y:cy)));
        v.pan=Math.max(0,Math.min(page.w-fresh.viewport.w,page.x+nx*page.w-(pt?v.mouse.x:cx)));
    }
    v.layout=scoreGeometry();
    if(v.follow)ScoreFollow.current=null;
    scorePaperZoom(target,v.layout.pages[target.index]);
    scoreWake();
}
async function scoreMenu(x,y){
    if(ScoreView.readerOnly){
        const menu=window.CreatePopupMenu();
        const anchor=!scoreOverlay()&&!ScoreView.sources&&!ScoreView.browsing&&scoreFollowAnchor(x,y);
        if(!scoreOverlay()){
            menu.AppendMenuItem(0,5,"导入 PDF…");
            if(ScoreView.data&&!ScoreView.sources){
                if(!ScoreView.browsing){
                    menu.AppendMenuItem(0,9,"查看乐团  ·  04 信号");
                    if(anchor)menu.AppendMenuItem(0,7,ScoreFollow.mode==="page"?"从本页跟随播放":"从这里跟随播放");
                    if(ScoreFollow.offset)menu.AppendMenuItem(0,8,"清除本次校准");
                    menu.AppendMenuItem(0,6,"选择跟随乐章…");
                    menu.AppendMenuSeparator();
                }
                menu.AppendMenuItem(0,1,ScoreView.pen?"收起画笔":"画笔批注");
                menu.AppendMenuItem(0,2,"跳转页码…");
                menu.AppendMenuItem(0,3,"重试载入谱面");
            }
            if([...ScoreHost.jobs.values()].some(j=>j.action==="prepare"))menu.AppendMenuItem(0,4,"取消导入");
            menu.AppendMenuSeparator();
        }
        if(typeof acquireMenu==="function")acquireMenu(menu);
        const id=menu.TrackPopupMenu(x,y,0);
        if(id>=20)acquireMenuAction(id);
        else if(id===1)scoreAction("pen");
        else if(id===2)scoreAction("goto-page");
        else if(id===3)scoreAction("retry-page");
        else if(id===4)for(const [job,j] of ScoreHost.jobs){if(j.action==="prepare")utils.WriteTextFile(scoreRoot()+"jobs\\"+job+".cancel","cancel",false);}
        else if(id===5)scoreImport();
        else if(id===6)scoreFollowRequest(0,true);
        else if(id===7&&anchor)scoreFollowCalibrate(anchor);
        else if(id===8)scoreFollowCalibrate(null);
        else if(id===9)scoreAction("hall");
        scoreWake();return true;
    }
    const v=ScoreView,menu=window.CreatePopupMenu(),point=scorePoint(x,y);let note=null,m=null;
    if(point&&v.data){note=v.data.annotations.find(a=>a.page===point.page&&point.nx>=a.rect[0]&&point.nx<=a.rect[0]+a.rect[2]&&point.ny>=a.rect[1]&&point.ny<=a.rect[1]+a.rect[3]);m=ScoreModel.at(v.data,point.page,point.nx,point.ny);}
    const items=[[1,"标注列表"],[2,"同步校正"],[3,"显示／隐藏目录"],[4,"撤销上次修改"],[5,"取消后台任务"],[13,"重试载入谱面"]];
    if(v.data&&v.data.processing&&v.data.processing.project)items.push([11,"重新处理已校正的识谱工程"]);
    if(v.candidate)items.push([12,"查看新识别结果（保留原工作区）"]);
    if(m)items.push([6,"从此小节播放"],[7,"校正此小节"]);
    if(note)items.push([8,"编辑标注"],[9,"删除标注"],[10,"绑定当前播放位置"]);
    items.forEach(([id,label])=>menu.AppendMenuItem(0,id,label));const id=menu.TrackPopupMenu(x,y,0);
    if((id===1||id===2)&&v.data){scoreSidebar(id===1?"notes":"sync");if(v.layout.narrow)scoreCompactList(id===1);}
    else if(id===3)v.thumbs=!v.thumbs;
    else if(id===4&&v.undo.length){const previous=ScoreModel.copy(v.undo[v.undo.length-1]);previous.revision=v.data.revision+1;scorePersist(previous,true);}
    else if(id===5)scoreCancelJobs();
    else if(id===13){ScoreHost.failedImages.clear();scoreImages();scoreThumbs();}
    else if(id===6)scoreChooseMeasure(m,true);
    else if(id===7){v.selected=m.id;scoreCorrect();}
    else if(id===8){const text=await scorePrompt("编辑标注","笔记内容",note.text);if(text!==null)scorePersist(ScoreModel.annotation(v.data,{...note,text}));}
    else if(id===9)scorePersist(ScoreModel.remove(v.data,note.id));
    else if(id===10&&classicalRecordingIdentity(fb.GetNowPlaying())===v.data.recording.identity){const value={...note,time:fb.PlaybackTime};delete value.occurrence_id;scorePersist(ScoreModel.annotation(v.data,value));}
    else if(id===11)scoreRecognize(v.data.processing.project);
    else if(id===12){const confirmation=await scorePrompt("切换识别结果","原工作区与标注将保留。输入“切换”查看新结果","");if(confirmation==="切换"){scoreAttach(v.candidate);v.candidate=null;}}
    scoreWake();return true;
}
function scoreCompactList(notes){const v=ScoreView,rows=notes?v.data.annotations:v.data.issues,menu=window.CreatePopupMenu();rows.forEach((r,i)=>menu.AppendMenuItem(0,i+1,(r.page?"第 "+r.page+" 页 · ":"")+(r.text||r.message||r.type)));const n=menu.TrackPopupMenu(v.mouse.x,v.mouse.y,0);if(n&&rows[n-1].page)scoreReveal({page:rows[n-1].page,rect:rows[n-1].rect||[0,0,1,1]});}
async function scoreCorrect(){
    const v=ScoreView,m=v.data&&v.data.measures.find(m=>m.id===v.selected);if(!m)return;
    const menu=window.CreatePopupMenu();[[1,"修改小节编号"],[2,"拖动重画区域"],[3,"绑定当前播放位置"],[4,"标记跳过此小节"],[5,"拆分此小节"],[6,"与下一小节合并"],[7,"设置录音起止时间"],[8,"修正演奏顺序"]].forEach(([id,t])=>menu.AppendMenuItem(0,id,t));
    const id=menu.TrackPopupMenu(v.mouse.x,v.mouse.y,0);try{
        if(id===1){const label=await scorePrompt("小节编号","输入印刷小节编号",m.label);if(label!==null)scorePersist(ScoreModel.edit(v.data,n=>n.measures.find(x=>x.id===m.id).label=label));}
        else if(id===2){v.regionEdit=m.id;v.follow=false;scoreNotice("在谱面上拖动，重新框定此小节；Esc 取消");}
        else if(id===3){if(classicalRecordingIdentity(fb.GetNowPlaying())!==v.data.recording.identity)throw Error("请播放此总谱对应的录音");const candidates=v.data.occurrences.filter(o=>o.measure_id===m.id);if(candidates.length!==1){scoreNotice("请先在识谱工程中修复此小节或明确反复顺序");return;}scorePersist(ScoreModel.calibrate(v.data,candidates[0].id,fb.PlaybackTime));}
        else if(id===4)scorePersist(ScoreModel.edit(v.data,n=>{for(const o of n.occurrences)if(o.measure_id===m.id)o.status="blocked";}));
        else if(id===5){const value=await scorePrompt("拆分小节","输入拆分位置（小节宽度百分比）","50");if(value!==null)scorePersist(ScoreModel.split(v.data,m.id,Number(value)/100));}
        else if(id===6)scorePersist(ScoreModel.merge(v.data,m.id));
        else if(id===7){
            const options=v.data.occurrences.filter(o=>o.measure_id===m.id);let o=options[0];
            if(options.length>1){const choice=await scorePrompt("选择演奏次数","输入第几次演奏","1");if(choice===null)return;o=options[Number(choice)-1];if(!o)throw Error("演奏次数无效");}
            const value=await scorePrompt("录音区间","输入起点,终点，单位秒；也可使用 分:秒",o&&o.start!==null?o.start+","+o.end:"");if(value===null)return;
            const times=value.split(/[,，]/).map(scoreParseTime);if(times.length!==2||!times.every(Number.isFinite))throw Error("时间格式无效");
            scorePersist(ScoreModel.edit(v.data,n=>{let row=o&&n.occurrences.find(v=>v.id===o.id);if(!row){row={id:"manual-"+Date.now(),measure_id:m.id,pass:1};n.occurrences.push(row);}Object.assign(row,{start:times[0],end:times[1],status:"reviewed"});n.occurrences.sort((a,b)=>(a.start===null?Infinity:a.start)-(b.start===null?Infinity:b.start));}));
        }
        else if(id===8){const value=await scorePrompt("演奏顺序","按演奏顺序输入印刷小节编号，以逗号分隔；反复可重复编号。改变顺序后需重新绑定时间。",v.data.measures.map(m=>m.label).join(","));if(value===null)return;
            const order=value.split(/[,，]/).map(label=>{const found=v.data.measures.filter(x=>x.label===label.trim());if(found.length!==1)throw Error("编号不存在或不唯一："+label);return found[0].id;});scorePersist(ScoreModel.reorder(v.data,order));}
    }catch(e){scoreNotice(e);}
}
function scoreAction(id){
    const view=ScoreView;
    if(id==="hall"&&view.data&&!view.browsing){
        scoreCancelGesture(true);
        if(Hall.effectiveTemplate!=="symphony")hallLoad("symphony");
        setSignalMode("hall");
        send("view","signal");return;
    }
    if(id==="stop-mode"){segmentPlayerStop();scoreWake();return;}
    if(typeof ScoreCommands!=="undefined"&&ScoreCommands.some(row=>row[1]===id)){acquireCommand(id);return;}
    if(id==="acq:close"){
        ScoreAcquire.visible=false;ScoreAcquire.picker=null;view.sources=false;scoreCancelGesture();
        const current=scoreRecording(),bound=current&&ScoreHost.bindings.find(b=>b.identity===current.identity);
        if(view.browsing||bound&&view.path!==bound.workspace){
            view.data=null;scoreTrackChanged();
        }else scoreWake();
        return;
    }
    if(id==="library"||id==="library-status"){
        if(scoreOverlay()&&!ScoreAcquire.picker&&!ScoreAcquire.conversion&&!ScoreAcquire.detail)return;
        if(ScoreAcquire.tasks.length||ScoreAcquire.busy){ScoreAcquire.detail="";acquireShow();}
        else acquireHistory();
        return;
    }
    if(id==="sources"){
        if(view.browsing&&!scoreOverlay()){view.browsing=null;view.data=null;scoreTrackChanged();return;}
        if(typeof ScoreAcquire!=="undefined"){ScoreAcquire.visible=false;ScoreAcquire.picker=null;}
        view.sources=true;scoreCancelGesture();scoreWake();return;
    }
    if(id==="versions-current"){acquireCurrentVersions();return;}
    if(id.startsWith("nearby:")){acquireNearby(Number(id.slice(7)));return;}
    if(id.startsWith("pick:")){acquirePickAction(id.slice(5));return;}
    if(id==="reset-zoom")id="page";
    if(id.startsWith("convert:")){conversionAction(id.slice(8));return;}
    if(id.startsWith("acq:")){acquireAction(id.slice(4));return;}
    if(id==="acquire"){acquireStart();return;}
    if(typeof acquireVisible==="function"&&acquireVisible()&&id!=="more")ScoreAcquire.visible=false;
    const v=ScoreView;
    if(v.readerOnly&&id==="follow"){scoreFollowToggle();return;}
    if(v.readerOnly&&!["import","width","page","plus","minus","previous-page","next-page","goto-page","pen","ink-undo","retry-page","more"].includes(id))return;
    if(id==="pen"){v.pen=!v.pen;if(v.pen)scoreFollowPause();ScoreMotion.paper=null;scoreCancelGesture();}
    else if(id==="ink-undo"){
        const index=scoreInkIndex(v.layout);
        if(index>=0){v.ink.splice(index,1);scoreInkSave();}
    }
    else if(id==="retry-page"){ScoreHost.failedImages.clear();v.missingSource=false;scoreImages();}
    else if(id==="import")scoreImport();else if(id==="recognize")scoreRecognize();
    else if(id==="width"||id==="page"){
        const current=scoreCurrentPage();v.fit=id;v.zoom=1;v.pan=0;v.layout=scoreGeometry();
        if(current){
            scoreGoPage(current.number,true);
            if(v.readerOnly)scorePaperZoom(current,v.layout.pages[current.index]);
        }
    }
    else if(id==="previous-page"||id==="next-page")scoreTurn(id==="next-page"?1:-1);
    else if(id==="goto-page")scoreAskPage();
    else if(id==="directory"){if(v.layout&&v.layout.narrow)scorePageMenu();else{const current=scoreCurrentPage();v.thumbs=!v.thumbs;v.pan=0;v.layout=scoreGeometry();if(current)scoreGoPage(current.number);}}
    else if(id==="plus"||id==="minus"){
        if(!v.readerOnly){const r=v.layout.viewport;v.mouse={x:r.x+r.w/2,y:r.y+r.h/2};}
        scoreZoom(id==="plus"?1.2:1/1.2,false);
    }
    else if(id==="follow"||id==="return"){v.follow=id==="return"||!v.follow;v.lastOccurrence="";}
    else if(id==="annotate"){v.annotate=!v.annotate;v.follow=false;}
    else if(id==="more")scoreMenu(v.mouse.x,v.mouse.y);
    else if(id==="correct")scoreCorrect();
    else if(id==="external"&&v.data.processing&&v.data.processing.project)new ActiveXObject("WScript.Shell").Run(scoreQuote(ScoreHost.config.audiveris)+" "+scoreQuote(v.data.processing.project),1,false);
    scoreWake();
}
function scoreFocusKey(vk){
    const k=ScoreKeys;
    if(vk===0x09&&!utils.IsKeyPressed(0x11)&&k.items.length){
        const reverse=utils.IsKeyPressed(0x10),n=k.items.length;
        const index=k.items.findIndex(item=>item.id===k.focus);
        k.focus=k.items[index<0?(reverse?n-1:0):(index+(reverse?-1:1)+n)%n].id;
        if(scoreOverlay()&&ScoreAcquire.picker)ScoreAcquire.picker.cursor=-1;
        scoreWake();return true;
    }
    if(vk===0x0d&&k.focus){
        const r=k.items.find(item=>item.id===k.focus);
        if(r&&ScoreMotion.scene===scoreScene()){
            k.instant=true;
            if(r.id==="more")scoreMenu(r.x,r.y+r.h);
            else scoreAction(r.id);
        }
        return true;
    }
    return false;
}
function scoreKey(vk){
    const v=ScoreView;
    if(scoreFocusKey(vk))return true;
    if(scoreOverlay()){
        const a=ScoreAcquire;
        if(vk===0x1b){
            ScoreKeys.instant=true;
            if(a.picker)acquirePickAction("back");
            else if(a.conversion&&ScoreConversion.review)conversionAction("back");
            else if(!a.conversion&&a.detail)acquireAction("back");
            else scoreAction("acq:close");
            return true;
        }
        if([0x21,0x22,0x23,0x24,0x26,0x28].includes(vk))ScoreKeys.focus="";
        if(a.picker){
            if(acquirePickKey(vk))return true;
            if([0x21,0x22,0x23,0x24].includes(vk))a.picker.cursor=-1;
        }
        if(vk===0x23){a.offset=a.limit||0;scoreWake();return true;}
        if([0x21,0x22,0x26,0x28,0x24].includes(vk)){
            const n=vk===0x21||vk===0x22?a.pageSize||1:1;
            a.offset=vk===0x24?0:Math.max(0,a.offset+(vk===0x21||vk===0x26?-n:n));scoreWake();return true;
        }
        return false;
    }
    if(vk===0x1b){
        if(v.sources)v.sources=false;else if(v.gesture)scoreCancelGesture();else if(v.pen)v.pen=false;else if(v.regionEdit)v.regionEdit="";
        else if(v.annotate)v.annotate=false;else if(v.sidebar)scoreSidebar("");else if(v.browsing)scoreAction("sources");else scoreFollowPause();
        scoreWake();return true;
    }
    if(v.readerOnly){
        if(scoreLanding())return false;
        if(vk===0x5a&&utils.IsKeyPressed(0x11)){scoreAction("ink-undo");return true;}
        if([0x21,0x22,0x25,0x27,0x24,0x23].includes(vk)){
            const pages=v.layout?.pages;
            if(!pages?.length)return false;
            ScoreKeys.instant=true;
            if(vk===0x24||vk===0x23)scoreGoPage(pages[vk===0x24?0:pages.length-1].number);
            else scoreTurn(vk===0x21||vk===0x25?-1:1);
            scoreWake();return true;
        }
        return false;
    }
    if(vk===0x5a&&utils.IsKeyPressed(0x11)){if(v.undo.length){const p=ScoreModel.copy(v.undo[v.undo.length-1]);p.revision=v.data.revision+1;scorePersist(p,true);}return true;}
    return false;
}
function scoreCurrentPage(){
    const l=ScoreView.layout;if(!l)return null;
    if(l.spread)return l.pages[ScoreView.focusPage]||l.shown[0];
    const y=l.viewport.y+Math.min(dp(40),l.viewport.h*.2);
    return l.pages.find(p=>p.y+p.h>y)||l.pages[l.pages.length-1]||null;
}
function scoreTurn(direction){
    const l=ScoreView.layout,cur=scoreCurrentPage();if(!cur)return;
    const next=l.spread?l.groups[cur.group+direction]?.pages[0]:l.pages[l.pages.indexOf(cur)+direction];
    if(next)scoreGoPage(next.number);
}
function scoreGoPage(number,keepFollowing=false){
    const v=ScoreView,l=v.layout;if(!l)return;
    const p=l.pages.find(p=>p.number===number);if(!p)return;
    const from=scoreCurrentPage();
    if(!keepFollowing)scoreFollowPause();
    else if(v.follow)ScoreFollow.current=null;
    v.motion=null;v.focusPage=l.pages.indexOf(p);
    if(v.readerOnly&&from){
        if(ScoreKeys.instant&&ScoreMotion.spread)ScoreMotion.spread.snap=true;
        const dir=Math.sign(p.index-from.index);
        if(l.spread&&dir)v.turnDirection=dir;
        if(!l.spread)scorePaperMove(0,dir*dp(25));
    }
    v.scroll=l.spread?0:Math.max(0,Math.min(l.maxScroll,v.scroll+p.y-l.viewport.y-(v.readerOnly?0:dp(12))));
    v.layout=scoreGeometry();scoreWake();
}
async function scoreAskPage(){if(!ScoreView.data)return;const p=scoreCurrentPage(),answer=await scorePrompt("跳转页码","输入 PDF 页码",p?p.number:1);if(answer===null)return;const number=Number(answer);if(!Number.isInteger(number)||!ScoreView.layout.pages.some(p=>p.number===number)){scoreNotice("页码超出范围");return;}scoreGoPage(number);}
function scorePageMenu(){const l=ScoreView.layout;if(!l||!l.pages.length)return;const menu=window.CreatePopupMenu();l.pages.forEach((p,i)=>menu.AppendMenuItem(0,i+1,"第 "+p.number+" 页"));const id=menu.TrackPopupMenu(ScoreView.mouse.x,ScoreView.mouse.y,0);if(id)scoreGoPage(l.pages[id-1].number);}

function scoreParseTime(text){const parts=String(text).trim().split(":").map(Number);return parts.length<=3&&parts.every(v=>Number.isFinite(v)&&v>=0)?parts.reduce((a,b)=>a*60+b,0):NaN;}
