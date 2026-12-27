"use strict";
// LAYOUT is a seating illustration. Ambient light always describes the complete mixed signal.
// Flat section geometry is cached; score activity and full-mix light stay independent.
const Hall = { layout: null, template: "symphony", geometry: null, selected: "", light: 0, warning: "" };
// Compatibility accessor: Listening owns the only selection state.
if(typeof Listening!=="undefined")Object.defineProperty(Hall,"selected",{get:()=>Listening.focus,set:v=>{Listening.focus=v;}});
let HallLightingPanelOpen = false;
const HALL_LIGHTING_LABELS = { reference: "原版高光", phosphor: "荧光余辉", tube: "辉光灯管", neon: "霓虹描边", holographic: "全息流光", dust: "金尘微光", matte: "哑光" };
const HALL_TEXT = { "VIRTUAL CONCERT HALL": "虚拟音乐厅", "LAYOUT · ILLUSTRATIVE": "座次示意 · 非声源定位",
    "Conductor": "指挥", "Selected": "手动选择", "Hover a section": "悬停查看声部", "SYMPHONY": "交响乐", "CHAMBER": "室内乐", "SOLO": "独奏",
    "Strings": "弦乐", "Woodwinds": "木管", "Brass": "铜管", "Percussion": "打击乐", "Keyboard": "键盘",
    "Layout unavailable · built-in fallback": "布局不可用 · 已使用内置座次" };
function hallText(en, zh) { return UI_LANG.startsWith("zh") ? (zh || HALL_TEXT[en] || en) : en; }
function hallDefault() {
    const specs = [
        ["timpani","Timpani","定音鼓","percussion",.35,.12,3], ["percussion","Percussion","打击乐","percussion",.65,.12,3],
        ["horn","Horns","圆号","brass",.18,.30,4], ["trumpet","Trumpets","小号","brass",.40,.30,3],
        ["trombone","Trombones","长号","brass",.62,.30,3], ["tuba","Tuba","大号","brass",.83,.30,1],
        ["flute","Flutes","长笛","woodwinds",.20,.49,2], ["oboe","Oboes","双簧管","woodwinds",.40,.49,2],
        ["clarinet","Clarinets","单簧管","woodwinds",.60,.49,2], ["bassoon","Bassoons","大管","woodwinds",.80,.49,2],
        ["violin_1","Violin I","第一小提琴","strings",.12,.74,12], ["violin_2","Violin II","第二小提琴","strings",.31,.74,10],
        ["viola","Violas","中提琴","strings",.51,.74,8], ["cello","Cellos","大提琴","strings",.71,.74,8],
        ["bass","Double basses","低音提琴","strings",.90,.72,6]
    ];
    return { schema_version: 1, sections: specs.map(s => ({id:s[0],name:s[1],name_zh:s[2],family:s[3],x:s[4],y:s[5],seats:s[6],size:1,angle:0})) };
}
function hallGeometry(x,y,w,h) {
    if(!Hall.layout) Hall.layout=hallDefault();
    return Hall.geometry=chartBuildGeometry(x,y,w,h,Hall.layout);
}
function hallDrawScene(gr,x,y,w,h,activity) {
    if(Hall.frame25d) {
        for(const item of Hall.geometry.sections)hits.add("hall-section",...item.bbox,item.s.id);
        return;
    }
    if(w<dp(80)||h<dp(65))return;
    const g=hallGeometry(x,y,w,h);
    chartDrawBaseCached(gr,g);
    chartDrawAmbient(gr,g,Hall.light,typeof REDUCE_MOTION!=="undefined" && REDUCE_MOTION);
    for(const item of g.sections)hits.add("hall-section",...item.bbox,item.s.id);
}
// Existing rectangular controls retain their hit behaviour; only chart sections
// need a polar containment check so ring gaps never activate neighbouring blocks.
function hallHitAt(x,y) {
    const a=hits.at(x,y);
    if(a && a.id==="hall-section" && Hall.geometry && Hall.geometry.hall25d) {
        const item=orchestraHitAt(Hall.geometry,x,y);
        return item?Object.assign({},a,{data:item.s.id}):null;
    }
    if(a && a.id==="hall-section" && Hall.geometry && Hall.geometry.chart) {
        const item=chartHitAt(Hall.geometry,x,y);
        return item?Object.assign({},a,{data:item.s.id}):null;
    }
    return typeof listeningHandleHit==="function"?listeningHandleHit(a,x):a;
}

