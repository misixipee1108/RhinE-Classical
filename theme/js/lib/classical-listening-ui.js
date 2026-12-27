"use strict";
// Host boundary: all listening navigation uses the current recording clock.
function classicalRecordingIdentity(h) {
    return h?JSON.stringify([classicalLocalPath(h.Path||h.RawPath),h.SubSong||0,h.FileSize,h.Length]):"";
}
// Caller validates its own score/timeline; this adapter validates only the live recording.
function classicalPlayerSeek(time,identity,internal=false) {
    const h=fb.IsPlaying?fb.GetNowPlaying():null;
    if(!h||classicalRecordingIdentity(h)!==identity||!Number.isFinite(time)||!(fb.PlaybackLength>0))return false;
    if(!internal&&typeof segmentPlayerUserSeek==="function")segmentPlayerUserSeek(time);
    fb.PlaybackTime=Math.max(0,Math.min(fb.PlaybackLength-.001,time));
    hallReset();listeningWake();return true;
}
function listeningContext() {
    const h=fb.IsPlaying?fb.GetNowPlaying():null;
    return listeningBind({identity:h?JSON.stringify([classicalLocalPath(h.Path||h.RawPath),h.SubSong||0,h.FileSize,h.Length]):"",key:classicalTrackKey(h),bound:ClassicalTimeline.bound,data:ClassicalTimeline.data,
        layout:Hall.effectiveTemplate||Hall.template,sections:Hall.layout?Hall.layout.sections:[],
        time:fb.PlaybackTime,playing:fb.IsPlaying,duration:fb.PlaybackLength});
}
function listeningWake() { window.Repaint();clock.wake(); }
function listeningSeek(time,internal=false) {
    const c=listeningContext();
    if(!listeningValid(c)||!Number.isFinite(time)||!(c.duration>0))return false;
    return classicalPlayerSeek(time,c.identity,internal);
}
function listeningNavigate(direction) {
    const target=listeningEntry(listeningContext(),direction);
    return target.time!==null&&listeningSeek(target.time);
}
function listeningSelect(id,toggle=true) { listeningContext();listeningFocus(id,Hall.layout.sections,toggle);listeningWake(); }
const ListeningScrub={gesture:null};
function listeningScrubCancel(){
    if(!ListeningScrub.gesture)return false;
    ListeningScrub.gesture=null;ListeningAppearance.suppressRelease=true;listeningWake();return true;
}
function listeningScrubDown(a,x){
    if(!a||a.id!=="listening-playhead")return false;
    const c=listeningContext();if(!listeningValid(c)||!Listening.open||a.data.identity!==c.identity||a.data.data!==c.data)return true;
    listeningControlCancel();ListeningAppearance.suppressRelease=false;
    ListeningScrub.gesture={identity:c.identity,data:c.data,startX:x,startTime:c.time,width:a.data.width,duration:c.duration,w:W,h:H,moved:false};
    listeningWake();return true;
}
function listeningScrubMove(x,mask){
    const g=ListeningScrub.gesture;if(!g)return false;
    const c=listeningContext();
    if(!(mask&1)||!Listening.open||!listeningValid(c)||c.identity!==g.identity||c.data!==g.data||W!==g.w||H!==g.h){listeningScrubCancel();return true;}
    if(Math.abs(x-g.startX)>dp(3))g.moved=true;
    if(g.moved)listeningSeek(Math.max(0,Math.min(g.duration-.001,g.startTime+(x-g.startX)/g.width*g.duration)));
    return true;
}
function listeningScrubUp(x){
    if(!ListeningScrub.gesture)return false;
    listeningScrubMove(x,1);ListeningScrub.gesture=null;ListeningAppearance.suppressRelease=false;listeningWake();return true;
}
function listeningText(gr,value,x,y,w,colour=C.fg,align=0) {
    value=String(value);
    // Mixed labels retain Oxanium for numerical/Latin runs instead of falling back as a whole.
    if(/[\u2e80-\u9fff]/.test(value)&&/[A-Za-z0-9]/.test(value)&&typeof gr.CalcTextWidth==="function"){
        const runs=value.match(/[\x20-\x7e]+|[^\x20-\x7e]+/g)||[],fonts=runs.map(t=>fontFor(t,10,700,"oxanium"));
        const widths=runs.map((t,i)=>gr.CalcTextWidth(t,fonts[i],true)),total=widths.reduce((a,b)=>a+b,0);
        let at=align===1&&total<=w?x+(w-total)/2:x;
        runs.forEach((t,i)=>{const remaining=x+w-at;if(remaining>0)gr.DrawText(t,fonts[i],withAlpha(colour,ListeningView.alpha),at,y,Math.min(remaining,widths[i]+1),dp(20*listeningScale()),DT_SINGLE|DT_ELLIPSIS);at+=widths[i];});return;
    }
    const flags=(align===1?DT_CENTER_SINGLE:DT_SINGLE)|DT_ELLIPSIS;
    gr.DrawText(String(value),fontFor(String(value),10,700,"oxanium"),withAlpha(colour,ListeningView.alpha),x,y,Math.max(1,w),dp(20*listeningScale()),flags);
}
const ListeningView={progress:0,from:0,target:0,start:0,alpha:1,panel:null,bar:null,cache:null,rows:null,barMotion:{progress:0,from:0,target:0,start:0},scrollMotion:{value:0,from:0,target:0,start:0,key:"",sections:null,data:null},lastSnapshot:null};
// Row-space easing is independent of the recording clock. Integer pixel offsets keep text crisp.
function listeningScrollSnap(value=Listening.scroll) {
    const m=ListeningView.scrollMotion;m.value=m.from=m.target=value;m.start=performance.now();
}
function listeningScrollStep(now) {
    const m=ListeningView.scrollMotion;
    if(!Listening.open||REDUCE_MOTION){listeningScrollSnap();return false;}
    const k=Math.max(0,Math.min(1,(now-m.start)/240));
    m.value=m.from+(m.target-m.from)*(1-Math.pow(1-k,3));
    return k<1&&m.from!==m.target;
}
function listeningScrollBy(delta) {
    const l=ListeningView.panel;if(!l||!Listening.open||!Number.isFinite(delta))return;
    if(typeof Segments!=="undefined"&&Segments.gesture)return;
    const now=performance.now(),m=ListeningView.scrollMotion,max=Math.max(0,listeningRows(listeningContext()).length-l.count);
    listeningScrollStep(now);
    // Reversing direction responds immediately instead of first finishing queued travel.
    const reverse=delta*(m.target-m.value)<0,base=reverse?Math.round(m.value):Listening.scroll;
    const target=Math.max(0,Math.min(max,base+delta));
    if(target===m.target&&!reverse)return;
    Listening.scroll=target;Listening.reveal=false;m.from=m.value;m.target=target;m.start=now;
    if(REDUCE_MOTION)listeningScrollSnap();
    listeningControlCancel();listeningWake();
}
function listeningHide() {
    Listening.open=false;ListeningView.progress=ListeningView.from=ListeningView.target=0;
    ListeningView.bar=null;ListeningView.panel=null;
    listeningScrollSnap();
}

