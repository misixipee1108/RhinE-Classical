"use strict";
// Flat section chart. Geometry and vector glyphs are cached; no bitmap/3D assets.
const OrchestraChart={config:null,geometry:null,warning:"",base:null,failedBase:"",cacheBytes:0,cacheBuilds:0};
function chartDefault() {
    return {schema_version:1,rows:[
        {id:"strings",label:"STRINGS",inner:.18,outer:.43},
        {id:"woodwinds",label:"WOODWINDS",inner:.46,outer:.65},
        {id:"brass",label:"BRASS",inner:.68,outer:.84},
        {id:"percussion",label:"PERCUSSION / AUX",inner:.87,outer:1}
    ],sections:[
        ["violin_1","VIOLIN I","VN I","violin","strings"],
        ["violin_2","VIOLIN II","VN II","violin","strings"],
        ["viola","VIOLA","VLA","viola","strings"],
        ["cello","CELLO","VC","cello","strings"],
        ["bass","DOUBLE BASS","CB","bass","strings"],
        ["flute","FLUTE","FL","flute","woodwinds"],
        ["oboe","OBOE","OB","oboe","woodwinds"],
        ["clarinet","CLARINET","CL","clarinet","woodwinds"],
        ["bassoon","BASSOON","BSN","bassoon","woodwinds"],
        ["horn","HORN","HN","horn","brass"],
        ["trumpet","TRUMPET","TPT","trumpet","brass"],
        ["trombone","TROMBONE","TBN","trombone","brass"],
        ["tuba","TUBA","TBA","tuba","brass"],
        ["timpani","TIMPANI","TIMP","timpani","percussion"],
        ["percussion","PERCUSSION","PERC","percussion","percussion"],
        ["harp","HARP","HP","harp","percussion"],
        ["piano","PIANO","PF","piano","percussion"],
        ["keyboard","KEYBOARD","KEYS","piano","percussion"],
        ["solo","PIANO","PF","piano","percussion"]
    ].map(a=>({id:a[0],label:a[1],short:a[2],icon:a[3],row:a[4]}))};
}
function chartValidate(c) {
    if(!c || c.schema_version!==1 || !Array.isArray(c.rows) || c.rows.length!==4 || !Array.isArray(c.sections) || !c.sections.length || c.sections.length>64) throw Error("Invalid chart config");
    const rows=new Set(),ids=new Set();let end=0;
    for(const r of c.rows) {
        if(!r || !/^[a-z_]+$/.test(r.id) || rows.has(r.id) || typeof r.label!=="string" || r.label.length>32 ||
           !Number.isFinite(r.inner) || !Number.isFinite(r.outer) || r.inner<end || r.inner<.1 || r.outer>1 || r.outer-r.inner<.06) throw Error("Invalid chart ring");
        rows.add(r.id);end=r.outer;
    }
    const icons=["violin","viola","cello","bass","flute","oboe","clarinet","bassoon","horn","trumpet","trombone","tuba","timpani","percussion","harp","piano"];
    for(const s of c.sections) {
        if(!s || !/^[a-z][a-z0-9_]{0,63}$/.test(s.id) || ids.has(s.id) || !rows.has(s.row) || !icons.includes(s.icon) ||
           typeof s.label!=="string" || !s.label.trim() || s.label.length>32 || typeof s.short!=="string" || !s.short.trim() || s.short.length>8) throw Error("Invalid chart section");
        ids.add(s.id);
    }
    return c;
}
function chartInit() {
    try {
        const raw=utils.ReadTextFile(THEME_ROOT+"assets\\classical\\seating-chart.json",65001);
        if(raw.length>65536) throw Error("Chart config too large");
        OrchestraChart.config=chartValidate(JSON.parse(raw));OrchestraChart.warning="";
    } catch(e) {
        OrchestraChart.config=chartDefault();OrchestraChart.warning="Built-in chart configuration";
        console.log("Classical chart: using built-in configuration: "+e);
    }
    OrchestraChart.geometry=null;OrchestraChart.base=null;OrchestraChart.failedBase="";OrchestraChart.cacheBytes=0;
}
function chartPoint(g,r,a) {return [g.cx+g.rx*r*Math.cos(a),g.cy-g.ry*r*Math.sin(a)];}
function chartArc(g,r,a,b) {
    const steps=Math.max(8,Math.min(64,Math.ceil(Math.abs(b-a)*g.rx/12))),p=[];
    for(let i=0;i<=steps;i++)p.push(...chartPoint(g,r,a+(b-a)*i/steps));
    return p;
}
function chartPath(gr,p,col,width=HAIR,closed=false) {
    for(let i=2;i<p.length;i+=2)gr.DrawLine(p[i-2],p[i-1],p[i],p[i+1],width,col);
    if(closed)gr.DrawLine(p[p.length-2],p[p.length-1],p[0],p[1],width,col);
}
function chartMix(a,b,t) {
    if(typeof mix==="function")return mix(a,b,t);
    const c=s=>Math.round(((a>>>s)&255)*(1-t)+((b>>>s)&255)*t);
    return (0xff000000|(c(16)<<16)|(c(8)<<8)|c(0))>>>0;
}
function chartBand(g,item,lo,hi) {
    return g.compact?item.polygon:chartArc(g,hi,item.start,item.end).concat(chartArc(g,lo,item.end,item.start));
}
function chartInset(g,item,pixels) {
    if(g.compact){const [x,y,w,h]=item.bbox,d=Math.min(pixels,w*.28,h*.28);return [x+d,y+d,x+w-d,y+d,x+w-d,y+h-d,x+d,y+h-d];}
    const dr=Math.min((item.outer-item.inner)*.30,pixels/Math.min(g.rx,g.ry));
    const da=Math.min((item.start-item.end)*.18,pixels/(Math.min(g.rx,g.ry)*item.inner));
    return chartArc(g,item.outer-dr,item.start-da,item.end+da).concat(chartArc(g,item.inner+dr,item.end+da,item.start-da));
}
function chartPrepareSurface(g,item) {
    item.bands=g.compact?[item.polygon]:[0,1,2].map(i=>chartBand(g,item,item.inner+(item.outer-item.inner)*i/3,item.inner+(item.outer-item.inner)*(i+1)/3));
    const minor=g.compact?Math.min(item.bbox[2],item.bbox[3]):(item.outer-item.inner)*Math.min(g.rx,g.ry),scale=Math.min(1,minor/dp(32));
    item.glowWidths=[Math.max(HAIR,dp(6)*scale),Math.max(HAIR,dp(3)*scale),HAIR];
    item.glowPaths=item.glowWidths.map(w=>chartInset(g,item,w*.75+HAIR*.75));
    const da=Math.min((item.start-item.end)*.14,dp(3)/(Math.min(g.rx,g.ry)*item.inner));
    item.rail=g.compact?item.glowPaths[1].slice(0,4):chartArc(g,item.outer-Math.min((item.outer-item.inner)*.15,dp(3)/g.ry),item.start-da,item.end+da);
}
function chartPanel(gr,item,amount=0) {
    for(let i=0;i<item.bands.length;i++) {
        const base=chartMix(C.panel||C.well,C.fg,[.008,.015,.022][i]);
        gr.FillPolygon(chartMix(base,C.accent,.105*amount),0,item.bands[i]);
    }
}
function chartGlyph(kind) {
    const circle=(x,y,r,n=20)=>Array.from({length:n+1},(_,i)=>[x+r*Math.cos(i*2*Math.PI/n),y+r*Math.sin(i*2*Math.PI/n)]).flat();
    const violin=[[-2,-12,-2,-4,-6,-3,-7,0,-4,3,-7,6,-5,10,0,12,5,10,7,6,4,3,7,0,6,-3,2,-4,2,-12],[-2,-12,2,-12],[0,-12,0,9],[-3,4,3,4],[10,-10,8,11]];
    if(["violin","viola","cello","bass"].includes(kind)) return kind==="cello"||kind==="bass"?violin.concat([[0,12,0,15]]):violin;
    if(kind==="flute")return [[-13,-2,13,-2,13,2,-13,2,-13,-2],[-8,-2,-8,2],[-3,-5,-3,-2],[2,-5,2,-2],[7,-5,7,-2]];
    if(kind==="oboe"||kind==="clarinet")return [[-1,-13,1,-13,2,-8,2,6,5,11,-5,11,-2,6,-2,-8,-1,-13],[-2,-3,2,-3],[-2,1,2,1],[-2,5,2,5],kind==="oboe"?[-1,-16,-1,-12,1,-12,1,-16]:[-2,-15,2,-15,1,-12]];
    if(kind==="bassoon")return [[-4,12,3,12,6,-12,2,-13,-1,9,-4,9,-2,-6],[-2,-6,-7,-10,-9,-8],[-2,-1,2,-1],[-3,4,1,4]];
    if(kind==="horn")return [circle(-2,2,8),circle(-2,2,4),[-8,-3,-10,-9,-6,-11],[-2,10,7,9,10,12,13,3,8,5,4,4],[-5,-3,2,-3],[-4,-5,-4,-1],[0,-5,0,-1]];
    if(kind==="trumpet")return [[-14,-2,5,-2,13,-7,13,7,5,2,-8,2,-8,7,3,7,3,2],[-4,-2,-4,-7,-6,-7],[0,-2,0,-7,-2,-7],[4,-2,4,-7,2,-7]];
    if(kind==="trombone")return [[-15,-3,5,-3,13,-8,13,5,5,0,-3,0],[-8,-3,-8,8,12,8,14,6,12,4,-8,4],[-2,4,-2,8],[-15,-5,-15,-1]];
    if(kind==="tuba")return [[-6,-3,-8,1,-8,9,-5,12,4,12,7,8,7,-4,3,-11,11,-11,7,-4],[-3,-8,-3,7,2,7,2,-1,-6,-1],[-2,2,5,2],[-1,0,-1,4],[3,0,3,4]];
    if(kind==="timpani")return [[-12,-2,-9,7,-5,10,0,11,5,10,9,7,12,-2,-12,-2],[-7,9,-9,14],[7,9,9,14],[-10,-8,3,-1],[10,-8,-3,-1],[-13,-4,13,-4]];
    if(kind==="percussion")return [[-10,0,10,0,10,9,-10,9,-10,0],[-10,3,10,3],[-6,0,-6,9],[6,0,6,9],[-11,-5,6,-11],[2,-7,12,-4],[7,-7,7,-1]];
    if(kind==="harp")return [[-10,12,-9,-12,-4,-10,10,-9,4,12,-10,12],[-5,-10,-6,10],[0,-9,-2,10],[5,-9,1,10],[9,-8,4,10]];
    if(kind==="piano")return [[-12,10,-12,-5,-8,-10,0,-12,8,-9,11,-3,5,4,12,4,12,11,-12,11],[-11,5,11,5],[-7,5,-7,10],[-3,5,-3,10],[1,5,1,10],[5,5,5,10],[9,5,9,10]];
    return [[-8,-8,8,8],[-8,8,8,-8]];
}
function chartMeasure(text,size) {
    const scale=typeof TEXT_SCALE==="number"?TEXT_SCALE:1;
    const style={size,weight:500,track:.045,colour:typeof C!=="undefined"?C.fg:0xffffffff,bg:typeof C!=="undefined"?C.panel:0xff111111};
    return {w:typeof labelWidth==="function"?labelWidth(text,style):text.length*dp(size*scale)*.65,
        h:typeof labelHeight==="function"?labelHeight(style):dp(size*scale*1.3),style};
}
function chartBoxInside(g,item,box,pad=0) {
    const [x,y,w,h]=box,l=x-pad,r=x+w+pad,t=y-pad,b=y+h+pad;
    if(g.compact){const q=item.bbox;return l>=q[0]&&r<=q[0]+q[2]&&t>=q[1]&&b<=q[1]+q[3];}
    const u0=(l-g.cx)/g.rx,u1=(r-g.cx)/g.rx,v0=(g.cy-b)/g.ry,v1=(g.cy-t)/g.ry;
    const near=(a,b)=>a>0?a:b<0?b:0;
    if(Math.hypot(near(u0,u1),near(v0,v1))<item.inner)return false;
    return [[l,t],[r,t],[r,b],[l,b]].every(p=>chartContains(g,item,...p));
}
function chartPresentation(g,item) {
    const scale=g.textScale,span=item.start-item.end;
    const iconSize=Math.max(dp(12),Math.min(dp(23),g.ry*(item.outer-item.inner)*.55));
    const candidates=g.compact?[["","icon"]]:[
        [item.meta.label,"vertical"],[item.meta.label,"horizontal"],[item.meta.short,"vertical"],[item.meta.short,"horizontal"],
        ["","icon"]];
    for(const size of [11,10,9,8])for(const [text,mode] of candidates) {
        const measured=mode==="icon"?{w:0,h:0,style:{size,weight:500,track:.045}}:chartMeasure(text,size),gap=dp(5);
        const iw=mode==="text"?0:iconSize*(mode==="icon"?size/11:1),ih=iw;
        const width=mode==="horizontal"?measured.w+iw+gap:Math.max(measured.w,iw);
        const height=mode==="vertical"?measured.h+ih+gap:Math.max(measured.h,ih);
        for(const offset of [0,-.08,.08]) {
            const center=g.compact?[item.bbox[0]+item.bbox[2]/2,item.bbox[1]+item.bbox[3]/2]:
                chartPoint(g,(item.inner+item.outer)/2+(item.outer-item.inner)*offset,(item.start+item.end)/2);
            const whole=[center[0]-width/2,center[1]-height/2,width,height];
            if(!chartBoxInside(g,item,whole,g.compact?Math.max(1,dp(.5)):dp(2)))continue;
            const labelRect=mode==="horizontal"?[whole[0]+iw+gap,center[1]-measured.h/2,measured.w,measured.h]:
                [center[0]-measured.w/2,mode==="vertical"?whole[1]+ih+gap:center[1]-measured.h/2,measured.w,measured.h];
            const iconRect=mode==="text"?null:[mode==="horizontal"?whole[0]:center[0]-iw/2,mode==="vertical"?whole[1]:center[1]-ih/2,iw,ih];
            return {text,size,style:measured.style,labelRect,iconRect,whole};
        }
    }
    return null;
}
function chartFitGlyph(kind,rect,sourcePaths=null) {
    if(!rect)return [];
    const paths=sourcePaths||chartGlyph(kind),xs=[],ys=[];
    for(const p of paths)for(let i=0;i<p.length;i+=2){xs.push(p[i]);ys.push(p[i+1]);}
    const l=Math.min(...xs),r=Math.max(...xs),t=Math.min(...ys),b=Math.max(...ys),scale=Math.min(rect[2]/(r-l),rect[3]/(b-t));
    return paths.map(p=>p.map((v,i)=>(i%2?rect[1]+rect[3]/2+(v-(t+b)/2)*scale:rect[0]+rect[2]/2+(v-(l+r)/2)*scale)));
}
function chartBuildGeometry(x,y,w,h,layout) {
    const config=OrchestraChart.config || (OrchestraChart.config=chartDefault());
    const textScale=typeof TEXT_SCALE==="number"?TEXT_SCALE:1,fontKey=typeof FONT_FAMILY==="undefined"?"":FONT_FAMILY,last=OrchestraChart.geometry,unit=dp(100);
    if(last && last.x===x && last.y===y && last.w===w && last.h===h && last.layout===layout && last.config===config && last.textScale===textScale && last.fontKey===fontKey && last.unit===unit)return last;
    const key=JSON.stringify([x,y,w,h,textScale,fontKey,unit,layout.sections.map(s=>[s.id,s.family,s.name]),config]);
    const order=new Map(config.sections.map((s,i)=>[s.id,i])),meta=new Map(config.sections.map(s=>[s.id,s]));
    const groups=config.rows.map(r=>({...r,members:layout.sections.filter(s=>((meta.get(s.id)||{}).row || (s.family==="keyboard"?"percussion":s.family))===r.id)
        .slice().sort((a,b)=>(order.has(a.id)?order.get(a.id):99)-(order.has(b.id)?order.get(b.id):99))})).filter(r=>r.members.length);
    const footer=Math.min(dp(32),h*.12),margin=Math.max(dp(7),Math.min(dp(18),h*.04));
    const ry=Math.max(1,(h-footer-margin)/1.055),rx=Math.max(1,Math.min((w-margin*2)/2/1.055,ry*1.6));
    const g={key,chart:true,x,y,w,h,layout,config,textScale,fontKey,unit,compact:false,sections:[],rows:groups,
        cx:x+w/2,cy:y+h-footer,rx,ry:Math.min(ry,rx),footer,margin};
    const assemble=compact=>{
        g.compact=compact;g.sections=[];
        const cols=Math.max(1,Math.floor(w/(dp(70)*textScale))),lines=groups.reduce((n,r)=>n+Math.ceil(r.members.length/cols),0);
        const flat=compact && (h-dp(4))/Math.max(1,lines)<chartMeasure("XX",8).h+dp(8),total=layout.sections.length;
        const actualLines=flat?Math.ceil(total/cols):lines;
        let line=0,index=0;
        for(const row of groups) {
            const n=row.members.length,inner=groups.length===1?.27:row.inner,outer=groups.length===1?.92:row.outer;
            const lineCount=Math.ceil(n/cols),rh=(h-dp(4))/Math.max(1,actualLines);
            for(let i=0;i<n;i++) {
                const s=row.members[i],m=meta.get(s.id)||{label:s.name.toUpperCase(),short:s.id.slice(0,5).toUpperCase(),icon:s.family==="keyboard"?"piano":"percussion"};
                const mid=(inner+outer)/2,pixelGap=Math.max(dp(3),Math.min(dp(9),w*.005));
                const gap=Math.min(Math.PI/n*.12,pixelGap/(Math.max(1,g.ry)*mid)/2);
                const start=Math.PI-i*Math.PI/n-gap,end=Math.PI-(i+1)*Math.PI/n+gap,p=chartPoint(g,mid,(start+end)/2);
                let polygon,bbox;
                if(compact) {
                    const r=Math.floor((flat?index:i)/cols),count=Math.min(cols,(flat?total:n)-r*cols),cw=w/count;
                    const cg=Math.max(1,Math.min(dp(4),rh*.08));
                    bbox=[x+((flat?index:i)%cols)*cw+cg/2,y+((flat?0:line)+r)*rh+cg/2,Math.max(1,cw-cg),Math.max(1,rh-cg)];
                    const [a,b,c,d]=bbox;polygon=[a,b,a+c,b,a+c,b+d,a,b+d];p[0]=a+c/2;p[1]=b+d/2;
                } else {
                    polygon=chartArc(g,outer,start,end).concat(chartArc(g,inner,end,start));
                    const xs=polygon.filter((_,i)=>i%2===0),ys=polygon.filter((_,i)=>i%2===1);
                    bbox=[Math.min(...xs),Math.min(...ys),Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys)];
                }
                const item={s,meta:m,p,polygon,bbox,start,end,inner,outer,seats:[]};
                item.presentation=chartPresentation(g,item);
                item.iconPaths=chartFitGlyph(m.icon,item.presentation && item.presentation.iconRect);
                item.showIcon=!!(item.presentation && item.presentation.iconRect);
                chartPrepareSurface(g,item);
                g.sections.push(item);
                index++;
            }
            line+=lineCount;
        }
    };
    assemble(false);
    if(g.sections.some(s=>!s.presentation)||h<dp(95))assemble(true);
    g.hiddenLabels=g.sections.filter(s=>!s.presentation).length;
    return OrchestraChart.geometry=g;
}
function chartContains(g,item,x,y) {
    if(g.compact){const r=item.bbox;return x>=r[0]&&x<=r[0]+r[2]&&y>=r[1]&&y<=r[1]+r[3];}
    const u=(x-g.cx)/g.rx,v=(g.cy-y)/g.ry,r=Math.hypot(u,v),a=Math.atan2(v,u);
    return r>=item.inner&&r<=item.outer&&a>=item.end&&a<=item.start;
}
function chartHitAt(g,x,y) {return g && g.chart?g.sections.find(s=>chartContains(g,s,x,y))||null:null;}
function chartLabel(gr,g,item,col,live=false) {
    const q=item.presentation;if(!q)return;
    const style=Object.assign({},q.style,{colour:col,bg:C.panel||C.well});
    if(item.showIcon)for(const path of item.iconPaths)chartPath(gr,path,col,Math.max(HAIR,dp(1.05)));
    const draw=typeof trackedText==="function"?trackedText:label;
    if(q.text)draw(gr,q.text,style,q.labelRect[0]+q.labelRect[2]/2,q.labelRect[1],1);
}
function chartDrawBase(gr,g) {
    if(!g.compact) {
        const faint=C["line-faint"]||C.fg;
        chartPath(gr,chartArc(g,1.025,Math.PI,0),withAlpha(faint,.65));
        for(let i=0;i<=36;i++) {
            const a=i*Math.PI/36,p=chartPoint(g,1.03,a),q=chartPoint(g,i%6?1.037:1.05,a);
            gr.DrawLine(...p,...q,HAIR,withAlpha(C["fg-soft"],i%6 ? .18 : .40));
        }
        gr.DrawLine(g.cx-g.rx-dp(8),g.cy+dp(3),g.cx+g.rx+dp(8),g.cy+dp(3),HAIR,withAlpha(faint,.5));
        if(g.w>dp(850) && g.h>dp(320))for(let i=0;i<g.rows.length;i++)label(gr,g.rows[i].label,{size:7,weight:500,track:.08,colour:C["text-muted"],bg:C.bg},g.x+dp(5),g.y+dp(5+i*17));
    }
    for(const item of g.sections) {
        chartPanel(gr,item);
        chartPath(gr,item.polygon,withAlpha(C["line-dim"]||C.fg,.56),HAIR,true);
        chartPath(gr,item.rail,withAlpha(C.fg,.10),HAIR);
        chartLabel(gr,g,item,C["fg-soft"]);
    }
    if(!g.compact) {
        const y=g.cy+dp(8);
        gr.DrawLine(g.cx-dp(9),y+dp(1),g.cx+dp(3),y-dp(9),HAIR,C["fg-soft"]);
        gr.DrawLine(g.cx+dp(9),y+dp(1),g.cx-dp(3),y-dp(9),HAIR,C["fg-soft"]);
        label(gr,"CONDUCTOR",{size:7,weight:500,track:.10,colour:C["text-muted"],bg:C.bg},g.cx,y+dp(8),1);
    }
}
function chartDrawBaseCached(gr,g) {
    // Same bitmap primitives used by RhinE text/cards. Keep exactly one base image.
    const bw=Math.ceil(g.x+g.w),bh=Math.ceil(g.y+g.h),bytes=bw*bh*4;
    if(typeof d2d==="undefined" || bytes>16*1024*1024 || bw<1 || bh<1) {
        OrchestraChart.base=null;OrchestraChart.cacheBytes=0;chartDrawBase(gr,g);return;
    }
    const key=[g.key,C.bg,C.panel,C.well,C.fg,C["fg-soft"],C["line-dim"],C["line-faint"],C["text-muted"],typeof FONT_FAMILY==="undefined"?"":FONT_FAMILY].join("|");
    if(OrchestraChart.failedBase===key){chartDrawBase(gr,g);return;}
    if(!OrchestraChart.base || OrchestraChart.base.key!==key) {
        try {
            const img=d2d.CreateImage(bw,bh),gg=img.GetGraphics();
            try {gg.FillSolidRect(0,0,bw,bh,C.bg);chartDrawBase(gg,g);}finally{img.ReleaseGraphics(gg);}
            OrchestraChart.base={key,img};OrchestraChart.cacheBytes=bytes;OrchestraChart.cacheBuilds++;
        } catch(e) {
            OrchestraChart.failedBase=key;OrchestraChart.base=null;OrchestraChart.cacheBytes=0;
            console.log("Classical chart: direct vector rendering: "+e);chartDrawBase(gr,g);return;
        }
    }
    gr.DrawImage(OrchestraChart.base.img,g.x,g.y,g.w,g.h,g.x,g.y,g.w,g.h);
}
// Timing comes from merged score activity intervals, never inferred note attacks.
const CHART_MOTION={attack:.18,release:.42,scan:.32};
function chartSmooth(t) {t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);}
function chartTimelineWindows(activity) {
    if(typeof ClassicalTimeline==="undefined" || !ClassicalTimeline.data || !activity)return null;
    const d=ClassicalTimeline.data;
    if((activity.source==="test" && d.mode==="test") ||
       (["score_sync","score_unreviewed"].includes(activity.source) && d.mode==="score_aligned"))return d.groups;
    return null;
}
function chartSectionState(id,activity,time,playing,reduce,selected,hot,intervals=null,motion=CHART_MOTION) {
    const valid=activity && ["test","score_sync","score_unreviewed"].includes(activity.source);
    const active=!!(playing && valid && Array.isArray(activity.sections) && activity.sections.includes(id));
    let phase=active?"sustain":"inactive",amount=active?1:0,age=Infinity,releaseAt=NaN;
    if(playing && valid && !reduce && Number.isFinite(time) && Array.isArray(intervals) && intervals.length) {
        let lo=0,hi=intervals.length;
        while(lo<hi){const mid=(lo+hi)>>>1;if(intervals[mid][0]<=time)lo=mid+1;else hi=mid;}
        const index=lo-1,current=index>=0 && time<intervals[index][1]?intervals[index]:null;
        if(active && current){age=time-current[0];amount=chartSmooth(age/motion.attack);phase=age<motion.attack?"attack":"sustain";}
        let tail=0;
        for(let i=current?index-1:index,n=0;i>=0 && n<32;i--,n++) {
            const v=intervals[i],since=time-v[1];
            if(since>motion.release)break;
            if(since>=0) {
                const value=chartSmooth((v[1]-v[0])/motion.attack)*Math.pow(1-since/motion.release,2);
                if(value>tail){tail=value;releaseAt=v[1];}
            }
        }
        amount=Math.max(amount,tail);
        if(!active && tail>.0001)phase="release";
    }
    let seed=0;for(let i=0;i<id.length;i++)seed=(seed*31+id.charCodeAt(i))>>>0;
    const pulseTime=active?time:phase==="release"?releaseAt:NaN;
    const pulse=!reduce && Number.isFinite(pulseTime)? .5+.5*Math.sin(pulseTime*2*Math.PI/(motion.sustainPeriod||3.6)+(seed%1000)/1000*2*Math.PI):0;
    const sweep=active && !reduce && age<motion.scan?Math.max(0,age/motion.scan):-1;
    return {active,phase,amount,pulse,sweep,age,selected:selected===id,hot:hot===id,hovered:hot===id};
}
function chartDrawSweep(gr,path,progress,alpha,width) {
    if(progress<0||alpha<=0)return;
    const count=path.length/2-1;
    for(let i=0;i<count;i++) {
        const distance=Math.abs((i+.5)/count-progress),weight=Math.max(0,1-distance/.18);
        if(weight>0)gr.DrawLine(path[i*2],path[i*2+1],path[i*2+2],path[i*2+3],width,withAlpha(C.accent,alpha*weight));
    }
}
function chartDrawState(gr,g,item,state) {
    if(state.amount>.0001) {
        const amount=state.amount;
        chartPanel(gr,item,amount*(.80+.08*state.pulse));
        for(let i=0;i<3;i++)chartPath(gr,item.glowPaths[i],withAlpha(C.accent,amount*([.045,.11,.53+.065*state.pulse][i])),item.glowWidths[i],true);
        const textColour=chartMix(C["fg-soft"],C.fg,amount);
        chartLabel(gr,g,item,textColour,true);
        if(item.showIcon)for(const p of item.iconPaths)chartPath(gr,p,chartMix(C["fg-soft"],C.accent,amount*.9),Math.max(HAIR,dp(1.1)));
        chartDrawSweep(gr,item.rail,state.sweep,.34*amount*Math.sin(Math.max(0,state.sweep)*Math.PI),Math.max(HAIR,dp(1.5)));
    }
    if(state.hot || state.selected) {
        chartPath(gr,item.glowPaths[2],withAlpha(C.fg,state.selected ? .76 : .42),HAIR,true);
        if(state.amount<=.0001)chartLabel(gr,g,item,C.fg);
        if(state.selected && item.presentation && item.presentation.text) {
            const r=item.presentation.labelRect;
            gr.FillSolidRect(r[0]+r[2]/2-dp(6),r[1]+r[3]-HAIR,dp(12),HAIR,C.fg);
        }
    }
}
function chartDrawAmbient(gr,g,level,reduce) {
    if(g.compact)return;
    const v=!reduce&&Number.isFinite(level)?Math.max(0,Math.min(1,level)):0;
    if(!g.ambient)g.ambient=chartArc(g,1.055,Math.PI,0);
    chartPath(gr,g.ambient,withAlpha(C.accent,.018+.055*v),Math.max(HAIR,dp(2)));
}
function chartDrawActivity(gr,g,activity,options) {
    const windows=options.windows||chartTimelineWindows(activity);
    for(const item of g.sections)chartDrawState(gr,g,item,chartSectionState(item.s.id,activity,options.time,options.playing,options.reduce,options.selected,options.hot,windows && windows.get(item.s.id)));
    if(typeof listeningFocusOverlay==="function")listeningFocusOverlay(gr,g);
}