// The playback clock drives both the seats and the listening panel.
function hallActivityAt(playbackSeconds) {
    if(typeof classicalTimelineAt!=="function") return { source:"layout", sections:[], time:playbackSeconds };
    return classicalTimelineAt(playbackSeconds,fb.GetNowPlaying(),fb.IsPlaying,Hall.effectiveTemplate || Hall.template);
}

const HALL_TEMPLATES = ["symphony","chamber","solo"];
function hallValidate(data) {
    if (!data || data.schema_version!==1 || !Array.isArray(data.sections) || !data.sections.length || data.sections.length>32) throw Error("Invalid layout schema");
    const ids=new Set(), families=["strings","woodwinds","brass","percussion","keyboard"];
    for (const s of data.sections) {
        if (!s || typeof s.id!=="string" || !/^[a-z][a-z0-9_]{0,63}$/.test(s.id) || ids.has(s.id)) throw Error("Invalid section ID");
        ids.add(s.id);
        if (typeof s.name!=="string" || !s.name.trim() || s.name.length>60 || (s.name_zh!==undefined && (typeof s.name_zh!=="string" || s.name_zh.length>60))) throw Error("Invalid section name");
        if (!families.includes(s.family) || !Number.isFinite(s.x) || !Number.isFinite(s.y) || s.x<.06 || s.x>.94 || s.y<.05 || s.y>.85) throw Error("Invalid section position");
        if (!Number.isInteger(s.seats) || s.seats<1 || s.seats>16 || !Number.isFinite(s.size) || s.size<.5 || s.size>1.5 || !Number.isFinite(s.angle) || Math.abs(s.angle)>60) throw Error("Invalid seat geometry");
    }
    return data;
}
function hallLoad(id) {
    if(typeof listeningReset==="function")listeningReset();
    Hall.template=HALL_TEMPLATES.includes(id)?id:"symphony";
    Hall.effectiveTemplate=Hall.template;
    Hall.warning="";
    try {
        const raw=utils.ReadTextFile(THEME_ROOT+"assets\\classical\\layouts\\"+Hall.template+".json",65001);
        if (raw.length>65536) throw Error("Layout too large");
        Hall.layout=hallValidate(JSON.parse(raw));
    } catch(e) {
        Hall.layout=hallDefault(); Hall.warning="Layout unavailable · built-in fallback";
        Hall.effectiveTemplate="symphony";
        console.log("Classical HALL: "+Hall.template+": "+e);
    }
    Hall.geometry=null; Hall.selected="";
}
function hallChoose(id) {
    const demo=typeof ClassicalTimeline!=="undefined" && ClassicalTimeline.data && ClassicalTimeline.data.mode==="test";
    hallLoad(id); setSetting("classicalEnsemble",Hall.template);
    if(demo) classicalStartDemo();
    else if(typeof scoreFollowHall==="function")scoreFollowHall();
}

// Seconds, frame-rate independent attack/release. RMS is full-mix loudness, not an instrument detector.
const HALL_SMOOTH = { attack:.32, release:.85 };
function hallReset() { Hall.light=0; }
function hallUpdate(dt, playing, paused, reduce, audio) {
    if (reduce || !playing) { hallReset(); return; }
    if (paused) return; // Freeze at the current level; resume from the same light.
    dt=Number.isFinite(dt)?Math.max(0,Math.min(dt,.1)):0;
    const target=audio && audio.live && Number.isFinite(audio.rmsDb) ? Math.max(0,Math.min(1,(audio.rmsDb+60)/54)) : 0;
    const tau=target>Hall.light?HALL_SMOOTH.attack:HALL_SMOOTH.release;
    Hall.light+=(target-Hall.light)*(1-Math.exp(-dt/tau));
}

function hallSignalFrame(width,height) {
    const m=Math.max(dp(12),Math.min(dp(48),width*.036)),traceH=Math.max(dp(22),Math.min(dp(44),height*.065));
    const vertical=Math.min(1,height/dp(420)),header=height>=dp(320)?1:vertical;
    const traceY=Math.max(0,height-Math.min(dp(32),height*.055)-traceH),statusY=traceY-Math.max(dp(24),dp(43)*vertical);
    return {m,traceW:Math.max(1,Math.min(width-2*m,dp(1100))),traceH,traceY,statusY,
        titleY:dp(42)*header,controlsY:Math.max(dp(42)*header+dp(18),dp(66)*header),controlH:dp(22),
        plotBottom:statusY-dp(12)*vertical,showMeta:height>=dp(260),vertical};
}