function listeningRows(c) {
    const v=ListeningView,valid=listeningValid(c);
    if(!v.rows||v.rows.sections!==c.sections||v.rows.data!==c.data||v.rows.valid!==valid){
        const active=s=>valid&&(c.data.groups.get(s.id)||[]).length>0;
        v.rows={sections:c.sections,data:c.data,valid,items:valid?c.sections.filter(active).concat(c.sections.filter(s=>!active(s))):c.sections.slice()};
    }
    return v.rows.items;
}
function listeningScale() { return typeof TEXT_SCALE==="number"?Math.max(1,TEXT_SCALE):1; }
function listeningMotionStep(m,now) {
    const k=typeof REDUCE_MOTION!=="undefined"&&REDUCE_MOTION?1:Math.max(0,Math.min(1,(now-m.start)/180));
    m.progress=m.from+(m.target-m.from)*(1-Math.pow(1-k,3));
    return k<1&&m.from!==m.target;
}
function listeningAnimate(now) {
    const v=ListeningView,m=v.barMotion,wanted=Listening.focus?1:0;
    listeningMotionStep(m,now);
    if(m.target!==wanted){m.from=m.progress;m.target=wanted;m.start=now;}
    if(!wanted&&v.target!==0){listeningMotionStep(v,now);Listening.open=false;v.from=v.progress;v.target=0;v.start=now;}
    const barMoving=listeningMotionStep(m,now),timelineMoving=listeningMotionStep(v,now);
    const controlsMoving=typeof listeningAppearanceAnimate==="function"&&listeningAppearanceAnimate(now);
    const scrollMoving=listeningScrollStep(now);
    return (typeof segmentAnimations==="function"&&segmentAnimations(now))||barMoving||timelineMoving||controlsMoving||scrollMoving;
}
function listeningToggle(open=!Listening.open) {
    const now=performance.now();listeningAnimate(now);
    listeningControlCancel();
    Listening.open=open;ListeningView.from=ListeningView.progress;ListeningView.target=open?1:0;ListeningView.start=now;
    if(open){HallLightingPanelOpen=false;Listening.reveal=true;}
    listeningWake();
}
function listeningLayout(frame) {
    const gap=dp(6),pad=dp(12),scale=listeningScale(),row=dp(28*scale);
    const specs=[["上次进入","prev",80],["下次进入","next",80],["时间轴","timeline",80]];
    const limit=Math.min(frame.traceW,W-2*frame.m),natural=dp(240*scale)+2*gap+2*pad;
    const w=Math.min(limit,natural),x=(W-w)/2;
    let bx=pad,line=0;
    const buttons=specs.map(([title,id,width])=>{
        width=Math.min(w-2*pad,dp(width*scale));
        if(bx>pad&&bx+width>w-pad){line++;bx=pad;}
        const b={title,id,x:x+bx,offset:row*(line+1),w:width,line};bx+=width+gap;return b;
    });
    for(let i=0;i<=line;i++){
        const group=buttons.filter(b=>b.line===i),total=group.reduce((sum,b)=>sum+b.w,0)+gap*(group.length-1);
        let cursor=x+(w-total)/2;for(const b of group){b.x=cursor;cursor+=b.w+gap;}
    }
    const h=row*(line+2)+dp(6),y=frame.traceY-dp(25)-h;
    return {x,y,w,h,row,buttons,timelineW:limit};
}
function listeningButton(gr,title,id,x,y,w,enabled=true,reason="") {
    const h=dp(24*listeningScale());
    const data={id,enabled,reason,tip:id==="close"?"收起时间轴":id==="timeline"?"展开或收起时间轴":id==="prev"?"定位到声部上次进入":"定位到声部下次进入"};
    listeningControlDraw(gr,{id:"listening-button",x,y,w,h,data},title,{on:id==="timeline"&&Listening.open});
    if(Listening.focus&&ListeningView.interactive)hits.add("listening-button",x,y,w,h,data);
}
function listeningDraw(gr,frame) {
    const c=listeningContext(),s=listeningSnapshot(c),v=ListeningView;
    segmentSync(c);if(s.section)v.lastSnapshot=s;
    if(listeningAnimate(performance.now()))clock.wake();
    v.panel=null;v.bar=null;v.interactive=false;v.deviceVisible=false;
    if(v.barMotion.progress<=0){if(!v.barMotion.target)listeningHide();segmentDrawStatus(gr,frame);return;}
    const shown=s.section?s:v.lastSnapshot;if(!shown)return;
    const open=Listening.open||v.progress>0;
    if(open){
        const layout=listeningDeviceLayout(frame,listeningRows(c).length,v.progress);
        if(layout.count>0&&layout.y>=dp(80)){
            v.deviceVisible=true;v.interactive=!!s.section&&Listening.open&&v.progress>.05;
            v.alpha=v.progress*v.barMotion.progress;
            listeningDrawTimeline(gr,c,layout,shown);v.alpha=1;
            if(!v.interactive)segmentDrawStatus(gr,frame);
            return;
        }
    }
    const bar=listeningLayout(frame);bar.y+=(1-v.barMotion.progress)*dp(14);
    const {x,y,w,h}=bar;v.bar=bar;v.alpha=v.barMotion.progress;v.interactive=!!s.section;
    if(y>=dp(50)&&w>=dp(140)){
        hits.add("listening-bar",x,y,w,h);deviceMaterial(gr,"shell",bar,"compact");
        const p=devicePalette();
        listeningText(gr,listeningName(shown.section)+" · "+shown.status,x+dp(10),y+dp(4),w-dp(20),p.fg,1);
        const prev=listeningEntry(c,-1),next=listeningEntry(c,1);
        for(const b of bar.buttons){const target=b.id==="prev"?prev:b.id==="next"?next:null;
            listeningButton(gr,b.title,b.id,b.x,y+b.offset,b.w,!!s.section&&(!target||target.time!==null),target?target.reason:"");}
        if(open){
            const notice={x,y:y-dp(32*listeningScale()),w,h:dp(28*listeningScale())};deviceWell(gr,notice);
            listeningText(gr,"窗口空间不足，请放大窗口",notice.x+dp(6),notice.y+dp(4),notice.w-dp(38),p.fg);
            listeningButton(gr,"×","close",notice.x+notice.w-dp(28),notice.y+dp(2),dp(24),true);
        }
    }
    v.alpha=1;segmentDrawStatus(gr,frame);
}

