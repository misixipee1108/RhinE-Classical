"use strict";
// Shared device input feedback. No recording or playback ownership.
const ListeningAppearance = {
    controls:new Map(),hot:"",pressed:"",suppressRelease:false,lastHandle:"a",locate:null,
};
function listeningControlKey(a) {
    if(!a)return "";
    const d=a.data;
    return a.id+":"+(d&&typeof d==="object"?(d.id||""):(d===undefined?"":d));
}
function listeningControlManaged(a) {
    return !!a&&["listening-button","listening-scroll","segment-action","score-action","hall-score","hall-template"].includes(a.id);
}
function listeningControlEnabled(a) {return !!a&&!(a.data&&a.data.enabled===false);}
function listeningTransition(value=0) {return {value,from:value,to:value,start:0,duration:0};}
function listeningTransitionStep(t,now) {
    const k=REDUCE_MOTION?1:Math.max(0,Math.min(1,(now-t.start)/Math.max(1,t.duration)));
    t.value=t.from+(t.to-t.from)*(1-Math.pow(1-k,3));return k<1&&t.from!==t.to;
}
function listeningTransitionTo(t,to,duration,now) {
    listeningTransitionStep(t,now);
    if(t.to!==to){t.from=t.value;t.to=to;t.duration=duration;t.start=now;}
    if(REDUCE_MOTION)t.value=t.to;
}
function listeningControlState(key) {
    const s=ListeningAppearance;
    if(!s.controls.has(key))s.controls.set(key,{hover:listeningTransition(),press:listeningTransition(),on:listeningTransition()});
    return s.controls.get(key);
}
function listeningControlHover(a,x,y) {
    const s=ListeningAppearance,now=performance.now(),key=listeningControlKey(a);
    if(s.hot!==key){
        if(s.hot)listeningTransitionTo(listeningControlState(s.hot).hover,0,120,now);
        s.hot=key;
        if(key)listeningTransitionTo(listeningControlState(key).hover,1,90,now);
        listeningWake();
    }
    if(s.pressed)listeningTransitionTo(listeningControlState(s.pressed).press,s.pressed===key?1:0,60,now);
    if(a&&["segment-range","segment-a","segment-b","listening-track"].includes(a.id))window.Repaint();
}
function listeningControlDown(a) {
    ListeningAppearance.suppressRelease=false;
    if(!listeningControlManaged(a))return false;
    const s=ListeningAppearance,key=listeningControlKey(a);s.pressed=listeningControlEnabled(a)?key:"";
    if(s.pressed){const t=listeningControlState(key).press;t.value=t.from=.35;t.to=1;t.start=performance.now();t.duration=60;}
    listeningWake();return true;
}
// null: not ours, false: consumed/cancelled, true: caller may dispatch its business action.
function listeningControlUp(a) {
    const s=ListeningAppearance,key=s.pressed;
    if(s.suppressRelease){s.suppressRelease=false;return false;}
    if(!key&&!listeningControlManaged(a))return null;
    const ok=!!key&&key===listeningControlKey(a)&&listeningControlEnabled(a);
    if(key)listeningTransitionTo(listeningControlState(key).press,0,110,performance.now());
    s.pressed="";listeningWake();return ok;
}
function listeningControlCancel() {
    if(typeof listeningScrubCancel==="function")listeningScrubCancel();
    const s=ListeningAppearance,now=performance.now();
    if(s.pressed)s.suppressRelease=true;
    if(s.pressed)listeningTransitionTo(listeningControlState(s.pressed).press,0,110,now);
    if(s.hot)listeningTransitionTo(listeningControlState(s.hot).hover,0,120,now);
    s.pressed="";s.hot="";
}
function listeningAppearanceAnimate(now) {
    const s=ListeningAppearance;
    let moving=false;
    for(const [key,c] of s.controls){
        for(const t of [c.hover,c.press,c.on])moving=listeningTransitionStep(t,now)||moving;
        if(!c.hover.value&&!c.press.value&&!c.on.value&&key!==s.hot&&key!==s.pressed)s.controls.delete(key);
    }
    if(s.locate&&now-s.locate.at<200&&!REDUCE_MOTION)moving=true;
    return moving;
}
// Geometry is supplied by callers; strategies only paint inside it.

function listeningControlDraw(gr,a,title,options={}) { deviceControlDraw(gr,a,title,options); }

function listeningHandleDraw(gr,tag,px,y,h,active=false) { deviceHandleDraw(gr,tag,px,y,h,active); }

function listeningHandleHit(a,x) {
    if(!a||!["segment-range","segment-a","segment-b"].includes(a.id))return a;
    const range=typeof Segments!=="undefined"&&!Segments.draft&&Segments.range;
    if(!range||!a.data||!a.data.width)return a;
    const c=listeningContext(),left=a.data.left,width=a.data.width;
    if(!(c.duration>0))return a;
    const da=Math.abs(x-left-range.a/c.duration*width),db=Math.abs(x-left-range.b/c.duration*width),radius=dp(8);
    if(Math.min(da,db)>radius)return a.id==="segment-range"?a:{...a,id:"segment-range"};
    const tag=Math.abs(da-db)<1e-7?ListeningAppearance.lastHandle:da<db?"a":"b";
    return {...a,id:"segment-"+tag};
}