function hallLightingLabel(id) { return HALL_LIGHTING_LABELS[id] || HALL_LIGHTING_LABELS.reference; }
function hallLightingBox(gr,x,y,w,h,colour) {
    if(typeof box==="function")return box(gr,x,y,w,h,colour);
    gr.FillSolidRect(x,y,w,HAIR,colour);gr.FillSolidRect(x,y+h-HAIR,w,HAIR,colour);
    gr.FillSolidRect(x,y,HAIR,h,colour);gr.FillSolidRect(x+w-HAIR,y,HAIR,h,colour);
}
function hallLightingMark(gr,x,cy,on,colour) {
    if(typeof toggleMark==="function")return toggleMark(gr,x,cy,on,colour);
    const s=dp(5),yy=Math.round(cy-s/2);if(on)gr.FillSolidRect(x,yy,s,s,C.accent);else hallLightingBox(gr,x,yy,s,s,colour);return s;
}
function hallLightingControl(gr,xRight,y,left=0) {
    if(typeof orchestraLightingPresetIds!=="function")return;
    const ids=orchestraLightingPresetIds(),current=OrchestraLighting.config&&OrchestraLighting.config.preset||ids[0]||"reference";
    const hh=dp(20),labelStyle=st(SG_ST.tiny,C["text-muted"]),buttonText=hallLightingLabel(current),buttonStyle=st(SG_ST.tog,C["fg-soft"]);
    const bw=dp(30)+labelWidth(buttonText,buttonStyle),bx=xRight-bw,tx=bx-dp(10);
    if(tx-labelWidth("光效设置",labelStyle)>left)
        label(gr,"光效设置",labelStyle,tx,y+Math.round((hh-labelHeight(labelStyle))/2),2);
    const hov=hover&&hover.id==="hall-lighting-toggle";
    gr.FillSolidRect(bx,y,bw,hh,hov?C.panel:C.bg);hallLightingBox(gr,bx,y,bw,hh,hov?C.accent:C["line-faint"]);
    hallLightingMark(gr,bx+dp(8),y+hh/2,current!=="reference",hov?C.fg:C["fg-soft"]);
    label(gr,buttonText,st(SG_ST.tog,hov?C.fg:C["fg-soft"],hov?C.panel:C.bg),bx+dp(18),y+Math.round((hh-labelHeight(buttonStyle))/2));
    hits.add("hall-lighting-toggle",bx,y,bw,hh);
    if(!HallLightingPanelOpen)return;
    const gap=dp(8),cellH=dp(25),cols=2,cellW=Math.floor((Math.min(dp(320),xRight-dp(12))-gap*3)/2);
    const rows=Math.ceil(ids.length/cols),pw=cellW*cols+gap*(cols+1),ph=dp(44)+rows*(cellH+gap)+dp(112),px=xRight-pw,py=y+hh+dp(6);
    // Opaque themed plate and a blocking hit keep the stage from responding through the controls.
    gr.FillSolidRect(px,py,pw,ph,C.bg);hallLightingBox(gr,px,py,pw,ph,C["line-faint"]);
    hits.add("hall-lighting-panel",px,py,pw,ph);
    label(gr,"光效预设",st(SG_ST.tiny,C["text-muted"]),px+gap,py+dp(9));
    const button=(text,id,data,x,y,w,on)=>{
        const hot=hover&&hover.id===id&&hover.data===data,bg=on?C.fg:C.bg,fg=on?C.bg:hot?C.accent:C["fg-soft"];
        gr.FillSolidRect(x,y,w,cellH,bg);hallLightingBox(gr,x,y,w,cellH,hot||on?C.accent:C["line-faint"]);
        const style=st(SG_ST.tiny,fg,bg);label(gr,text,style,x+w/2,y+Math.round((cellH-labelHeight(style))/2),1);
        hits.add(id,x,y,w,cellH,data);
    };
    ids.forEach((id,i)=>{const col=i%cols,row=Math.floor(i/cols),cx=px+gap+col*cellW+col*gap,cy=py+dp(25)+row*(cellH+gap),on=id===current;
        button(hallLightingLabel(id),"hall-lighting-preset",id,cx,cy,cellW,on);
    });
    const tuning=orchestraLightingTuning(current),start=py+dp(29)+rows*(cellH+gap);
    ["strength","breath","speed"].forEach((key,i)=>{
        const yy=start+i*dp(30),names={strength:"光效强度",breath:"呼吸幅度",speed:"呼吸速度"};
        label(gr,names[key],labelStyle,px+gap,yy+dp(6));
        button("−","hall-lighting-adjust",key+":-",xRight-dp(106),yy,dp(25),false);
        label(gr,Math.round(tuning[key]*100)+"%",st(SG_ST.tiny,C.fg),xRight-dp(58),yy+dp(6),1);
        button("+","hall-lighting-adjust",key+":+",xRight-gap-dp(25),yy,dp(25),false);
    });
    button("恢复当前预设","hall-lighting-reset","reset",px+gap,start+dp(92),pw-gap*2,false);
}

