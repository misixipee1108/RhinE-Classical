"use strict";
// Playback ownership is independent of focus, visibility and the animation clock.
const SegmentPlayer={mode:"normal",range:null,identity:"",data:null,slot:-1,timer:null,expected:null,flashAt:-Infinity};
function segmentPlayerStop(){
    const p=SegmentPlayer;if(p.timer!==null)window.ClearInterval(p.timer);
    Object.assign(p,{mode:"normal",range:null,identity:"",data:null,slot:-1,timer:null,expected:null});
    window.Repaint();
}
function segmentPlayerValid(c){return listeningValid(c)&&c.identity===SegmentPlayer.identity&&c.data===SegmentPlayer.data;}
function segmentPlayerTimer(){
    const p=SegmentPlayer;
    if(p.timer!==null){window.ClearInterval(p.timer);p.timer=null;}
    if(p.mode!=="normal"&&fb.IsPlaying&&!fb.IsPaused)p.timer=window.SetInterval(segmentPlayerTick,25);
}
function segmentPlayerSeek(time){
    SegmentPlayer.expected={time,until:performance.now()+500};
    if(!listeningSeek(time,true)){segmentPlayerStop();return false;}return true;
}
function segmentPlayerStart(mode,range,slot=-1){
    const c=listeningContext();
    if(!listeningValid(c)||!range||!segmentRange(range.a,range.b,c.duration))return false;
    segmentPlayerStop();Object.assign(SegmentPlayer,{mode,range:{...range},identity:c.identity,data:c.data,slot});
    if(!segmentPlayerSeek(range.a))return false;
    if(mode==="bookmark"&&fb.IsPaused)fb.PlayOrPause();
    segmentPlayerTimer();listeningWake();return true;
}
function segmentPlayerUserSeek(time){
    const p=SegmentPlayer;if(p.mode==="normal")return;
    p.expected=null;
    if(time<p.range.a-1e-7||time>p.range.b+1e-7)segmentPlayerStop();
}
function segmentPlayerOnSeek(){
    const p=SegmentPlayer;if(p.mode==="normal")return;
    const c=listeningContext();if(!segmentPlayerValid(c)){segmentPlayerStop();return;}
    if(p.expected&&performance.now()<=p.expected.until&&Math.abs(c.time-p.expected.time)<.12){p.expected=null;return;}
    segmentPlayerUserSeek(c.time);
}
function segmentPlayerTick(){
    const p=SegmentPlayer;if(p.mode==="normal")return;
    const c=listeningContext();
    if(!segmentPlayerValid(c)){segmentPlayerStop();return;}
    if(fb.IsPaused){segmentPlayerTimer();return;}
    if(p.expected){
        if(Math.abs(c.time-p.expected.time)<.12)p.expected=null;
        else if(performance.now()>p.expected.until){segmentPlayerStop();segmentNotice("播放跳转未完成，已结束片段模式");}
        return;
    }
    const guard=p.range.b>=c.duration-.1?.1:0;
    if(c.time<p.range.b-guard)return;
    if(p.mode==="loop"){
        p.flashAt=performance.now();segmentPlayerSeek(p.range.a);listeningWake();
    }else{
        segmentPlayerStop();
        // The range is disarmed before toggling pause, so callbacks cannot repeat it.
        if(fb.IsPlaying&&!fb.IsPaused)fb.PlayOrPause();
        listeningWake();
    }
}