function listeningClick(a,x,y) {
    if(typeof segmentAction==="function"&&segmentAction(a))return true;
    if(!a||!a.id.startsWith("listening-"))return false;
    if(!Listening.focus)return true;
    if(a.id==="listening-button"&&a.data.enabled) {
        if(a.data.id==="prev")listeningNavigate(-1);
        if(a.data.id==="next")listeningNavigate(1);
        if(a.data.id==="timeline")listeningToggle();
        if(a.data.id==="close")listeningToggle(false);
    }
    if(a.id==="listening-row")listeningSelect(a.data.id);
    if(a.id==="listening-track"){
        const c=listeningContext();
        if(a.data.key===c.key&&a.data.data===c.data&&listeningValid(c)){
            listeningSelect(a.data.id,false);listeningSeek(listeningTimeAt(x,a.x,a.w,c.duration));
            ListeningAppearance.locate={id:a.data.id,time:listeningTimeAt(x,a.x,a.w,c.duration),at:performance.now()};
        }
    }
    if(a.id==="listening-scroll"&&a.data.enabled)listeningScrollBy(a.data.step);
    return true;
}
function listeningTimeAt(x,left,width,duration) {return Math.max(0,Math.min(1,(x-left)/Math.max(1,width)))*duration;}
function listeningWheel(step) {
    if(typeof Segments!=="undefined"&&Segments.gesture)return true;
    if(!hover||!hover.id.startsWith("listening-")||!Listening.open)return false;
    listeningScrollBy(-step*3);return true;
}
function listeningDrawTimeline(gr,c,l,shown) {
    const v=ListeningView,p=devicePalette(),rows=listeningRows(c),valid=listeningValid(c),duration=c.duration;
    const {x,y,w,h,count,left,right,trackW,rowH}=l;v.panel=l;
    Listening.scroll=Math.min(Math.max(0,Listening.scroll),Math.max(0,rows.length-count));
    const motion=v.scrollMotion,scrollKey=[c.identity,c.layout,count,rowH,W,H].join(":");
    if(motion.key!==scrollKey||motion.sections!==c.sections||motion.data!==c.data||motion.target!==Listening.scroll){
        listeningScrollSnap();motion.key=scrollKey;motion.sections=c.sections;motion.data=c.data;
    }
    if(Listening.reveal){
        const i=rows.findIndex(s=>s.id===Listening.focus);Listening.reveal=false;
        if(i>=0){
            Listening.scroll=Math.max(0,Math.min(i-Math.floor((count-1)/2),rows.length-count));
            motion.from=motion.value;motion.target=Listening.scroll;motion.start=performance.now();
            if(REDUCE_MOTION)listeningScrollSnap();else if(motion.from!==motion.target)clock.wake();
        }
    }
    const key=[left,trackW,duration,valid].join(":");
    if(!v.cache||v.cache.data!==c.data||v.cache.key!==key){
        const tracks=new Map();
        if(valid)for(const [id,intervals] of c.data.groups)tracks.set(id,intervals.map(([a,b])=>[left+a/duration*trackW,Math.max(1,(b-a)/duration*trackW)]));
        v.cache={data:c.data,key,tracks};
    }
    deviceMaterial(gr,"shell",l,"device");hits.add("listening-panel",x,y,w,h);
    const head=l.head;
    gr.FillSolidRect(head.x+dp(7),head.y+dp(8),dp(3),head.h-dp(16),withAlpha(p.accent,v.alpha));
    gr.DrawText("时间轴",fontFor("时间轴",13,700,"oxanium"),withAlpha(p.fg,v.alpha),head.x+dp(18),head.y+dp(6),dp(90*l.scale),head.h-dp(12),DT_SINGLE);
    const statusW=Math.min(dp(230*l.scale),head.w-dp(150*l.scale)),statusX=l.close.x-statusW-dp(12);
    if(statusW>dp(30)){
        gr.FillSolidRect(statusX,head.y+head.h/2-dp(2),dp(4),dp(4),withAlpha(shown.status==="演奏中"?p.accent:p.muted,v.alpha));
        listeningText(gr,listeningName(shown.section)+" · "+shown.status,statusX+dp(8),head.y+dp(9),statusW-dp(8),p.fg,1);
    }
    listeningButton(gr,"×","close",l.close.x,l.close.y,l.close.w,true);
    deviceWell(gr,l.console);deviceMaterial(gr,"screen",l.screen,"screen");
    segmentDraw(gr,c,l);
    const ticks=Math.max(1,Math.min(4,Math.floor(trackW/dp(110*l.scale))));
    listeningText(gr,"声部活动",l.screen.x+dp(8),l.screen.y+dp(3),l.nameW-dp(12),p.muted);
    if(valid)for(let i=0;i<=ticks;i++){
        const xx=left+trackW*i/ticks;
        listeningText(gr,fmtTime(duration*i/ticks),xx-dp(i===ticks?38*l.scale:0),l.screen.y+dp(2),dp(55*l.scale),p.muted);
        gr.FillSolidRect(xx,l.rows.y,HAIR,l.rows.h,withAlpha(p.ink,.065*v.alpha));
    }
    gr.FillSolidRect(left-HAIR,l.screen.y+dp(3),HAIR,l.screen.h-dp(6),withAlpha(p.edge,.6*v.alpha));
    gr.PushClip(l.screen.x+dp(4),l.rows.y,l.screen.w-dp(8),l.rows.h);
    try {for(let n=Math.floor(motion.value);n<Math.min(rows.length,Math.ceil(motion.value+count));n++){
        const section=rows[n],yy=l.rows.y+Math.round((n-motion.value)*rowH),on=section.id===Listening.focus;
        const hot=["listening-row:","listening-track:"].some(prefix=>ListeningAppearance.hot===prefix+section.id);
        const rowState=listeningControlState("row-focus:"+section.id);listeningTransitionTo(rowState.on,on?1:0,120,performance.now());
        if(n%2)gr.FillSolidRect(l.screen.x+dp(4),yy,l.screen.w-dp(8),rowH,withAlpha(p.ink,.035*v.alpha));
        if(hot)gr.FillSolidRect(l.screen.x+dp(4),yy,l.screen.w-dp(8),rowH,withAlpha(p.ink,.08*v.alpha));
        if(on||rowState.on.value){
            gr.FillSolidRect(l.screen.x+dp(4),yy,l.screen.w-dp(8),rowH,withAlpha(p.selected,v.alpha*Math.max(on?.5:0,rowState.on.value)));
            gr.FillSolidRect(l.screen.x+dp(4),yy,dp(3),rowH,withAlpha(p.accent,v.alpha));
        }
        listeningText(gr,listeningName(section),l.screen.x+dp(10),yy+(rowH-dp(20*l.scale))/2,l.nameW-dp(16),on?p.accent:p.fg);
        gr.FillSolidRect(l.screen.x+dp(4),yy+rowH-HAIR,l.screen.w-dp(8),HAIR,withAlpha(p.ink,.11*v.alpha));
        const bars=valid?v.cache.tracks.get(section.id)||[]:[];
        for(const [start,width] of bars){const bw=Math.max(0,Math.min(width,right-start));if(bw)deviceEventDraw(gr,start,yy+dp(8*l.scale),bw,dp(9*l.scale),on);}
        if(!bars.length)listeningText(gr,valid?"—":"无同步数据",left+dp(8),yy+dp(3),trackW,p.muted);
        if(v.interactive){
            const hitY=Math.max(yy,l.rows.y),hitH=Math.min(yy+rowH,l.rows.y+l.rows.h)-hitY;
            if(hitH>0){
                hits.add("listening-row",l.screen.x+dp(4),hitY,l.nameW-dp(4),hitH,{id:section.id,tip:listeningName(section)+" · 点击聚焦声部"});
                hits.add("listening-track",left,hitY,trackW,hitH,{id:section.id,key:c.key,data:c.data,enabled:valid,empty:valid&&!bars.length,tip:valid&&!bars.length?"无活动事件":valid?"点击定位播放":"无同步数据"});
            }
        }
        const mark=ListeningAppearance.locate,k=mark?Math.max(0,1-(performance.now()-mark.at)/200):0;
        if(valid&&mark&&mark.id===section.id&&k>0&&!REDUCE_MOTION)gr.FillSolidRect(left+mark.time/duration*trackW,yy,dp(2),rowH,withAlpha(p.fg,k*.6*v.alpha));
    }} finally {gr.PopClip();}
    if(valid){
        const px=left+Math.max(0,Math.min(1,c.time/duration))*trackW;
        gr.FillSolidRect(px,l.rows.y,HAIR,l.rows.h,withAlpha(p.accent,v.alpha));
        const tagW=Math.min(dp(48*l.scale),trackW),tagX=Math.max(left,Math.min(right-tagW,px-tagW/2)),tagY=l.screen.y;
        const dragging=!!ListeningScrub.gesture,hot=ListeningAppearance.hot==="listening-playhead:";
        devicePlate(gr,{x:tagX,y:tagY,w:tagW,h:dp(17*l.scale)},deviceMix(p.accent,dragging?p.low:p.high,dragging?.16:hot?.18:0),dp(2));
        gr.FillSolidRect(tagX+HAIR,tagY+HAIR,tagW-2*HAIR,HAIR,withAlpha(p.rimHigh,v.alpha));
        gr.DrawText(fmtTime(c.time),fontFor("00:00",9,700,"oxanium"),withAlpha(0xff21150b,v.alpha),tagX,tagY,tagW,dp(17*l.scale),DT_CENTER_SINGLE);
        gr.FillPolygon(withAlpha(p.accent,v.alpha),0,[px-dp(3),tagY+dp(17*l.scale),px+dp(3),tagY+dp(17*l.scale),px,tagY+dp(21*l.scale)]);
        if(v.interactive)hits.add("listening-playhead",tagX,tagY,tagW,dp(21*l.scale),{identity:c.identity,data:c.data,width:trackW,tip:"拖动定位播放时间"});
    }
    const railX=right+dp(3),railW=l.screen.x+l.screen.w-railX-dp(4);
    for(const [id,title,step,yy,enabled] of [["up","▲",-count,l.screen.y+dp(3),Listening.scroll>0],["down","▼",count,l.screen.y+dp(26*l.scale),Listening.scroll<rows.length-count]]){
        const a={id:"listening-scroll",x:railX,y:yy,w:railW,h:dp(20*l.scale),data:{id,step,enabled,reason:enabled?"":id==="up"?"已到最上方":"已到最下方"}};
        listeningControlDraw(gr,a,title,{subtle:true});if(v.interactive)hits.add(a.id,a.x,a.y,a.w,a.h,a.data);
    }
    deviceWell(gr,l.footer);segmentFooter(gr,c,l);
    const gap=dp(6),bw=(l.nav.w-gap)/2;
    for(const [id,title,xx,direction] of [["prev","上次进入",l.nav.x,-1],["next","下次进入",l.nav.x+bw+gap,1]]){
        const target=listeningEntry(c,direction);listeningButton(gr,title,id,xx,l.nav.y,bw,target.time!==null,target.reason);
    }
}

function listeningFocusOverlay(gr,g) {
    if(!Listening.focus)return;
    for(const item of g.sections) {
        if(item.s.id===Listening.focus) {
            chartPath(gr,item.glowPaths?item.glowPaths[2]:item.polygon,C.fg,Math.max(HAIR,dp(2)),true);
        } else if(item.polygon)gr.FillPolygon(withAlpha(C.bg,.22),0,item.polygon);
    }
}
