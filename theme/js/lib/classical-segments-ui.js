"use strict";
function segmentPointerDown(a,x){
    if(typeof listeningHandleHit==="function")a=listeningHandleHit(a,x);
    if(!a||!["segment-range","segment-a","segment-b"].includes(a.id))return false;
    if(a.id!=="segment-range"&&typeof ListeningAppearance!=="undefined")ListeningAppearance.lastHandle=a.id==="segment-a"?"a":"b";
    return segmentBegin(listeningContext(),x,a.data.left,a.data.width,a.id==="segment-a"?"a":a.id==="segment-b"?"b":"range");
}
function segmentPointerMove(x,mask){
    if(!Segments.gesture)return false;
    if(!(mask&1)){segmentCancel();return true;}
    return segmentMove(listeningContext(),x,dp(5));
}
function segmentPointerUp(x){return segmentEnd(listeningContext(),x,dp(5));}
function segmentTime(t){return fmtTime(t)+"."+Math.floor((t%1)*10);}
function segmentButton(gr,title,id,x,y,w,enabled=true,selected=false,options={}){
    const h=options.h||dp(24*listeningScale()),data={id,enabled,tip:options.tip||"",reason:enabled?"":id==="clear"?"尚未选择片段":"请先选择至少 1 秒的片段，并确认同步数据有效"};
    listeningControlDraw(gr,{id:"segment-action",x,y,w,h,data},title,{...options,on:selected,primary:id==="loop"});
    if(Listening.focus&&ListeningView.interactive)hits.add("segment-action",x,y,w,h,data);
}

function segmentDraw(gr,c,l){
    const s=Segments,p=devicePalette(),valid=segmentSync(c),alpha=ListeningView.alpha,now=performance.now(),u=n=>dp(n*l.scale);
    const fade=REDUCE_MOTION?1:Math.min(1,Math.max(0,(now-s.changed)/s.changeDuration));
    const m=l.memory,labelW=Math.min(u(68),m.w*.24),slotGap=u(5),slotW=Math.min(u(38),(m.w-labelW-4*slotGap)/5);
    listeningText(gr,"片段记忆",m.x,m.y+u(3),labelW-u(4),p.muted);
    const deck={x:m.x+labelW-u(3),y:m.y-u(1),w:slotW*5+slotGap*4+u(6),h:u(32)};deviceWell(gr,deck);
    for(let i=0;i<5;i++){
        const saved=bookmarkSlots()[i],playing=SegmentPlayer.mode==="bookmark"&&SegmentPlayer.slot===i;
        const tip=saved?"书签 "+SEGMENT_NUMERALS[i]+" · "+segmentTime(saved.a)+" — "+segmentTime(saved.b)+(saved.section?" · "+listeningName({id:saved.section}):""):"先选择片段，再保存";
        segmentButton(gr,SEGMENT_NUMERALS[i],"slot-"+i,m.x+labelW+i*(slotW+slotGap),m.y+u(1),slotW,valid,playing,
            {h:u(27),slot:true,saved:!!saved,playing,paused:fb.IsPaused,target:s.save,tip,success:!REDUCE_MOTION&&s.flashSlot===i?Math.max(0,1-(now-s.flashAt)/200):0});
    }
    if(!l.narrow)gr.FillSolidRect(l.actions.x-u(12),l.console.y+u(8),HAIR,u(26),withAlpha(p.edge,.5*alpha));
    const gap=u(6),bw=Math.min(u(76),(l.actions.w-gap*2)/3),looping=SegmentPlayer.mode==="loop",a=l.actions;
    if(!s.confirm){
    segmentButton(gr,looping?"停止循环":"循环","loop",a.x,a.y+u(1),bw,valid&&!!s.range&&!s.draft,looping,{h:u(27)});
    segmentButton(gr,"保存片段","save",a.x+bw+gap,a.y+u(1),bw,valid&&!!s.range&&!s.draft,s.save,{h:u(27)});
    segmentButton(gr,"清除选段","clear",a.x+(bw+gap)*2,a.y+u(1),bw,!!s.range||!!s.draft,false,{h:u(27)});
    }
    const message=l.confirm;
    if(s.confirm){
        const old=ListeningView.alpha;ListeningView.alpha*=fade;
        listeningText(gr,(s.confirm.action==="delete"?"删除":"替换")+"书签 "+SEGMENT_NUMERALS[s.confirm.slot]+"？",message.x,message.y,message.w*.5,p.fg);
        segmentButton(gr,s.confirm.action==="delete"?"删除":"替换","confirm",message.x+message.w*.5,message.y,message.w*.23,true,false,{h:message.h});
        segmentButton(gr,"取消","cancel",message.x+message.w*.75,message.y,message.w*.23,true,false,{h:message.h});ListeningView.alpha=old;
    }
    const band=l.band,{left,trackW}=l;
    gr.FillSolidRect(left,band.y,trackW,band.h,withAlpha(deviceMix(p.screen,p.low,.1),alpha));
    gr.FillSolidRect(left,band.y+band.h-HAIR,trackW,HAIR,withAlpha(p.edge,.35*alpha));
    listeningText(gr,"选段 A—B",l.abLabel.x,l.abLabel.y+(l.abLabel.h-u(20))/2,l.abLabel.w,p.muted,1);
    if(valid&&ListeningView.interactive)hits.add("segment-range",left,band.y,trackW,band.h,{left,width:trackW});
    const g=s.gesture,r=g&&g.moved&&g.kind==="range"?{a:Math.min(g.time,g.end),b:Math.max(g.time,g.end)}:s.draft?{a:s.draft.a,b:null}:s.range;
    if(valid&&r){
        const ax=left+r.a/c.duration*trackW,bx=r.b===null?ax:left+r.b/c.duration*trackW;
        gr.FillSolidRect(ax,band.y,Math.max(1,bx-ax),band.h,withAlpha(p.accent,(looping?.32:.18)*alpha));
        gr.FillSolidRect(ax,band.y,Math.max(1,bx-ax),looping?dp(2):HAIR,withAlpha(p.accent,alpha));
        for(const [tag,px] of [["A",ax],...(r.b===null?[]:[["B",bx]])]){
            const old=ListeningView.alpha;if(s.draft)ListeningView.alpha*=fade;
            listeningHandleDraw(gr,tag,px,band.y,band.h,!!g&&g.kind===tag.toLowerCase());
            const close=r.b!==null&&bx-ax<u(30),offset=tag==="A"?(close?-19:5):(close?5:-19);
            listeningText(gr,tag,Math.max(left,Math.min(l.right-u(14),px+u(offset))),band.y-u(2),u(14),p.fg,1);
            ListeningView.alpha=old;
            if(!s.draft&&ListeningView.interactive)hits.add(tag==="A"?"segment-a":"segment-b",px-dp(8),band.y,dp(16),band.h,{left,width:trackW});
            if(tag==="A"&&!REDUCE_MOTION&&now-SegmentPlayer.flashAt<120)gr.FillSolidRect(px-dp(1),band.y,dp(3),band.h,withAlpha(p.fg,alpha*(1-(now-SegmentPlayer.flashAt)/120)));
        }
    }
    // Empty readouts remain meaningful parts of the A—B group instead of a blank spacer.
    segmentRangeReadout(gr,r||{a:null,b:null},l.readout.x,l.readout.y-u(2),l.readout.w);
}

