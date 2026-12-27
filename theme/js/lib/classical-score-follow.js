"use strict";
// Approximate listening positions live outside the editable score workspace and never seek the player.
const ScoreFollow={index:null,current:null,job:null,serial:0,timer:0,wanted:false,offset:0,mode:"",number:0,activity:null,background:false,started:false,hallStatus:""};
function scoreFromHall(command,x,y){
    // Open the recording's reader, even if the last visit ended on a library preview.
    ScoreAcquire.visible=false;ScoreAcquire.picker=null;
    ScoreView.sources=false;ScoreView.mouse={x,y};
    send("view","score");
    const data=ScoreView.data;
    if(!data||ScoreView.browsing||data.recording.identity!==scoreRecording()?.identity)return;
    if(command==="choose"&&ScoreFollow.hallStatus==="choose")scoreFollowRequest(0,true);
    if(command==="tasks"&&["pending","ranges"].includes(ScoreFollow.hallStatus))conversionShow(data.document_id);
}
// Entering ORCH can prepare the shared result without moving the PDF or
// turning on reader following. Manual page turns only detach the PDF cursor.
function scoreFollowHall(){
    const s=ScoreFollow,v=ScoreView;
    if(typeof SignalMode==="undefined"||SignalMode!=="hall"||STATE.view!=="signal"||!fb.IsPlaying||
       !v.readerOnly||s.job||!ScoreHost.config||
       (Hall.effectiveTemplate||Hall.template)!=="symphony")return;
    const h=fb.GetNowPlaying();
    const identity=classicalRecordingIdentity(h);
    const binding=ScoreHost.bindings.find(b=>b.identity===identity);
    if(!v.data||v.browsing||identity!==v.data.recording.identity||binding&&v.path!==binding.workspace){
        scoreLoadBound();return;
    }
    const d=ClassicalTimeline.data;
    if(d?.mode==="test"||d?.reviewed||d?.follow)return;
    if(s.index){
        if(classicalFollowAttach(s.activity,h))classicalTimelineCalibrate(s.offset);
    }else if(!s.hallStatus)scoreFollowRequest(0,false,true,true);
}
function scoreFollowPublish(){
    const s=ScoreFollow,h=fb.IsPlaying?fb.GetNowPlaying():null;
    if(!h||classicalRecordingIdentity(h)!==s.index.document.recording.identity)return;
    if(ClassicalTimeline.data?.follow)classicalTimelineClear();
    classicalFollowAttach(s.activity,h);
    classicalTimelineCalibrate(s.offset);
}
function scoreFollowPause(reset=false,keepHall=false){
    const s=ScoreFollow,v=ScoreView;
    if(!reset&&s.background)return;
    s.serial++;
    if(s.job&&ScoreHost.jobs.has(s.job))utils.WriteTextFile(scoreRoot()+"jobs\\"+s.job+".cancel","cancel",false);
    if(s.timer)window.ClearInterval(s.timer);
    s.job=null;s.timer=0;s.current=null;s.background=false;v.follow=false;
    ScoreMotion.mark=null;
    if(reset){
        if(!keepHall){
            if(ClassicalTimeline.data?.follow)classicalTimelineClear();
            else if(s.offset)classicalTimelineCalibrate(0);
        }
        s.index=null;s.number=0;s.mode="";s.offset=0;s.activity=null;s.started=false;s.hallStatus="";
    }
    else s.wanted=false;
}
function scoreFollowLabel(){
    const s=ScoreFollow;
    if(s.job)return s.background?"跟随播放":"对齐中";
    if(!ScoreView.follow)return s.started?"继续跟随":"跟随播放";
    if(!fb.IsPlaying)return "等待播放";
    return s.mode==="page"?"估算翻页":"跟随中";
}
function scoreFollowToggle(){
    const s=ScoreFollow,v=ScoreView;
    if(!v.data||v.browsing)return;
    if(s.background){s.background=false;s.wanted=true;scoreWake();return;}
    if(v.follow||s.job){scoreFollowPause();scoreWake();return;}
    if(s.index)scoreFollowStart();
    else scoreFollowRequest();
}
function scoreFollowRequest(number=0,choose=false,automatic=false,background=false){
    const s=ScoreFollow,v=ScoreView,data=v.data;
    if(!data||v.browsing||s.job)return;
    const {recording,document_id}=data;
    if(scoreRecording()?.identity!==recording.identity)return;
    scoreFollowPause();
    const serial=s.serial,fields=typeof ClassicalMeta!=="undefined"?ClassicalMeta.fields||{}:{};
    const meta={movement:fields.movement||"",title:fields.title||""};
    const args={recording,document_id,meta,number,choose};
    s.background=background;s.wanted=!background;s.hallStatus="";
    s.job=scoreJob("follow",args,r=>{
        if(s.serial!==serial||v.data!==data)return;
        const silent=s.background;
        s.job=null;s.background=false;
        if(!r.ok){
            s.wanted=false;s.hallStatus="unavailable";
            if(silent)scoreWake();else scoreNotice(r.error);
            return;
        }
        const a=r.result;
        if(a.status!=="ready"){
            s.hallStatus=a.status;
            if(silent){scoreWake();return;}
            s.wanted=automatic;
            if(automatic||scoreOverlay()||scoreLanding()||(typeof STATE!=="undefined"&&STATE.view!=="score")){
                scoreNotice(a.message||"请点「跟随播放」选择乐章");return;
            }
            if(a.status==="choose"){
                const menu=window.CreatePopupMenu();
                for(const m of a.choices)menu.AppendMenuItem(0,m.number,"第 "+m.number+" 乐章  ·  第 "+m.pages.join("–")+" 页");
                const n=menu.TrackPopupMenu(v.mouse.x,v.mouse.y,0);
                if(n)scoreFollowRequest(n);
            }else conversionShow(document_id);
            scoreWake();return;
        }
        if(a.document_id!==document_id||a.identity!==recording.identity||scoreRecording()?.identity!==a.identity)return;
        s.index=ScoreModel.index({...data,pages:v.document.pages,annotations:[],measures:a.measures,occurrences:a.occurrences});
        s.mode=a.mode;s.number=a.number;s.offset=0;s.activity=a.activity||null;
        s.hallStatus=a.mode==="page"?"page":s.activity?.events?.length?"ready":"unavailable";
        scoreFollowPublish();
        if(silent){scoreWake();return;}
        scoreFollowStart();
        scoreNotice(s.mode==="page"?"谱面位置不足，按乐章时长估算翻页":"跟随第 "+s.number+" 乐章 · 位置为估算，可在谱面右键校准");
    });
    if(!s.job){s.wanted=false;s.background=false;s.hallStatus="unavailable";}
    scoreWake();
}
function scoreFollowAt(){
    const s=ScoreFollow;
    if(!s.index||!fb.IsPlaying)return null;
    const t=Math.max(0,Math.min(s.index.document.recording.duration-.00001,fb.PlaybackTime+s.offset));
    return ScoreModel.current(s.index,t,classicalRecordingIdentity(fb.GetNowPlaying()));
}
function scoreFollowStart(){
    const s=ScoreFollow,v=ScoreView;
    v.pen=false;v.follow=true;s.wanted=true;s.started=true;s.current=null;
    ScoreMotion.mark=null;
    if(!fb.IsPlaying&&s.index.timed.length){
        const first=s.index.measures.get(s.index.timed[0].measure_id);
        scoreGoPage(first.page,true);
    }
    if(!s.timer)s.timer=window.SetInterval(()=>{
        if(!v.follow||!v.data||STATE.view!=="score"||scoreOverlay()||scoreLanding())return;
        // Wake once per change of position. Pauses and long rests cost no repaints.
        if(scoreFollowAt()!==s.current)clock.wake();
    },60);
    scoreWake();
}
function scoreFollowSeek(){
    ScoreMotion.paper=null;ScoreMotion.mark=null;
    if(ScoreMotion.spread)ScoreMotion.spread.snap=true;
    ScoreFollow.current=null;
    scoreFollowUpdate(performance.now(),true);
}
function scoreFollowUpdate(now=performance.now(),seeking=false){
    const v=ScoreView,s=ScoreFollow,l=v.layout;
    if(!v.follow||!s.index||v.gesture||v.browsing)return;
    const current=scoreFollowAt();
    if(current===s.current)return;
    scoreMarkChange(s.current,current,now);
    s.current=current;
    if(!current)return;
    const m=s.index.measures.get(current.measure_id),page=l.pages[m.page-1];
    if(!page)return;
    v.focusPage=page.index;
    if(!l.spread){
        const r=scorePageRect(page,m.rect),port=l.viewport;
        const dy=r.y+Math.min(r.h,port.h)/2-port.y-port.h/2,dx=r.x+r.w/2-port.x-port.w/2;
        const y=Math.max(0,Math.min(l.maxScroll,v.scroll+dy));
        const x=Math.max(0,Math.min(page.w-port.w,v.pan+dx));
        const fromY=v.scroll,fromX=v.pan;
        if(Math.abs(dy)>port.h*.18||r.y+r.h<port.y||r.y>port.y+port.h)v.scroll=y;
        if(Math.abs(dx)>port.w*.32)v.pan=x;
        if(!seeking&&Math.abs(v.scroll-fromY)<port.h&&Math.abs(v.pan-fromX)<port.w)
            scorePaperMove(v.pan-fromX,v.scroll-fromY,1,200);
    }
    v.layout=scoreGeometry();
}
// Preload the next spread in performance order, including a jump back to a repeat.
function scoreFollowNext(l){
    const s=ScoreFollow;
    if(!s.current)return [];
    const group=l.shown[0].group;
    for(let i=s.index.timed.indexOf(s.current)+1;i<s.index.timed.length;i++){
        const m=s.index.measures.get(s.index.timed[i].measure_id),next=l.pages[m.page-1].group;
        if(next!==group)return l.groups[next].pages;
    }
    return [];
}
function scoreFollowDraw(gr,page,now,opacity){
    const s=ScoreFollow;
    if(!ScoreView.follow||!s.current||ScoreView.browsing||!opacity)return;
    const m=s.index.measures.get(s.current.measure_id),mark=ScoreMotion.mark;
    if(mark&&!REDUCE_MOTION&&now<mark.start+mark.ms){
        if(mark.slide){
            if(page.number===m.page)scoreDrawMark(gr,page,m,scoreMarkRect(mark,now),opacity);
        }else{
            const k=easeInOut((now-mark.start)/mark.ms);
            scoreDrawMark(gr,page,mark.from,mark.from.rect,(1-k)*opacity);
            scoreDrawMark(gr,page,m,m.rect,k*opacity);
        }
    }else{
        ScoreMotion.mark=null;
        scoreDrawMark(gr,page,m,m.rect,opacity);
    }
}
function scoreDrawMark(gr,page,m,rect,alpha){
    if(m.page!==page.number||alpha<=0)return;
    const edge=withAlpha(C.accent,alpha);
    if(m.page_only){scoreFrame(gr,page,edge);return;}
    const r=scorePageRect(page,rect),line=dp(2);
    gr.FillSolidRect(r.x,r.y,r.w,r.h,withAlpha(C.accent,.14*alpha));
    gr.FillSolidRect(r.x,r.y,line,r.h,withAlpha(C.accent,.86*alpha));
    gr.FillSolidRect(r.x,r.y,r.w,line,edge);
    gr.FillSolidRect(r.x,r.y+r.h-line,r.w,line,edge);
}
function scoreFollowAnchor(x,y){
    const s=ScoreFollow,p=scorePoint(x,y);
    if(!p||!s.index||!fb.IsPlaying||classicalRecordingIdentity(fb.GetNowPlaying())!==s.index.document.recording.identity)return null;
    const boxes=s.index.document.measures.filter(m=>m.page===p.page);
    const m=ScoreModel.at({measures:boxes.filter(m=>!m.page_only)},p.page,p.nx,p.ny)||boxes[0];
    if(!m)return null;
    const t=fb.PlaybackTime+s.offset;
    return s.index.timed.filter(o=>o.measure_id===m.id).sort((a,b)=>Math.abs(a.start-t)-Math.abs(b.start-t))[0];
}
function scoreFollowCalibrate(anchor){
    const s=ScoreFollow;
    if(!s.index||!fb.IsPlaying||classicalRecordingIdentity(fb.GetNowPlaying())!==s.index.document.recording.identity)return;
    s.offset=anchor?anchor.start-fb.PlaybackTime:0;
    classicalTimelineCalibrate(s.offset);
    scoreFollowStart();
    scoreNotice(anchor?"本次跟随已校准 · 可在右键菜单恢复":"已恢复自动跟随");
}