function hallActivityTitle(activity) {
    if(activity.source==="score_sync")return hallText("SCORE · REVIEWED","总谱同步 · 已核对");
    if(activity.source==="score_unreviewed")return hallText("SCORE · ESTIMATED","总谱跟随 · 估算");
    if(typeof ScoreFollow!=="undefined"&&fb.IsPlaying&&Hall.effectiveTemplate==="symphony"&&activity.source==="layout"){
        if(ScoreFollow.job)return hallText("READING SCORE","正在读取总谱声部");
        if(ScoreFollow.hallStatus==="choose")return hallText("MOVEMENT NEEDED","乐章待确认");
        if(ScoreFollow.hallStatus==="page")return hallText("PAGE FOLLOW ONLY","仅支持跟随翻页");
        if(ScoreFollow.hallStatus==="ranges")return hallText("CHECK MOVEMENTS","待确认乐章");
        if(ScoreFollow.hallStatus==="pending")return hallText("RECOGNIZE SCORE FIRST","总谱尚未识谱");
        if(ScoreFollow.hallStatus==="unavailable")return hallText("NO SECTION DATA","暂无可用声部数据");
    }
    return hallText("SECTION ACTIVITY","声部活动");
}
// Keep the hit rectangle stable across hover and selection, including the square marker.
function hallCommand(gr,id,key,name,x,y,w,h,on=false){
    const state=typeof ListeningAppearance!=="undefined"&&ListeningAppearance.controls.get(id+":"+key);
    const over=hover&&hover.id===id&&hover.data===key;
    const hot=state?state.hover.value:over?1:0,press=state?state.press.value:0;
    const link=id==="hall-score",cy=y+h/2,ink=on||over?C.fg:C["fg-soft"];
    const style=st({size:8,weight:on?600:500,track:.1},ink,C.bg);
    gr.FillSolidRect(x,y,w,h,C.bg);
    if(hot||press)gr.FillSolidRect(x,y,w,h,withAlpha(C.accent,.12*hot+.12*press));
    hallLightingBox(gr,x,y,w,h,on||over?C.accent:C["line-faint"]);
    if(link){
        const cx=x+w-dp(10);
        for(const sign of [-1,1])gr.DrawLine(cx-dp(2),cy+sign*dp(3),cx+dp(1),cy,HAIR,over?C.accent:ink);
    }else hallLightingMark(gr,x+dp(8),cy,on,on?C.accent:ink);
    label(gr,name,style,x+dp(link?8:20),y+Math.round((h-labelHeight(style))/2));
    hits.add(id,x,y,w,h,key);
}
function hallScoreBar(gr,frame,activity){
    const {m,titleY}=frame,head=hallText("ORCHESTRA SEATING","乐团座次");
    const titleStyle=st(SG_ST.head,C.fg),statusStyle=st(SG_ST.tiny,C["text-muted"]);
    label(gr,head,titleStyle,m,titleY+Math.round((dp(20)-labelHeight(titleStyle))/2));
    const left=m+labelWidth(head,titleStyle)+dp(14);
    let right=W-m;
    if(H<dp(320))return;
    if(typeof ScoreView!=="undefined"&&Hall.effectiveTemplate==="symphony"){
        const bound=ScoreView.data&&!ScoreView.browsing;
        const status=bound&&!ScoreFollow.job&&activity.source==="layout"?ScoreFollow.hallStatus:"";
        const [key,name]=status==="choose"?["choose",hallText("SELECT MOVEMENT","选择乐章")]:
            status==="ranges"?["tasks",hallText("CHECK RANGE","确认乐章")]:
            status==="pending"?["tasks",hallText("RECOGNIZE","识谱任务")]:
            bound?["read",hallText("OPEN SCORE","查看总谱")]:["read",hallText("SCORE","前往总谱")];
        const w=dp(26)+labelWidth(name,{size:8,weight:500,track:.1});
        if(right-w>=left){
            hallCommand(gr,"hall-score",key,name,right-w,titleY,w,dp(20));
            right-=w+dp(10);
        }
    }
    const status=hallActivityTitle(activity);
    if(right-left>=labelWidth(status,statusStyle))
        label(gr,status,statusStyle,right,titleY+Math.round((dp(20)-labelHeight(statusStyle))/2),2);
}
function drawHallSignal(gr) {
    const frame=hallSignalFrame(W,H),{m,traceW,traceH,traceY}=frame;
    Hall.frame25d=false;
    if(typeof orchestraGeometry==="function" && (Hall.effectiveTemplate||Hall.template)==="symphony") {
        try {
            const g=orchestraGeometry(0,0,W,H,Hall.layout);
            if(g && g.sections.every(s=>s.presentation)) {
                OrchestraChart.base=null;OrchestraChart.cacheBytes=0;
                Hall.geometry=g;orchestraDrawBase(gr,g);Hall.frame25d=true;
            }
        }catch(e){orchestraSceneFail(e);}
    }
    const hasLive=typeof LABEL_LIVE!=="undefined",previousLive=hasLive?LABEL_LIVE:false;
    try {
    if(hasLive&&Hall.frame25d)LABEL_LIVE=true; // Text over architecture must not carry opaque cached backgrounds.
    drawModelToggle(gr,W-m,dp(18));
    const activity=hallActivityAt(fb.PlaybackTime);
    hallScoreBar(gr,frame,activity);
    let tx=m,controlsY=frame.controlsY;
    const lighting=W>=dp(380)&&H>=dp(360)&&typeof orchestraLightingPresetIds==="function";
    const reserve=lighting?dp(38)+labelWidth(hallLightingLabel(OrchestraLighting.config?.preset),SG_ST.tog):0;
    const place=width=>{
        if(tx>m&&tx+width>W-m-(controlsY===frame.controlsY?reserve:0)){
            tx=m;controlsY+=frame.controlH+dp(7);
        }
        const at=[tx,controlsY];tx+=width+dp(8);return at;
    };
    let firstEnd=m;
    for (const id of HALL_TEMPLATES) {
        const name=hallText(id.toUpperCase()), on=Hall.template===id;
        const width=dp(28)+labelWidth(name,{size:8,weight:600,track:.1}),at=place(width);
        hallCommand(gr,"hall-template",id,name,...at,width,frame.controlH,on);
        if(controlsY===frame.controlsY)firstEnd=tx;
    }
    const metaY=controlsY+frame.controlH+dp(8);
    if(frame.showMeta && typeof classicalDrawMeta==="function")classicalDrawMeta(gr,m,metaY,W-2*m);
    const sy=metaY+(frame.showMeta?dp(42):0),sh=Math.max(0,frame.plotBottom-sy);
    try {
        hallDrawScene(gr,m,sy,W-2*m,sh,activity);
        if(sh>=dp(65) && typeof hallDrawActivity==="function") hallDrawActivity(gr,Hall.geometry,activity);
    }
    catch(e) {
        if (!Hall.renderError) console.log("Classical HALL render: "+e);
        Hall.renderError=true;
        label(gr,hallText("Layout unavailable · built-in fallback"),st(SG_ST.tiny,C.accent),m,sy);
    }
    drawTrace(gr,(W-traceW)/2,traceY,traceW,traceH);
    if(typeof listeningDraw==="function")listeningDraw(gr,frame);
    if(lighting)hallLightingControl(gr,W-m,frame.controlsY+dp(1),firstEnd);
    } finally {if(hasLive)LABEL_LIVE=previousLive;}
}
