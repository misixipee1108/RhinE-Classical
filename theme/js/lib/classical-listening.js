"use strict";
// Recording-time interaction model. No player, drawing, audio or stage dependencies.
const Listening = { focus:"", open:false, scroll:0, reveal:false, binding:null };
const LISTENING_NAMES = {violin_1:"第一小提琴",violin_2:"第二小提琴",viola:"中提琴",cello:"大提琴",bass:"低音提琴",flute:"长笛",oboe:"双簧管",clarinet:"单簧管",bassoon:"大管",horn:"圆号",trumpet:"小号",trombone:"长号",tuba:"大号",timpani:"定音鼓",percussion:"打击乐",harp:"竖琴",piano:"钢琴",keyboard:"键盘",solo:"钢琴"};
function listeningName(section) { return section.name_zh || LISTENING_NAMES[section.id] || "未命名声部"; }
function listeningReset() { Listening.focus="";Listening.scroll=0;Listening.reveal=false;Listening.binding=null; }
function listeningFocus(id,sections,toggle=true) {
    if(!sections.some(s=>s.id===id))return false;
    Listening.focus=toggle&&Listening.focus===id?"":id;Listening.reveal=true;return true;
}
function listeningBind(context) {
    const previous=Listening.binding;
    if(previous&&(previous.key!==context.key||previous.layout!==context.layout))listeningReset();
    Listening.binding=context;
    if(!context.sections.some(s=>s.id===Listening.focus))Listening.focus="";
    return context;
}
function listeningValid(c) {
    return !!(c&&c.playing&&c.data&&c.key&&c.bound===c.key&&c.layout===c.data.layout&&c.data.mode==="score_aligned"&&c.data.groups instanceof Map);
}
function listeningSnapshot(c) {
    const section=c.sections.find(s=>s.id===Listening.focus),valid=listeningValid(c);
    const intervals=valid&&section?c.data.groups.get(section.id)||[]:[];
    let status=!valid?"无同步数据":!intervals.length?"无活动事件":"休止";
    let lo=0,hi=intervals.length;
    while(lo<hi){const mid=(lo+hi)>>>1;if(intervals[mid][0]<=c.time)lo=mid+1;else hi=mid;}
    if(lo&&c.time<intervals[lo-1][1])status="演奏中";
    return {section,valid,intervals,status,review:valid&&!c.data.reviewed?(c.data.follow?"总谱跟随 · 声部为估算":"对齐待校验"):""};
}
function listeningEntry(c,direction) {
    const s=listeningSnapshot(c);
    if(!s.section)return {time:null,reason:"请先选择声部"};
    if(!s.valid)return {time:null,reason:"无同步数据"};
    if(!Number.isFinite(c.time))return {time:null,reason:"播放位置不可用"};
    const values=s.intervals,epsilon=1e-7;
    let lo=0,hi=values.length;
    while(lo<hi){const mid=(lo+hi)>>>1;if(values[mid][0]<(direction<0?c.time-epsilon:c.time+epsilon))lo=mid+1;else hi=mid;}
    const index=direction<0?lo-1:lo;
    return index>=0&&index<values.length?{time:values[index][0],reason:""}:{time:null,reason:direction<0?"没有更早的进入":"没有更晚的进入"};
}
