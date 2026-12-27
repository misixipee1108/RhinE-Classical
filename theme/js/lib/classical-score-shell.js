"use strict";
// One navigation strip for the reader and library. Painting uses snapshots only.
function scoreUnit(n){return dp(n*listeningScale());}
// Keep Latin titles, numbers and abbreviations in the selected face even within Chinese labels.
function scoreTextRuns(value){
    return value.match(/[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]+|[^\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]+/g)||[];
}
function scoreTextWidth(gr,text,size,weight){
    return scoreTextRuns(text).reduce((n,s)=>n+gr.CalcTextWidth(s,fontFor(s,size,weight),true),0);
}
function scoreLabel(gr,value,x,y,w,h,size=11,weight=500,colour=C.fg,center=false){
    if(w<=0||h<=0)return;
    const text=String(value??""),runs=scoreTextRuns(text);
    if(runs.length<2){
        if(text)gr.DrawText(text,fontFor(text,size,weight),colour,x,y,w,h,(center?DT_CENTER_SINGLE:DT_SINGLE)|DT_ELLIPSIS);
        return;
    }
    const fonts=runs.map(s=>fontFor(s,size,weight));
    const widths=runs.map((s,i)=>gr.CalcTextWidth(s,fonts[i],true));
    let at=x+(center?Math.max(0,(w-widths.reduce((a,b)=>a+b,0))/2):0);
    for(let i=0;i<runs.length&&at<x+w;i++){
        gr.DrawText(runs[i],fonts[i],colour,at,y,x+w-at,h,DT_SINGLE|DT_ELLIPSIS);
        at+=widths[i];
    }
}
function scoreLine(gr,x,y,w,strong=false){
    if(w>0)gr.FillSolidRect(x,Math.round(y),w,HAIR,withAlpha(C.fg,strong?.5:.15));
}
function scoreFrame(gr,r,col){
    hallLightingBox(gr,r.x,r.y,r.w,r.h,col);
}
// Hover and press use the theme clock. Only mounted controls keep selection tweens.
const ScoreMotion={scene:"",since:-1,until:0,frame:0,values:new Map(),paper:null,spread:null,mark:null,layout:null,inside:false,cursor:0,recheck:false};
// Rebuild alongside mouse targets, so disabled or hidden commands cannot keep focus.
const ScoreKeys={items:[],focus:"",instant:false};
function scoreAnimateFor(ms){
    if(REDUCE_MOTION)return;
    ScoreMotion.until=Math.max(ScoreMotion.until,performance.now()+ms);
    clock.wake();
}
function scoreValue(id,target,ms=145){
    const m=ScoreMotion,now=performance.now();
    let t=m.values.get(id);
    if(!t||ScoreKeys.instant){t=listeningTransition(target);m.values.set(id,t);}
    t.frame=m.frame;
    if(t.to!==target)scoreAnimateFor(ms);
    listeningTransitionTo(t,target,ms,now);
    return t.value;
}
function scoreHit(id,r,enabled=true){
    if(r.w<=0||r.h<=0)return {hot:0,press:0};
    hits.add("score-action",r.x,r.y,r.w,r.h,{id,enabled});
    if(enabled)ScoreKeys.items.push({id,...r});
    const s=enabled&&ListeningAppearance.controls.get("score-action:"+id);
    if(!s)return {hot:0,press:0};
    return {hot:s.hover.value,press:REDUCE_MOTION?s.press.to:s.press.value};
}
function scoreRule(gr,x,y,w,amount,colour){
    if(amount<=0||w<=0)return;
    const width=Math.max(HAIR,Math.round(w*amount));
    gr.FillSolidRect(Math.round(x+(w-width)/2),Math.round(y),width,Math.max(HAIR,dp(2)),colour);
}
function scoreGlyph(gr,id,cx,cy,ink,k){
    const u=scoreUnit,w=Math.max(HAIR,u(1.15));
    const line=(x,y,a,b)=>gr.DrawLine(cx+u(x),cy+u(y),cx+u(a),cy+u(b),w,ink);
    if(id==="acquire"){
        const d=k*1.5;
        line(0,-6+d,0,2+d);line(-3,-1+d,0,2+d);line(0,2+d,3,-1+d);
        line(-5,3,-5,6);line(-5,6,5,6);line(5,6,5,3);
    }else if(id==="import"||id==="settings"){
        line(-6,-4,-1,-4);line(-1,-4,1,-2);line(1,-2,6,-2);
        line(-6,-4,-6,5);line(-6,5,6,5);line(6,5,6,-2);line(-6,0,6,-k);
    }else if(id==="pen"){
        line(-5,5,-4,1);line(-4,1,3,-6);line(3,-6,6,-3);line(6,-3,-1,4);
        line(-1,4,-5,5);line(1,-4,4,-1);
    }else if(id==="ink-undo"){
        line(-5,-1,5,-1);line(-5,-1,-2,-4);line(-5,-1,-2,2);
        line(5,-1,5,5);line(5,5,0,5);
    }
}
function scoreButton(gr,id,title,r,on=false,enabled=true,style="outline"){
    if(r.w<=0||r.h<=0)return;
    const p=scorePalette(),{hot,press}=scoreHit(id,r,enabled),primary=style==="primary",solid=enabled&&(on||primary);
    const {x,y,w,h}=r,edge=style!=="plain"&&style!=="tab",u=scoreUnit;
    const mark=primary?C["on-accent"]:on?p.screen:p.accent;
    const ink=!enabled?withAlpha(p.fg,.36):solid?mark:deviceMix(p.fg,p.emphasis,hot);
    if(solid){
        const fill=primary?p.accent:p.fg;
        gr.FillSolidRect(x,y,w,h,deviceMix(deviceMix(fill,0xffffffff,.13*hot),p.screen,.2*press));
        if(hot||press)scoreFrame(gr,{x:x+u(2),y:y+u(2),w:w-u(4),h:h-u(4)},withAlpha(mark,.45*hot+.25*press));
    }else{
        if(hot||press)gr.FillSolidRect(x,y,w,h,withAlpha(p.accent,.13*hot+.15*press));
        if(edge)scoreFrame(gr,r,withAlpha(deviceMix(p.fg,p.accent,hot),enabled?.36+.64*hot:.13));
        scoreRule(gr,x,y+h-dp(2),w,hot,p.accent);
    }
    const icon=(id==="acquire"||id==="import")&&w>=u(106)||(id==="pen"||id==="ink-undo")&&w>=u(46);
    const top=y+(REDUCE_MOTION?0:Math.round(press*u(1.3)));
    if(title==="‹"||title==="›"){
        const cx=x+w/2,cy=top+h/2,d=u(3)*(title==="‹"?1:-1);
        for(const s of [-1,1])gr.DrawLine(cx+d/2,cy+s*u(4),cx-d/2,cy,Math.max(HAIR,u(1.3)),ink);
        return;
    }
    if(icon)scoreGlyph(gr,id,x+(id==="pen"||id==="ink-undo"?u(10):w*.17),top+h/2,ink,hot);
    const inset=icon?u(15):0;
    scoreLabel(gr,title,x+dp(2)+inset,top,w-dp(4)-inset,h,primary?11:10,700,ink,true);
}
function scoreCheckRow(gr,id,r,box,checked,enabled){
    const {hot,press}=scoreHit(id,r,enabled),n=scoreValue(id,checked?1:0),u=scoreUnit,p=scorePalette();
    const amount=.085*n+.095*hot+.09*press;
    if(amount){
        gr.FillSolidRect(r.x,r.y,r.w,r.h-HAIR,withAlpha(p.accent,amount));
        const h=(r.h-HAIR)*Math.max(n,hot);
        if(h>0)gr.FillSolidRect(r.x,r.y+(r.h-h)/2,u(2),h,p.accent);
    }
    const inset=press*u(1.5),x=box.x+inset,y=box.y+inset,w=box.w-2*inset;
    const colour=enabled?deviceMix(p.muted,p.accent,Math.max(hot,n)):withAlpha(p.fg,.38);
    scoreFrame(gr,{x,y,w,h:w},colour);
    if(n>0){
        const d=w*(1-n)/2;
        gr.FillSolidRect(x+d,y+d,w*n,w*n,colour);
        const tick=(x1,y1,x2,y2,t)=>{
            if(t<=0)return;
            gr.DrawLine(x+x1*w,y+y1*w,x+(x1+(x2-x1)*t)*w,y+(y1+(y2-y1)*t)*w,Math.max(HAIR,u(1.5)),C["on-accent"]);
        };
        tick(.19,.51,.42,.74,Math.min(1,n*3));tick(.42,.74,.82,.28,Math.max(0,(n*3-1)/2));
    }
}
function scoreSection(gr,title,x,y,width){
    const u=scoreUnit;
    gr.FillSolidRect(x,y+u(9),u(5),u(5),C.fg);
    scoreLabel(gr,title,x+u(14),y,width-u(14),u(23),11,700);
}
function scoreOverlay(){return typeof acquireVisible==="function"&&acquireVisible();}
function scoreLanding(){return !scoreOverlay()&&ScoreView.readerOnly&&(!ScoreView.data||ScoreView.sources);}
function scoreShellLayout(){
    const u=scoreUnit,compact=W<u(650),m=compact?dp(16):Math.min(dp(48),Math.round(W*.04));
    const overlay=scoreOverlay(),short=overlay&&H<u(430),picker=overlay&&ScoreAcquire.picker;
    const header=picker&&H<u(400)?0:short?u(36):compact?u(80):u(65);
    const bottom=picker&&H<u(330)?0:short?u(31):u(45),w=W-2*m;
    return {m,w,header,bottom,compact,short};
}
function scoreNav(gr,x,y,w,h){
    const reading=!scoreOverlay(),edge=withAlpha(C.fg,.39);
    const short=w<scoreUnit(212),apiOpen=typeof ScoreAcquire!=="undefined"&&ScoreAcquire.apiOpen;
    const tabs=[["acq:close",ScoreView.sources&&ScoreView.data&&!short?"返回阅读":"阅读",reading],["library",short?"谱库":"下载与谱库",!reading],
        ["api-settings",short?"API":"API 设置",false],["more","更多",false]];
    const ends=short?[.24,.49,.75,1]:[.20,.54,.80,1];
    let at=x;
    for(const [i,[id,label,on]] of tabs.entries()){
        const end=x+Math.round(w*ends[i]);
        scoreButton(gr,id,label,{x:at,y,w:end-at,h},on,id!=="api-settings"||!apiOpen,"tab");
        if(i)gr.FillSolidRect(at,y,HAIR,h,edge);
        at=end;
    }
    scoreFrame(gr,{x,y,w,h},edge);
    const atTab=scoreValue("navigation",reading?0:1,180);
    const size=scoreUnit(4);
    gr.FillSolidRect(Math.round(x+w*(ends[0]+atTab*(ends[1]-ends[0]))-size),y,size,size,C.accent);
}
function scoreHeader(gr,l){
    const {m,w,header,compact}=l,u=scoreUnit,p=scorePalette(),active=scoreOverlay(),v=ScoreView;
    const a=typeof ScoreAcquire!=="undefined"?ScoreAcquire:null,conv=active&&a.conversion;
    if(l.short&&w<u(520)){
        scoreNav(gr,m,u(4),w,u(28));
        scoreLine(gr,m,header,w,true);
        return;
    }
    if(!compact&&!l.short){
        for(const x of [dp(16),W-dp(27)])for(const y of [dp(16),H-dp(27)]){
            const s=dp(11),mid=Math.floor(s/2),ink=withAlpha(C.mark||p.muted,.58);
            gr.FillSolidRect(x,y+mid,s,HAIR,ink);gr.FillSolidRect(x+mid,y,HAIR,s,ink);
        }
    }
    const y=l.short?u(4):compact?u(7):u(18),bh=u(28);
    scoreSection(gr,"总谱  ·  05",m,y+u(2),u(98));
    const pending=a?acquirePending().length:0,working=a&&a.busy;
    const status=conv?"识谱任务":active&&a.picker?"选择曲目":pending?pending+" 部待验证":working?"任务进行中":active?(a.history?"本地谱库":"本次任务"):v.sources?"获取总谱":v.browsing?"谱库预览":v.data?"PDF  /  "+l.pages.length+" 页":"未关联";
    const sw=Math.min(u(96),w-u(106)),sx=m+u(96);
    if(sw>u(60)){
        const alert=!conv&&!a?.picker&&(pending||working);
        gr.FillSolidRect(sx,y+u(4),sw,u(20),alert?p.accent:withAlpha(p.fg,.09));
        scoreLabel(gr,status,sx,y+u(4),sw,u(20),9,700,alert?C["on-accent"]:p.fg,true);
        if(alert&&!active){
            const {hot,press}=scoreHit("library-status",{x:sx,y,w:sw,h:bh});
            scoreRule(gr,sx,y+u(25),sw,Math.max(hot,press),p.accent);
        }
    }
    const stacked=compact&&!l.short,navW=stacked?w:u(304);
    scoreNav(gr,m+w-navW,stacked?header-u(36):y,navW,bh);
    scoreLine(gr,m,header,w,true);
}
function scoreFooter(gr,l,notice,tag=""){
    const u=scoreUnit,p=scorePalette(),mode=typeof SegmentPlayer!=="undefined"&&SegmentPlayer.mode!=="normal";
    const y=H-l.bottom,tw=mode?u(96):!l.compact&&!l.short&&tag?u(154):0;
    scoreLine(gr,l.m,y,l.w,true);
    scoreLabel(gr,notice,l.m,y+u(3),l.w-tw,l.short?u(25):u(32),10,500,p.muted);
    if(mode)scoreButton(gr,"stop-mode","结束片段",{x:l.m+l.w-tw,y:y+u(l.short?3:6),w:tw,h:u(25)});
    else if(tw)scoreLabel(gr,tag,l.m+l.w-tw,y+u(3),tw,u(32),10,600,p.muted,true);
}
function scoreTrackText(){
    const v=ScoreView,b=v.browsing;
    const f=typeof ClassicalMeta!=="undefined"?ClassicalMeta.fields||{}:{};
    const file=v.document&&String(v.document.source||"").split(/[\\/]/).pop();
    if(b)return {title:b.title,composer:b.composer,movement:"",file};
    const parts=typeof scoreTrackParts==="function"?scoreTrackParts(f):{};
    const title=parts.context||f.work||f.title||file||"";
    return {title,fullTitle:parts.title,composer:f.composer||f.artist||"",movement:parts.part||f.movement||"",file};
}
function scoreNearby(gr,x,y,w,h){
    const u=scoreUnit,p=scorePalette(),ctx=ScoreView.playlist;
    if(!ctx){scoreSection(gr,"当前曲目",x,y,w);return;}
    const {list,rows}=ctx;
    scoreSection(gr,"歌单 / "+list.name,x,y,w-u(84));
    scoreLabel(gr,list.count+" 首",x+w-u(84),y,u(84),u(23),10,600,p.muted,true);
    const room=h-u(30),n=Math.min(rows.length,Math.floor(room/u(22)));
    if(n<1)return;
    const height=Math.min(u(32),room/n);
    const start=Math.max(0,Math.min(rows.findIndex(r=>r.index===list.focus)-Math.floor(n/2),rows.length-n));
    rows.slice(start,start+n).forEach((row,j)=>{
        const ry=y+u(28)+j*height,current=row.index===list.focus;
        const {hot,press}=scoreHit("nearby:"+row.index,{x,y:ry,w,h:height},!!row.identity&&!ScoreAcquire.busy);
        const ink=current?p.emphasis:deviceMix(p.muted,p.emphasis,hot);
        if(current||hot||press){
            gr.FillSolidRect(x,ry,w,height,withAlpha(p.accent,(current?.095:0)+.085*hot+.09*press));
            gr.FillSolidRect(x,ry,u(2),height,withAlpha(p.accent,current?1:hot));
        }
        const tag=hot||ScoreKeys.focus==="nearby:"+row.index?"勾选此曲":current?(list.playing?"正在播放":"当前曲目"):row.duration>0?fmtTime(row.duration):"";
        scoreLabel(gr,String(row.index+1).padStart(2,"0"),x+u(10),ry,u(43),height,10,600,ink);
        const tx=x+u(55),tw=w-u(132),size=current?12:11,weight=current?700:500;
        if(row.context&&scoreTextWidth(gr,row.title,size,weight)>tw){
            const partW=Math.min(tw*.48,scoreTextWidth(gr,row.part,size,weight)+u(4));
            scoreLabel(gr,row.context,tx,ry,tw-partW-u(7),height,10,600,ink);
            scoreLabel(gr,row.part,tx+tw-partW,ry,partW,height,size,weight,current?p.fg:p.muted);
        }else scoreLabel(gr,row.title,tx,ry,tw,height,size,weight,current?p.fg:p.muted);
        scoreLabel(gr,tag,x+w-u(72),ry,u(72),height,10,600,ink,true);
    });
}
function scoreLandingDraw(gr,l){
    const u=scoreUnit,p=scorePalette(),v=ScoreView,meta=scoreTrackText(),a=typeof ScoreAcquire!=="undefined"?ScoreAcquire:null;
    const wide=l.w>=u(760),top=l.header+u(12),available=H-l.bottom-top-u(12);
    const x=l.m,w=l.w,left=wide?Math.round(w*.53):w,gap=wide?Math.round(w*.075):0;
    const tx=x+left+gap,side=w-left-gap;
    const h=wide?Math.min(u(384),available):Math.min(available,u(572));
    const y=Math.max(top,Math.round(top+(available-h)*.42));
    const first=wide?h:Math.round(h*.48),small=first<u(230);
    const y2=wide?y:y+first+u(6),bx=wide?tx:x,bw=wide?side:w;
    const bh=wide?h:h-first-u(6),rowH=Math.max(1,(bh-u(62))/2);
    const enabled=!(a&&a.busy);
    const title=meta.title||(v.hasRecording?"当前录音":"请先选择一条录音");
    const canGet=v.hasRecording!==false&&enabled;
    const current=v.data?["versions-current","其他版本"]:["acquire","获取当前总谱"];
    const list=v.playlist&&v.playlist.active,canBatch=enabled&&(!list||list.count>0);
    if(available<u(296)){
        const actions=[current,["import","导入 PDF"],["selected","从歌单选曲…"],["playlist","获取整张歌单"],["settings","存储位置"]];
        const cell=(w-u(8))/2,rh=Math.max(u(22),Math.min(u(39),(available-u(28))/3));
        scoreLabel(gr,title,x,top,w,u(24),13,700);
        actions.forEach(([id,text],i)=>scoreButton(gr,id,text,{x:x+(i%2)*(cell+u(8)),y:top+u(28)+Math.floor(i/2)*rh,w:cell,h:rh-u(3)},false,i<2?canGet:i<4?canBatch:enabled,i===0?"primary":"outline"));
        scoreFooter(gr,l,v.notice);return;
    }
    if(wide)gr.FillSolidRect(Math.round(x+left+gap/2),y,HAIR,h,withAlpha(p.fg,.2));
    const start=y+u(32),titleH=small?u(29):u(44);
    const buttonH=Math.max(u(28),Math.min(u(40),first*.16)),by=y+first-buttonH-(wide?u(34):u(12));
    const titleY=Math.max(start,by-titleH-(small?u(33):u(61)));
    const author=[meta.composer,meta.movement].filter(Boolean).join("   /   ");
    const showAuthor=titleY-start>u(19);
    scoreNearby(gr,x,y,left,titleY-y-(showAuthor?u(29):u(2)));
    if(showAuthor)scoreLabel(gr,author||"当前曲目",x,titleY-u(23),left,u(22),11,600,p.emphasis);
    const titleMax=l.compact?17:wide?24:20;
    const titleSize=Math.max(15,Math.min(titleMax,Math.floor(titleMax*left/Math.max(1,scoreTextWidth(gr,title,titleMax,600)))));
    scoreLabel(gr,title,x,titleY,left,titleH,titleSize,600);
    const hint=v.hasRecording===false?"选择本地曲目后可下载或导入 PDF":v.data?"此录音已有总谱，可另选版本或导入 PDF":"自动匹配完整总谱，下载后关联到这条录音";
    if(by-titleY-titleH>u(18))scoreLabel(gr,hint,x,titleY+titleH+u(2),left,u(20),10,500,p.muted);
    const mainW=Math.min(u(162),Math.round(left*.53)),importW=Math.min(u(135),left-mainW-u(8));
    scoreButton(gr,current[0],current[1],{x,y:by,w:mainW,h:buttonH},false,canGet,"primary");
    scoreButton(gr,"import","导入 PDF",{x:x+mainW+u(8),y:by,w:importW,h:buttonH},false,canGet);
    if(wide)scoreLabel(gr,"来源   /   IMSLP     ·     本地导入   /   PDF",x,by+buttonH+u(10),left,u(22),9,600,p.muted);
    scoreSection(gr,"批量获取"+(list?" / "+list.name:""),bx,y2,bw);
    const rows=[["selected","从歌单选曲","勾选一首或多首，确认后再获取总谱"],
        ["playlist","获取整张歌单","立即查找"+(list?" "+list.count+" 首曲目的总谱":"全部曲目的总谱")+"，跳过已有总谱"]];
    rows.forEach(([id,label,desc],i)=>{
        const ry=y2+u(31)+i*rowH,ok=canBatch;
        const {hot,press}=scoreHit(id,{x:bx,y:ry,w:bw,h:rowH},ok);
        scoreLine(gr,bx,ry,bw);
        if(hot||press){
            gr.FillSolidRect(bx,ry,bw,rowH,withAlpha(p.accent,.085*hot+.09*press));
            const length=(rowH-u(8))*Math.max(hot,press);
            gr.FillSolidRect(bx,ry+(rowH-length)/2,u(2),length,p.accent);
        }
        const showHelp=rowH>=u(52),rh=showHelp?u(24):rowH;
        const cy=ry+(showHelp?(rowH-u(45))/2:0);
        const ink=ok?deviceMix(p.fg,p.emphasis,hot):p.muted;
        scoreLabel(gr,"0"+(i+1),bx+u(5),cy,u(35),rh,11,600,ok?p.emphasis:p.muted);
        scoreLabel(gr,label,bx+u(40),cy,bw-u(84),rh,wide?15:13,600,ink);
        if(showHelp)scoreLabel(gr,desc,bx+u(40),cy+u(24),bw-u(74),u(20),10,500,deviceMix(p.muted,p.fg,.65*hot));
        const cx=bx+bw-u(18)+(REDUCE_MOTION?0:u(5)*hot-u(2)*press),mid=ry+rowH/2;
        if(hot)gr.DrawLine(cx-u(18)*hot,mid,cx,mid,HAIR,ink);
        for(const sign of [-1,1])gr.DrawLine(cx-u(5),mid+sign*u(5),cx,mid,HAIR,ink);
    });
    const sy=y2+bh-u(31);
    scoreLine(gr,bx,sy,bw);
    const {hot,press}=scoreHit("settings",{x:bx,y:sy,w:bw,h:u(31)},enabled);
    const ink=enabled?deviceMix(p.fg,p.emphasis,hot):p.muted;
    if(hot||press)gr.FillSolidRect(bx,sy,bw,u(31),withAlpha(p.accent,.09*hot+.1*press));
    scoreGlyph(gr,"settings",bx+u(11),sy+u(16),ink,hot);
    scoreLabel(gr,a&&a.settings?(a.settings.directory||"未选择目录"):"首次下载时选择保存目录",bx+u(24),sy+u(3),bw-u(100),u(26),10,500,deviceMix(p.muted,p.fg,hot));
    scoreLabel(gr,"存储位置",bx+bw-u(76),sy+u(3)+dp(1)*press,u(76),u(26),10,700,ink,true);
    scoreRule(gr,bx+bw-u(76),sy+u(29),u(76),hot,p.accent);
    const message=a&&a.busy?a.message:v.data?"点击「返回阅读」回到当前总谱":v.notice==="导入 PDF 总谱，开始阅读"?"如需 IMSLP 验证，完成窗口提示后会继续下载。进度可在「下载与谱库」查看。":v.notice;
    scoreFooter(gr,l,message,"SCORE   /   05");
}
// A single rail leaves the full panel below it for the score.
function scoreReaderBar(gr,l){
    const v=ScoreView,u=scoreUnit,meta=scoreTrackText(),p=scorePalette();
    const x=l.m,end=x+l.w,thin=l.narrow,tiny=l.tiny;
    const navW=thin?Math.min(l.w*.66,u(274)):u(278),h=u(25),y=u(4);
    scoreNav(gr,end-navW,y,navW,h);
    const cur=scoreCurrentPage(),first=l.spread?l.shown[0]:cur,last=l.spread?l.shown[l.shown.length-1]:cur;
    const index=first?l.pages.indexOf(first):0,after=last?l.pages.indexOf(last)+1:0;
    const range=(index+1)+(after>index+1?"–"+after:""),pages=range+" / "+l.pages.length;
    let at=x;
    function item(id,label,width,on=false,enabled=true,style="plain",top=y){
        scoreButton(gr,id,label,{x:at,y:top,w:width,h},on,enabled,style);
        at+=width+u(2);
    }
    const arrows=thin||l.w<u(945);
    const left=thin?l.w-navW-u(4):u(arrows?126:182);
    if(tiny&&left<u(106)){
        item("goto-page",pages,Math.max(1,left));
    }else{
        const side=u(arrows?28:44);
        item("previous-page",arrows?"‹":"上一页",side,false,index>0);
        item("goto-page",pages,Math.min(u(96),left-2*side-u(4)),false,true,"outline");
        item("next-page",arrows?"›":"下一页",side,false,after<l.pages.length);
    }
    const resume=!v.follow&&ScoreFollow.started&&!ScoreFollow.job;
    const tools=[["follow",v.browsing?"仅预览":scoreFollowLabel(),64,v.follow||!!ScoreFollow.job&&!ScoreFollow.background,!v.browsing],
        ["page","整页",43,l.spread],["width","适宽",43,v.fit==="width"],
        ["minus","−",27,false,!l.spread],["reset-zoom",Math.round(v.zoom*100)+"%",49],["plus","＋",27,false,v.zoom<4],
        ["pen","画笔",thin?43:52,v.pen],["ink-undo","撤销",thin?43:52,false,scoreInkIndex(l)>=0],
        ["sources",v.browsing?"返回当前":"获取总谱",68]];
    const toolW=tools.reduce((n,t)=>n+u(t[2])+u(2),0);
    const scale=thin?Math.min(1,l.w/toolW):1;
    const start=thin?x:end-navW-u(12)-toolW;
    const titleEnd=thin?end-navW-u(5):start;
    const hallW=u(73),showHall=!v.browsing&&(thin?l.w-toolW: titleEnd-at)>=hallW+u(10);
    const notice=v.inkError||v.feedback||(l.waiting?"正在载入第 "+range+" 页":"");
    const title=notice||(v.browsing?"预览  /  "+meta.title:meta.fullTitle||meta.title||meta.file||"");
    const room=titleEnd-at-u(8)-(showHall&&!thin?hallW:0);
    const inline=!notice||(room>u(60)&&scoreTextWidth(gr,notice,10,600)<=room);
    l.readerNotice=inline?"":notice;
    if(inline&&room>u(60))scoreLabel(gr,title,at+u(4),y,room,h,notice?10:11,600,v.inkError?p.emphasis:p.fg,true);
    if(showHall)scoreButton(gr,"hall","查看乐团",{x:thin?end-hallW:start-hallW,y:thin?y+u(30):y,w:hallW-u(4),h},false,true,"outline");
    at=start;
    for(const [id,label,width,on,ok] of tools){
        const bw=Math.floor((u(width)+u(2))*scale)-u(2);
        const text=bw<u(47)&&id==="sources"?(v.browsing?"返回":"获取"):bw<u(48)&&id==="follow"&&label.length>3?(resume?"继续":v.follow?"跟随中":"跟随"):label;
        item(id,text,bw,on,ok,id==="follow"&&resume?"outline":"plain",thin?y+u(30):y);
    }
    scoreLine(gr,x,l.toolbar.h-HAIR,l.w);
    if(after)gr.FillSolidRect(x,l.toolbar.h-HAIR,Math.max(HAIR,l.w*scoreValue("read-progress",after/l.pages.length,185)),HAIR,p.accent);
}
// In compact windows share the top edge of the paper temporarily. Never resize the score.
function scoreReaderNotice(gr,l){
    if(!l.readerNotice)return;
    const u=scoreUnit,p=scorePalette(),text=l.readerNotice;
    const w=Math.min(l.w,scoreTextWidth(gr,text,10,600)+u(28)),h=u(24);
    const x=l.m+Math.round((l.w-w)/2),y=l.toolbar.h;
    gr.FillSolidRect(x,y,w,h,C.bg);
    gr.FillSolidRect(x,y,u(2),h,p.accent);
    scoreLabel(gr,text,x+u(9),y,w-u(18),h,10,600,ScoreView.inkError?p.emphasis:p.fg,true);
}
function scoreStrip(gr,l){
    const v=ScoreView,p=scorePalette(),u=scoreUnit,now=scoreCurrentPage();
    const rowH=u(120),count=Math.max(1,Math.floor(l.viewport.h/rowH));
    const focus=Math.max(0,l.pages.indexOf(now)),start=Math.max(0,Math.min(focus-1,l.pages.length-count));
    for(let j=0;j<count;j++){
        const page=l.pages[start+j];if(!page)break;
        const x=l.m,y=l.viewport.y+j*rowH,w=l.left-u(14),h=rowH-u(7),active=page===now;
        if(active){
            gr.FillSolidRect(x,y,w,h,withAlpha(p.accent,.09));gr.FillSolidRect(x,y,u(2),h,p.accent);
        }
        const img=ScoreHost.thumbImages.get(v.data.document_id+":thumb:"+page.number);
        const ratio=img?img.Width/img.Height:page.w/page.h;
        const ph=Math.min(h-u(30),(w-u(18))/ratio),pw=ph*ratio,px=x+(w-pw)/2,py=y+(h-u(20)-ph)/2;
        if(img)gr.DrawImage(img,px,py,pw,ph,0,0,img.Width,img.Height);
        else scoreFrame(gr,{x:px,y:py,w:pw,h:ph},p.edge);
        scoreLabel(gr,String(page.number).padStart(2,"0"),x,y+h-u(23),w,u(20),10,600,active?p.accent:p.muted,true);
        hits.add("score-thumb",x,y,w,h,page.number);
    }
}
