"use strict";
// Appearance only. Never queries audio bands or classifies instrument activity.
const OrchestraLighting={config:null,catalog:null,adjustments:{}};
const ORCHESTRA_LIGHTING_IDS=["reference","phosphor","tube","neon","holographic","dust"];
function orchestraLightingDefault() {
    return {accent:"theme",activeColour:"theme",enabled:true,defaultBrightness:1,activeBrightness:.22,highlightOpacity:.14,
        edgeGlow:.65,reflection:.065,attack:.18,sustainPeriod:3.6,sustainAmount:.065,release:.42,scan:.32,globalAudio:.022,
        particles:{enabled:false,preset:"architectural",arcCount:24,arcOpacity:.22,activeCount:4,activeOpacity:.28,middleCount:10,middleOpacity:.075,cueCount:12,cueOpacity:.26}};
}
function orchestraLightingValidate(c) {
    if(!c||c.schema_version!==1||!c.presets||!Object.prototype.hasOwnProperty.call(c.presets,c.preset))throw Error("Invalid lighting preset");
    const p=c.presets[c.preset],ranges={defaultBrightness:[.1,1],activeBrightness:[0,1],highlightOpacity:[0,.5],edgeGlow:[0,1],reflection:[0,.25],attack:[.02,2],sustainPeriod:[.5,20],sustainAmount:[0,.25],release:[.02,3],scan:[.02,2],globalAudio:[0,.10]};
    for(const k of Object.keys(ranges))if(!Number.isFinite(p[k])||p[k]<ranges[k][0]||p[k]>ranges[k][1])throw Error("Invalid lighting value: "+k);
    for(const k of ["accent","activeColour"])if(p[k]!=="theme"&&!/^#[0-9a-fA-F]{6}$/.test(p[k]))throw Error("Invalid lighting colour");
    if(typeof p.enabled!=="boolean")throw Error("Invalid dynamic lighting flag");
    if(p.effectStyle&&!['specular','phosphor','tube','neon','holographic','dust'].includes(p.effectStyle))throw Error("Invalid lighting style");
    for(const k of ['specularColour','secondaryColour'])if(p[k]!==undefined&&p[k]!=="theme"&&!/^#[0-9a-fA-F]{6}$/.test(p[k]))throw Error("Invalid effect colour");
    return Object.assign({},p);
}
function orchestraLightingInit() {
    try {
        const raw=utils.ReadTextFile(THEME_ROOT+"assets\\orchestra-25d\\lighting.json",65001);
        if(raw.length>16384)throw Error("Lighting config too large");
        const file=JSON.parse(raw),wanted=typeof getSetting==="function"?getSetting("classicalLightingPreset",file.preset||"reference"):file.preset||"reference";
        const catalog={};
        for(const id of ORCHESTRA_LIGHTING_IDS)if(file.presets[id])catalog[id]=orchestraLightingValidate(Object.assign({},file,{preset:id}));
        if(!catalog.reference)throw Error("Missing reference lighting");
        OrchestraLighting.catalog=catalog;
        let saved=typeof getSetting==="function"?getSetting("classicalLightingAdjustments","{}"):{};
        if(typeof saved==="string"){try{saved=JSON.parse(saved);}catch(_){saved={};}}
        OrchestraLighting.adjustments=saved&&typeof saved==="object"&&!Array.isArray(saved)?saved:{};
        orchestraLightingApplyPreset(ORCHESTRA_LIGHTING_IDS.includes(wanted)&&catalog[wanted]?wanted:"reference",false);
    }catch(e){OrchestraLighting.catalog={reference:orchestraLightingDefault()};OrchestraLighting.adjustments={};orchestraLightingApplyPreset("reference",false);console.log("Classical 2.5D: built-in lighting: "+e);}
}
function orchestraLightingPresetIds() {
    const ids=ORCHESTRA_LIGHTING_IDS.filter(id=>OrchestraLighting.catalog&&OrchestraLighting.catalog[id]);
    return ids&&ids.length?ids:["reference"];
}
function orchestraLightingTuning(id) {
    const a=OrchestraLighting.adjustments[id]||{},out={};
    for(const k of ["strength","breath","speed"])out[k]=Number.isFinite(a[k])?Math.max(k==="speed"?.5:0,Math.min(k==="strength"?1.5:2,a[k])):1;
    return out;
}
function orchestraLightingApplyPreset(id,persist=true) {
    const catalog=OrchestraLighting.catalog;if(!catalog||!ORCHESTRA_LIGHTING_IDS.includes(id)||!Object.prototype.hasOwnProperty.call(catalog,id))return false;
    const a=orchestraLightingTuning(id),p=Object.assign({},catalog[id],{preset:id,strength:a.strength});
    p.sustainAmount=Math.min(.25,p.sustainAmount*a.breath);p.sustainPeriod/=a.speed;
    OrchestraLighting.config=p;
    if(persist&&typeof setSetting==="function")setSetting("classicalLightingPreset",id,true);
    return true;
}
function orchestraLightingAdjust(key,delta) {
    const id=OrchestraLighting.config&&OrchestraLighting.config.preset||"reference";
    if(key==="reset")OrchestraLighting.adjustments[id]={strength:1,breath:1,speed:1};
    else {
        if(!["strength","breath","speed"].includes(key)||!Number.isFinite(delta))return false;
        const a=orchestraLightingTuning(id);a[key]=Math.round((a[key]+delta)*100)/100;
        OrchestraLighting.adjustments[id]=a;OrchestraLighting.adjustments[id]=orchestraLightingTuning(id);
    }
    if(typeof setSetting==="function")setSetting("classicalLightingAdjustments",OrchestraLighting.adjustments,true);
    return orchestraLightingApplyPreset(id,false);
}
function orchestraColour(value) {return value==="theme"?C.accent:(0xff000000|parseInt(value.slice(1),16))>>>0;}
function orchestraEffectColour(value,fallback) {return value?orchestraColour(value):orchestraColour(fallback||"theme");}
function orchestraParticleSettings(p) {
    const d=orchestraLightingDefault().particles||{};
    const q=Object.assign({},d,p&&p.particles||{});
    q.enabled=q.enabled!==false&&q.preset!=="off";
    q.arcCount=Math.max(0,Math.min(48,Math.round(q.arcCount)));q.activeCount=Math.max(0,Math.min(8,Math.round(q.activeCount)));
    q.middleCount=Math.max(0,Math.min(20,Math.round(q.middleCount)));q.cueCount=Math.max(0,Math.min(24,Math.round(q.cueCount)));
    q.arcOpacity=Math.max(0,Math.min(.35,Number(q.arcOpacity)||0));q.activeOpacity=Math.max(0,Math.min(.5,Number(q.activeOpacity)||0));
    q.middleOpacity=Math.max(0,Math.min(.16,Number(q.middleOpacity)||0));q.cueOpacity=Math.max(0,Math.min(.5,Number(q.cueOpacity)||0));
    return q;
}
function orchestraParticleSeed(text) {return String(text).split('').reduce((a,ch)=>(a*33+ch.charCodeAt(0))>>>0,17);}
function orchestraParticleArc(cx,cy,rx,ry,start,end,count,down=false) {
    const out=[];for(let i=0;i<count;i++){const t=start+(end-start)*(count<2?0:i/(count-1));out.push(cx+Math.cos(t)*rx,cy+(down?1:-1)*Math.sin(t)*ry);}return out;
}
function orchestraParticleOccupied(g,x,y) {for(const item of g.sections)if(orchestraContains(item.polygon,x,y))return true;return false;}
function orchestraDrawParticles(gr,g,states,options) {
    const p=OrchestraLighting.config||orchestraLightingDefault(),q=orchestraParticleSettings(p);
    if(!q.enabled||options.reduce||!g||!g.sections||!g.sections.length)return;
    const t=Number.isFinite(options.time)?options.time:0,playing=options.playing!==false,level=Math.max(0,Math.min(1,Number(Hall.light)||0));
    const pulse=.72+.28*(.5+.5*Math.sin(t*2*Math.PI/3.1)),accent=orchestraEffectColour(p.accent,"#e8a44d"),spec=orchestraEffectColour(p.specularColour,"#fff1d2");
    const cx=g.x+g.w/2;
    // A: the upper rear acoustic arc shown in the reference, kept behind the
    // upper tiers and outside the text column.
    const upper=orchestraParticleArc(cx,g.y+g.h*.335,g.w*.45,g.h*.185,.10,Math.PI-.10,q.arcCount);
    for(let i=0;i<q.arcCount;i++) {
        const x=upper[i*2],y=upper[i*2+1],phase=(i*1.73+ t*.18)%1,r=Math.max(HAIR,dp((i%4===0?2.0:1.2)*(g.scale||1)));
        const a=q.arcOpacity*(.62+.30*Math.sin(phase*2*Math.PI)**2)*(playing?.72+.28*level:1);
        gr.FillEllipse(x-r,y-r,2*r,2*r,withAlpha(accent,a));
    }
    // E: the lower front U-shaped arc between audience and conductor. Its
    // apex drops toward the viewer, matching the existing architectural seam.
    const cue=orchestraParticleArc(cx,g.y+g.h*.58,g.w*.45,g.h*.13,.08,Math.PI-.08,Math.max(3,q.cueCount),true);
    const cueAmp=playing?(level>.08?.62+.38*pulse:.28):.18;
    chartPath(gr,cue,withAlpha(accent,q.cueOpacity*cueAmp),Math.max(HAIR,dp(.65)),true);
    for(let i=0;i<q.cueCount;i++){const x=cue[i*2],y=cue[i*2+1],r=Math.max(HAIR,dp(i%3===0?2.3:1.45));gr.FillEllipse(x-r,y-r,2*r,2*r,withAlpha(spec,q.cueOpacity*cueAmp*(i%3===0?.9:.58)));}
    // Middle particles are intentionally filtered against panel polygons so labels and icons stay clear.
    let seed=orchestraParticleSeed("middle"),made=0,attempt=0;
    while(made<q.middleCount&&attempt<q.middleCount*12){seed=(seed*1664525+1013904223)>>>0;const x=g.x+g.w*(.22+((seed>>>8)%6000)/10000*.56);seed=(seed*1664525+1013904223)>>>0;const y=g.y+g.h*(.54+((seed>>>8)%2500)/10000*.26);attempt++;
        if(orchestraParticleOccupied(g,x,y))continue;const r=Math.max(HAIR,dp(.85+(made%3)*.3));gr.FillEllipse(x-r,y-r,2*r,2*r,withAlpha(spec,q.middleOpacity*(.52+.28*Math.sin(t*1.7+made)**2)));made++;}
    // B: active sections get a few edge sparks in addition to their existing rim light.
    for(let k=0;k<g.sections.length;k++){const state=states[k];if(!state||!state.active||state.amount<=.001)continue;const item=g.sections[k],rim=item.glowPaths&&item.glowPaths[2];if(!rim)continue;const n=rim.length/2,s=orchestraParticleSeed(item.s.id);
        for(let i=0;i<q.activeCount;i++){const j=(s+i*17)%Math.max(1,n-1),x=rim[j*2],y=rim[j*2+1],r=Math.max(HAIR,dp(i%3===0?1.35:.8)),a=q.activeOpacity*state.amount*(.58+.42*state.pulse);gr.FillEllipse(x-r,y-r,2*r,2*r,withAlpha(spec,a));
            if(j<n-1&&i%2===0)gr.DrawLine(x,y,rim[(j+1)*2],rim[(j+1)*2+1],Math.max(HAIR,dp(.8)),withAlpha(accent,a*.68));}
    }
}
function orchestraLightState(id,activity,options,windows) {
    const p=OrchestraLighting.config||orchestraLightingDefault();
    const state=chartSectionState(id,activity,options.time,options.playing,options.reduce,options.selected,options.hot,windows&&windows.get(id),p);
    if(!p.enabled){state.amount=state.active?1:0;state.pulse=0;state.sweep=-1;state.phase=state.active?"sustain":"inactive";}
    return state;
}
function orchestraDrawLight(gr,g,item,state) {
    const p=OrchestraLighting.config||orchestraLightingDefault(),amount=state.amount*(Number.isFinite(p.strength)?p.strength:1);
    const accent=orchestraColour(p.accent),colour=orchestraColour(p.activeColour);
    const pulse=p.enabled?1-p.sustainAmount+state.pulse*p.sustainAmount:1;
    if(amount>.0001) {
        // Keep the surface readable. Most active energy belongs to the rim and
        // specular accents, rather than a foggy white wash over the cap.
        gr.FillPolygon(withAlpha(colour,p.highlightOpacity*amount*pulse),0,item.polygon);
        gr.FillPolygon(withAlpha(0xffffffff,p.activeBrightness*amount*.28),0,item.polygon);
        // Inset strokes stay on the same top face; no glow through adjacent plinths.
        for(let i=0;i<3;i++)chartPath(gr,item.glowPaths[i],withAlpha(accent,Math.min(1,p.edgeGlow*amount*pulse*[.07,.19,.8][i])),item.glowWidths[i],true);
        for(const poly of item.reflections)gr.FillPolygon(withAlpha(colour,p.reflection*amount*pulse),0,poly);
        const rim=item.glowPaths[2],spark=.18+.24*pulse,style=p.effectStyle||"specular";
        const spec=orchestraEffectColour(p.specularColour,"#fff1d2");
        chartPath(gr,rim,withAlpha(spec,amount*spark),Math.max(HAIR,dp(.9)),true);
        const seed=item.s.id.split('').reduce((a,ch)=>(a*33+ch.charCodeAt(0))>>>0,7),n=rim.length/2;
        if(style!=="holographic")for(let k=0;k<3;k++) {
            const at=(seed+k*17)%Math.max(1,n-2),j=Math.min(n-2,at),glint=.20+.28*pulse;
            gr.DrawLine(rim[j*2],rim[j*2+1],rim[(j+1)*2],rim[(j+1)*2+1],Math.max(HAIR,dp(1.5)),withAlpha(spec,amount*glint));
        }
        if(style==="phosphor") {
            const scan=Math.max(0,state.sweep<0?0:state.sweep),path=item.glowPaths[1],m=path.length/2;
            for(let k=0;k<4;k++) {
                const at=Math.floor((scan*(m-2)+k*11+seed)%Math.max(1,m-1)),j=Math.min(m-2,at);
                gr.DrawLine(path[j*2],path[j*2+1],path[(j+1)*2],path[(j+1)*2+1],Math.max(HAIR,dp(1.2)),withAlpha(accent,amount*(.22+.12*pulse)));
            }
        } else if(style==="tube") {
            for(let k=0;k<4;k++) {
                const at=(seed+k*19)%Math.max(1,n),r=Math.max(HAIR,dp(1.2+.8*pulse));
                gr.FillEllipse(rim[at*2]-r,rim[at*2+1]-r,2*r,2*r,withAlpha(spec,amount*(.18+.24*pulse)));
            }
        } else if(style==="neon") {
            chartPath(gr,rim,withAlpha(spec,amount*(.34+.24*pulse)),Math.max(HAIR,dp(2.2)),true);
            if(state.sweep>=0)chartPath(gr,item.glowPaths[1],withAlpha(accent,amount*(.26+.18*pulse)),Math.max(HAIR,dp(1.3)),true);
        } else if(style==="holographic") {
            const cool=orchestraEffectColour(p.secondaryColour,"#d7e6df");
            chartPath(gr,item.glowPaths[1],withAlpha(cool,amount*(.22+.14*pulse)),Math.max(HAIR,dp(1.3)),true);
            chartPath(gr,rim,withAlpha(spec,amount*(.28+.18*pulse)),Math.max(HAIR,dp(1.6)),true);
        } else if(style==="dust") {
            const dust=orchestraEffectColour(p.secondaryColour,"#f4d7a1");
            for(let k=0;k<7;k++) {
                const at=(seed+k*23)%Math.max(1,n),r=Math.max(HAIR,dp(.7+(k%3)*.35));
                gr.FillEllipse(rim[at*2]-r,rim[at*2+1]-r,2*r,2*r,withAlpha(dust,amount*(.08+.10*pulse)));
            }
        }
        if(p.enabled&&state.sweep>=0) {
            const path=item.glowPaths[2],n=path.length/2;
            for(let i=0;i<n-1;i++) {
                const weight=Math.max(0,1-Math.abs(i/(n-1)-state.sweep)/.13)*Math.sin(state.sweep*Math.PI);
                if(weight>0)gr.DrawLine(path[i*2],path[i*2+1],path[i*2+2],path[i*2+3],Math.max(HAIR,dp(1.2)),withAlpha(accent,amount*weight*.55));
            }
        }
    }
    if(state.hot||state.selected)chartPath(gr,item.glowPaths[2],withAlpha(0xfff2eadc,state.selected?.82:.5),HAIR,true);
}
function orchestraAmbient(gr,g,level,reduce) {
    const p=OrchestraLighting.config||orchestraLightingDefault();
    if(!p.enabled||reduce||!Number.isFinite(level)||level<=0)return;
    // Full mixed audio affects all floor reflections equally. It never selects a section.
    const v=Math.max(0,Math.min(1,level))*p.globalAudio*(Number.isFinite(p.strength)?p.strength:1);
    for(const item of g.sections)for(const poly of item.reflections)gr.FillPolygon(withAlpha(orchestraColour(p.accent),v),0,poly);
}
