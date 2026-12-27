"use strict";
// Recording-time selections; no playback or file writes in pointer operations.
const Segments={identity:"",range:null,draft:null,gesture:null,notice:"",noticeUntil:0,changed:0,changeDuration:120,flashSlot:-1,flashAt:0,save:false,confirm:null};
const SEGMENT_NUMERALS=["I","II","III","IV","V"];
function segmentNotice(message,ms=1500){Segments.notice=message;Segments.noticeUntil=performance.now()+ms;listeningWake();}
function segmentChanged(duration=120){Segments.changed=performance.now();Segments.changeDuration=duration;listeningWake();}
function segmentStopMode(){if(typeof segmentPlayerStop==="function")segmentPlayerStop();}
function segmentReset(){
    segmentStopMode();Object.assign(Segments,{identity:"",range:null,draft:null,gesture:null,notice:"",noticeUntil:0,save:false,confirm:null});
}
function segmentSync(c){
    if(Segments.identity!==c.identity){segmentReset();Segments.identity=c.identity;}
    if(!listeningValid(c)){
        if(Segments.gesture||Segments.draft)segmentCancel();
        if(typeof SegmentPlayer!=="undefined"&&SegmentPlayer.mode!=="normal")segmentStopMode();
    }
    return listeningValid(c)&&Number.isFinite(c.duration)&&c.duration>=1;
}
function segmentRange(a,b,duration){
    if(![a,b,duration].every(Number.isFinite))return null;
    const start=Math.max(0,Math.min(duration,Math.min(a,b))),end=Math.max(0,Math.min(duration,Math.max(a,b)));
    return end-start>=1-1e-8?{a:start,b:end}:null;
}
function segmentCancel(){
    const s=Segments;
    if(s.gesture)s.range=s.gesture.before;
    else if(s.draft)s.range=s.draft.before;
    s.gesture=null;s.draft=null;segmentChanged();
}
function segmentBegin(c,x,left,width,kind="range"){
    if(!segmentSync(c))return false;
    segmentStopMode();Segments.save=false;Segments.confirm=null;
    const time=listeningTimeAt(x,left,width,c.duration),before=Segments.draft?Segments.draft.before:Segments.range;
    Segments.gesture={kind,x,time,left,width,duration:c.duration,key:c.identity,data:c.data,before,base:Segments.range&&{...Segments.range},moved:false,end:time};
    return true;
}
function segmentMove(c,x,threshold){
    const g=Segments.gesture;if(!g)return false;
    if(c.identity!==g.key||c.data!==g.data||!listeningValid(c)){segmentCancel();return true;}
    const t=listeningTimeAt(x,g.left,g.width,g.duration);
    if(Math.abs(x-g.x)>threshold)g.moved=true;
    if(g.kind!=="range"&&g.base){
        g.moved=true;
        Segments.range=g.kind==="a"?{a:Math.min(t,g.base.b-1),b:g.base.b}:{a:g.base.a,b:Math.max(t,g.base.a+1)};
    }else if(g.moved){g.end=t;Segments.draft=null;}
    listeningWake();return true;
}
function segmentEnd(c,x,threshold){
    const g=Segments.gesture;if(!g)return false;
    segmentMove(c,x,threshold);if(!Segments.gesture)return true;
    if(g.kind!=="range") {Segments.draft=null;}
    else if(g.moved){
        const r=segmentRange(g.time,g.end,g.duration);Segments.range=r||g.before;Segments.draft=null;
        if(!r)segmentNotice("片段至少需要 1 秒");
    }else if(Segments.draft){
        const r=segmentRange(Segments.draft.a,g.time,g.duration);
        if(r){Segments.range=r;Segments.draft=null;}else segmentNotice("片段至少需要 1 秒，请重新选择另一端");
    }else {Segments.draft={a:g.time,before:g.before};segmentChanged(100);}
    Segments.gesture=null;if(!Segments.draft)segmentChanged();return true;
}
function segmentEscape(){
    if(Segments.confirm||Segments.save){Segments.confirm=null;Segments.save=false;segmentChanged();return true;}
    if(Segments.gesture||Segments.draft){segmentCancel();return true;}return false;
}
function segmentAnimations(now){
    if(typeof REDUCE_MOTION!=="undefined"&&REDUCE_MOTION)return false;
    return now-Segments.changed<Segments.changeDuration||now-Segments.flashAt<200||now<Segments.noticeUntil||
        (typeof SegmentPlayer!=="undefined"&&now-SegmentPlayer.flashAt<120);
}
