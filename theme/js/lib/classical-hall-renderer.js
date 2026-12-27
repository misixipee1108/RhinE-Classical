"use strict";
// Compose fixed offline geometry, independent caps, runtime light, and theme-native information.
function orchestraBoxInside(poly,box) {
    const [x,y,w,h]=box;
    // Sample every edge as well as corners: annular caps can be concave.
    for(let i=0;i<=8;i++)for(const p of [[x+w*i/8,y],[x+w*i/8,y+h],[x,y+h*i/8],[x+w,y+h*i/8]])
        if(!orchestraContains(poly,...p))return false;
    return true;
}
function orchestraTypography(size) {return {family:"oxanium",size,weight:500,track:.065};}
function orchestraMeasure(text,size,uiScale=1) {
    const style=orchestraTypography(size*uiScale),scale=typeof TEXT_SCALE==="number"?TEXT_SCALE:1;
    return {style,w:typeof labelWidth==="function"?labelWidth(text,style):text.length*dp(size*scale)*.67,
        h:typeof labelHeight==="function"?labelHeight(style):dp(size*scale*1.3)};
}
function orchestraPresentation(item,scale) {
    // The largest approved client view is the 1.0 typography baseline. Keep
    // that size at large windows and scale the complete label stack together
    // when the fitted hall becomes smaller.
    const uiScale=Math.max(.5,Math.min(1,scale));
    const iconBase=Math.max(dp(12*uiScale),Math.min(dp(30),scale*36));
    // Area centroid, shared vertical stack and a fixed inset for every panel.
    let area=0,cx=0,cy=0;const poly=item.polygon;
    for(let i=0;i<poly.length;i+=2){const j=(i+2)%poly.length,k=poly[i]*poly[j+1]-poly[j]*poly[i+1];area+=k;cx+=(poly[i]+poly[j])*k;cy+=(poly[i+1]+poly[j+1])*k;}
    const c=Math.abs(area)>.01?[cx/(3*area),cy/(3*area)]:item.p;
    item.labelAnchor=c;
    item.presentation=null;
    fitting: for(const text of [item.meta.label,item.meta.short,""])for(const size of [12,11,10,9,8])for(const factor of [1,.85,.70]) {
        const icon=iconBase*factor;
        const m=text?orchestraMeasure(text,size,uiScale):{w:0,h:0,style:orchestraTypography(size*uiScale)};
        if(!icon&&!text)continue;
        const gap=text?dp(7*uiScale):0,w=Math.max(icon,m.w),h=icon+gap+m.h;
        const whole=[c[0]-w/2,c[1]-h/2,w,h];
        const pad=dp(5);if(!orchestraBoxInside(item.polygon,[whole[0]-pad,whole[1]-pad,whole[2]+2*pad,whole[3]+2*pad]))continue;
        item.presentation={text,style:m.style,whole,iconRect:[c[0]-icon/2,c[1]-h/2,icon,icon],labelRect:[c[0]-m.w/2,c[1]-h/2+icon+gap,m.w,m.h],uiScale};break fitting;
    }
    item.showIcon=!!item.presentation;
    item.iconPaths=[];
    item.symbolImages=item.presentation?orchestraSymbolImages(item.meta.icon,item.presentation.iconRect[2]):null;
    // Centre-shrunk rings are computed only on resize, never per frame.
    item.glowWidths=[Math.max(HAIR,dp(5)*Math.min(1,scale)),Math.max(HAIR,dp(2.5)*Math.min(1,scale)),HAIR];
    item.glowPaths=[.89,.94,.975].map(k=>item.polygon.map((v,i)=>(i%2?c[1]:c[0])+(v-(i%2?c[1]:c[0]))*k));
}
// SVG C/Q/A commands stay analytic until JSplitter rasterizes at the target DPI.
// API verified against installed foo_uie_jsplitter/docs/js/d2d.js: LoadSVG(xml, max_width).
const OrchestraSymbolCache=new Map();
function orchestraSymbol(kind) {
    const strings={
        violin:'M-2-12 C-12-15-14-5-6-1 C-3 1-3 3-7 5 C-17 12-7 23 0 23 C7 23 17 12 7 5 C3 3 3 1 6-1 C14-5 12-15 2-12',
        viola:'M-2-12 C-13-15-15-5-6-1 C-3 1-3 3-8 6 C-18 14-8 24 0 24 C8 24 18 14 8 6 C3 3 3 1 6-1 C15-5 13-15 2-12',
        cello:'M-2-12 C-12-14-17-5-7-1 C-3 1-3 3-8 5 C-20 12-11 25 0 25 C11 25 20 12 8 5 C3 3 3 1 7-1 C17-5 12-14 2-12',
        bass:'M-2-12 C-6-12-14-8-10-3 C-8 0-4 1-7 5 C-20 14-10 26 0 26 C10 26 20 14 7 5 C4 1 8 0 10-3 C14-8 6-12 2-12'
    };
    if(strings[kind])return {box:[-29,-35,58,70],transform:'rotate('+(['violin','viola'].includes(kind)?13:5)+')',
        path:strings[kind]+' M-2-12 L-2-28 Q0-30 2-28 L2-12 M0-28 V18 M-4 11 Q0 10 4 11 M19-28 Q16-3 17 24 M0-33 A2.5 2.5 0 1 1-.01-33'+(['cello','bass'].includes(kind)?' M0 25 V32':'')};
    const symbols={
        flute:{box:[-24,-33,48,66],transform:'rotate(29)',path:'M-1.8-26 Q0-28 1.8-26 V26 Q0 28-1.8 26 Z M-1.8-20 H1.8 M-1.8 21 H1.8 M-1-14 A1.3 1.3 0 1 0 1-14 M-1-6 A1.3 1.3 0 1 0 1-6 M-1 2 A1.3 1.3 0 1 0 1 2 M-1 10 A1.3 1.3 0 1 0 1 10'},
        oboe:{box:[-24,-35,48,70],transform:'rotate(29)',path:'M0-31 V-24 M-1-24 Q-1-1-2 15 Q-2 21-4 24 Q0 27 4 24 Q2 21 2 15 Q1-1 1-24 Z M-2 15 Q0 17 2 15 M-1-14 H1 M-1-6 H1 M-1 2 H1 M-2 10 H2'},
        clarinet:{box:[-24,-35,48,70],transform:'rotate(29)',path:'M-1-25 L1-32 Q3-29 2-25 M-1-25 Q-1 0-2 17 C-2 21-4 24-5 25 Q0 28 5 25 C4 24 2 21 2 17 L2-25 Z M-2 16 Q0 18 2 16 M-1-15 H2 M-1-7 H2 M-1 1 H2 M-2 9 H2'},
        bassoon:{box:[-24,-34,48,68],transform:'rotate(16)',path:'M-5-15 L-8 24 Q-3 29 3 25 L7-27 Q4-30 2-28 L-2 22 Q-4 24-4 21 L-1-14 M-5-15 C-4-24-10-26-13-22 M-4-6 H3 M-5 4 H2 M-6 14 H1'},
        horn:{box:[-33,-30,66,60],path:'M-12-9 C-30-34 12-31 9-11 M9-11 Q12-16 12-23 L19-24 M-13-8 C-29-1-23 23-6 23 C11 23 18 4 8-5 C0-13-16-7-16 5 C-16 18 3 20 6 8 C9-3-8-6-10 4 C-12 12 0 15 1 7 C2 2-4 1-4 6 M-6 23 C11 28 13 11 19 9 Q23 8 28 3 L28 23 Q22 17 18 16 M-13-10 H4 M-10-14 V-6 M-4-14 V-6 M2-14 V-6'},
        trumpet:{box:[-34,-26,68,52],path:'M-29-4 H6 C17-4 23-7 29-13 V13 C23 7 17 4 6 4 H-12 C-23 4-23 16-12 16 H6 Q10 16 10 11 V4 M-29-7 V-1 M-10-4 V-15 M-2-4 V-15 M6-4 V-15 M-13-15 H-7 M-5-15 H1 M3-15 H9'},
        trombone:{box:[-40,-28,80,56],path:'M-36-8 H-11 C0-8 8-11 14-15 V0 C6-5-2-5-12-5 M-28-8 V16 H28 C38 16 38 6 28 6 H-28 M-16 6 V16 M-36-11 V-5'},
        tuba:{box:[-26,-35,52,70],path:'M4-9 C4-18-3-19-5-29 Q5-31 17-29 C15-19 10-18 10-9 V14 C10 32-19 32-19 14 V-7 Q-19-13-12-13 H-7 M-12-20 V14 C-12 23 4 23 4 14 V-5 H-9 M-9 0 H8 M-8-8 V7 M-2-8 V7 M4-8 V7'},
        timpani:{box:[-34,-24,68,48],path:'M-30-8 A13 3.5 0 1 0-4-8 A13 3.5 0 1 0-30-8 M-30-8 C-30 11-4 11-4-8 M-23 5 L-27 20 M-11 5 L-7 20 M4-8 A13 3.5 0 1 0 30-8 A13 3.5 0 1 0 4-8 M4-8 C4 11 30 11 30-8 M11 5 L7 20 M23 5 L27 20'},
        percussion:{box:[-30,-28,60,56],path:'M-22-2 A22 6 0 1 0 22-2 A22 6 0 1 0-22-2 M-22-2 V18 C-12 26 12 26 22 18 V-2 M-15 3 L-9 22 M-3 4 L3 23 M9 4 L15 21 M-24-22 Q-2-16 19-11 M-17-11 Q2-15 24-25'},
        harp:{box:[-26,-35,52,70],path:'M-17 29 L-18-28 C-17-36-10-29-5-20 C0-9 10-10 19-20 C17-4 14 13 11 29 Z M-15-28 Q-14-10-14 27 M-10-25 L-9 27 M-4-18 L-4 27 M2-13 L1 27 M8-14 L6 27 M14-17 L10 27 M-21 31 Q-5 33 15 31'},
        piano:{box:[-35,-29,70,58],path:'M-28 4 V-5 C-28-19-13-23-2-22 C11-22 24-17 24-7 Q24-1 20 4 M-28-4 L17-26 Q22-26 27-20 L-28 4 M-28 4 H29 V14 H-28 Z M-24 14 V27 M24 14 V27 M-21 5 V12 M-14 5 V12 M-7 5 V12 M0 5 V12 M7 5 V12 M14 5 V12 M21 5 V12'}
    };
    return symbols[kind]||symbols.percussion;
}
function orchestraSymbolSVG(kind,pixels,colour) {
    const s=orchestraSymbol(kind),hex='#'+(colour&0xffffff).toString(16).padStart(6,'0');
    return '<svg xmlns="http://www.w3.org/2000/svg" width="'+pixels+'" height="'+pixels+'" viewBox="'+s.box.join(' ')+'"><path d="'+s.path+'"'+(s.transform?' transform="'+s.transform+'"':'')+' fill="none" stroke="'+hex+'" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}
function orchestraSymbolImages(kind,pixels) {
    if(typeof d2d==='undefined'||typeof d2d.LoadSVG!=='function')return null;
    const accent=orchestraColour((OrchestraLighting.config||orchestraLightingDefault()).accent),size=Math.max(24,Math.min(128,Math.ceil(pixels*2)));
    const key=[kind,size,accent].join('|');if(OrchestraSymbolCache.has(key))return OrchestraSymbolCache.get(key);
    if(OrchestraSymbolCache.size>=24)OrchestraSymbolCache.delete(OrchestraSymbolCache.keys().next().value);
    try {
        const result={};
        for(const mode of ['dark','light']) {
            const dim=mode==='dark'?0xffd0c2ab:0xff433c30,fg=mode==='dark'?0xffe8ddc7:0xff27241f;
            result[mode]=[dim,fg,chartMix(fg,accent,.48)].map(col=>d2d.LoadSVG(orchestraSymbolSVG(kind,size,col),size));
            if(result[mode].some(img=>!img))throw Error('SVG decode returned null');
        }
        // 16 glyphs * 6 small bitmaps per cached size. Bounded across resize/DPI changes.
        OrchestraSymbolCache.set(key,result);return result;
    } catch(e) {
        // Labels remain usable; do not substitute the rejected polygonal icons.
        OrchestraSymbolCache.set(key,null);console.log('Classical symbol unavailable: '+kind+': '+e);return null;
    }
}
function orchestraDrawSymbol(gr,item,state) {
    const q=item.presentation,images=item.symbolImages;if(!q||!images)return;
    const mode=typeof MODE!=='undefined'&&MODE==='light'?'light':'dark';
    const image=images[mode][state.active?2:state.hot||state.selected?1:0],r=q.iconRect;
    gr.DrawImage(image,r[0],r[1],r[2],r[3],0,0,image.Width,image.Height);
}
function orchestraImage(gr,file,rect,g,opacity=255) {
    const img=OrchestraScene.images.get(file);if(!img)throw Error("Missing cached hall image: "+file);
    gr.DrawImage(img,g.ox+rect[0]*g.scale,g.oy+rect[1]*g.scale,rect[2]*g.scale,rect[3]*g.scale,0,0,img.Width,img.Height,0,opacity);
}
function orchestraDrawBase(gr,g) {
    const m=OrchestraScene.manifest,mode=typeof MODE!=="undefined"&&MODE==="light"?"light":"dark";
    const p=OrchestraLighting.config||orchestraLightingDefault();
    // The scene aspect ratio is preserved. All layers use g.scale/ox/oy.
    orchestraImage(gr,m.background[mode],m.background_rect||[0,0,...m.canvas],g);
    for(const item of g.sections)orchestraImage(gr,item.art.images[mode],item.art.rect,g);
    if(p.defaultBrightness<1)gr.FillSolidRect(g.x,g.y,g.w,g.h,withAlpha(0xff000000,1-p.defaultBrightness));
}
function orchestraInfo(gr,item,state) {
    const q=item.presentation;if(!q)return;
    // Text lives over local art, so use the local material contrast, independently of page background.
    const light=typeof MODE!=="undefined"&&MODE==="light";
    const fg=light?0xff27241f:0xffe8ddc7,dim=light?0xff433c30:0xffd0c2ab;
    const colour=state.active||state.hot||state.selected?fg:dim;
    orchestraDrawSymbol(gr,item,state);
    const draw=typeof trackedText==="function"?trackedText:label;
    if(q.text)draw(gr,q.text,Object.assign({},q.style,{colour,bg:C.panel}),q.labelRect[0]+q.labelRect[2]/2,q.labelRect[1],1);
}
function orchestraDrawActivity(gr,g,activity,options) {
    const windows=options.windows||chartTimelineWindows(activity);
    orchestraAmbient(gr,g,Hall.light,options.reduce);
    const states=[];
    for(const item of g.sections) {
        const state=orchestraLightState(item.s.id,activity,options,windows);
        states.push(state);orchestraDrawLight(gr,g,item,state);
    }
    // Art silhouettes sit above light fills. Their open strings/lid retain genuine transparency.
    const mode=typeof MODE!=="undefined"&&MODE==="light"?"light":"dark";
    for(const layer of OrchestraScene.manifest.foreground)orchestraImage(gr,layer.images[mode],layer.rect,g);
    // Particle layers are structure-aware: outer arc, conductor cue arc, sparse
    // gaps and active rims are drawn before typography so labels stay readable.
    if(typeof orchestraDrawParticles==="function")orchestraDrawParticles(gr,g,states,options);
    if(typeof listeningFocusOverlay==="function")listeningFocusOverlay(gr,g);
    for(let i=0;i<g.sections.length;i++)orchestraInfo(gr,g.sections[i],states[i]);
    // The conductor is now an offline-rendered 3D figure, not a line pictogram.
}