function segmentRangeReadout(gr,range,x,y,w){
    const p=devicePalette(),scale=listeningScale(),total=Math.min(w-dp(8),dp(290*scale)),cell=total/3,start=x+(w-total)/2;
    for(const [i,label,time] of [[0,"A",range.a],[1,"B",range.b],[2,"时长",range.a!==null&&range.b!==null?range.b-range.a:null]]){
        const labelW=Math.min(dp(26*scale),cell*.3);
        listeningText(gr,label,start+i*cell,y,labelW,p.muted,1);
        listeningText(gr,time===null?"—":segmentTime(time),start+i*cell+labelW,y,cell-labelW,p.fg,1);
    }
}

function segmentAction(a){
    if(!a||!a.id.startsWith("segment-"))return false;
    if(a.id!=="segment-action"||!a.data.enabled)return true;
    const id=a.data.id;
    if(id==="stop"){segmentStopMode();segmentChanged();return true;}
    if(!Listening.focus)return true;
    if(id==="clear"){segmentStopMode();Segments.range=null;Segments.draft=null;Segments.save=false;Segments.confirm=null;segmentChanged();}
    else if(id==="cancel"){Segments.confirm=null;Segments.save=false;segmentChanged();}
    else if(id==="loop"&&typeof segmentPlayerStart==="function"){
        if(SegmentPlayer.mode==="loop")segmentPlayerStop();else segmentPlayerStart("loop",Segments.range);segmentChanged();
    }else if(id==="save"){Segments.save=!Segments.save;Segments.confirm=null;segmentChanged();}
    else if(id.startsWith("slot-")&&typeof bookmarkClick==="function")bookmarkClick(Number(id.slice(5)));
    else if(id==="confirm"&&typeof bookmarkConfirm==="function")bookmarkConfirm();
    return true;
}
function segmentDrawStatus(gr,frame){
    if(typeof SegmentPlayer==="undefined"||SegmentPlayer.mode==="normal")return;
    const old=ListeningView.alpha;ListeningView.alpha=1;
    const title=SegmentPlayer.mode==="loop"?(fb.IsPaused?"循环已暂停 · 停止循环":"循环中 · 停止循环"):"书签 "+SEGMENT_NUMERALS[SegmentPlayer.slot]+" · 结束片段";
    const h=dp(23*listeningScale()),w=Math.min(frame.traceW,dp(240*listeningScale())),x=(W-w)/2,y=Math.min(H-h-dp(3),frame.traceY+frame.traceH+dp(2));
    listeningControlDraw(gr,{id:"segment-action",x,y,w,h,data:{id:"stop",enabled:true}},title,{on:true});
    hits.add("segment-action",x,y,w,h,{id:"stop",enabled:true});ListeningView.alpha=old;
}

function segmentFooter(gr,c,l){
    const s=Segments,p=devicePalette(),now=performance.now(),r=l.status;
    if(SegmentPlayer.mode!=="normal"){
        const title=SegmentPlayer.mode==="loop"?(fb.IsPaused?"循环已暂停 · 停止循环":"循环中 · 停止循环"):"书签 "+SEGMENT_NUMERALS[SegmentPlayer.slot]+" · 结束片段";
        segmentButton(gr,now<s.noticeUntil?s.notice+" · "+(SegmentPlayer.mode==="loop"?"停止循环":"结束片段"):title,"stop",r.x,r.y,r.w,true,true,{h:r.h});return;
    }
    const snap=listeningSnapshot(c),message=now<s.noticeUntil?s.notice:s.save?"请选择记忆槽位":s.draft?"选择另一端 · Esc 取消":snap.review||(!snap.valid?"无同步数据":s.range?"选段就绪 · 可循环或保存":"拖动选段或点击轨道定位");
    gr.FillSolidRect(r.x,r.y+r.h/2-dp(2),dp(4),dp(4),withAlpha(p.accent,ListeningView.alpha));
    listeningText(gr,message,r.x+dp(10),r.y,r.w-dp(12),p.muted);
}
