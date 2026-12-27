"use strict";
// Opaque instrument surfaces. Geometry and material caches never depend on recording time.
const ListeningDevice={materials:new Map(),builds:0,palette:null,paletteKey:""};
function deviceMix(a,b,t){
    const channel=n=>Math.round(((a>>>n)&255)*(1-t)+((b>>>n)&255)*t);
    return (0xff000000|(channel(16)<<16)|(channel(8)<<8)|channel(0))>>>0;
}
function devicePalette(){
    const light=typeof MODE!=="undefined"?MODE==="light":((C.bg>>>16)&255)>150;
    const key=[light,C.bg,C.fg,C.accent].join(":");
    if(ListeningDevice.paletteKey!==key){
        // Reuse HEARTH's brown materials, tempered with ARCHIVE's neutral metal.
        // Accent is reserved for state signals, never mixed into the whole enclosure.
        const token=(scheme,mode,name,fallback)=>typeof TOKENS!=="undefined"&&TOKENS.schemes[scheme]
            ?(0xff000000|parseInt(TOKENS.schemes[scheme][mode][name].slice(1),16))>>>0:fallback;
        const a=(name,fallback)=>token("archive",light?"light":"dark",name,fallback);
        const b=(name,fallback)=>token("hearth","dark",name,fallback);
        const screen=light?a("panel",0xfff4f3ee):deviceMix(b("well",0xff1b120b),a("well",0xff121212),.55);
        ListeningDevice.palette={light,
            shell:light?a("case",0xffe4e2da):deviceMix(b("line-faint",0xff41372e),a("case-hi",0xff2b2b29),.45),
            face:light?a("bg",0xffeeede7):deviceMix(b("case-hi",0xff332921),a("case",0xff1b1b1a),.35),
            screen,ink:light?a("text-muted",0xff63665d):deviceMix(a("fg-soft",0xffbbb9b4),b("fg-soft",0xffcdb497),.2),
            fg:light?a("fg",0xff252821):deviceMix(a("fg",0xfff2f0ea),b("fg",0xfff5e6d0),.2),
            muted:light?a("text-muted",0xff63665d):a("fg-soft",0xffbbb9b4),
            edge:0xff955317,rimHigh:deviceMix(0xff955317,light?0xfffaf9f4:0xfff2f0ea,light?.32:.2),
            low:light?a("line-faint",0xffcacac3):deviceMix(b("bg",0xff140b05),a("bg",0xff0b0b0b),.6),
            high:light?a("panel-hi",0xfffaf9f4):deviceMix(b("mark",0xff8f8374),a("mark",0xff8a8984),.65),
            key:light?a("well",0xffe3e2db):deviceMix(b("line-faint",0xff41372e),a("line-faint",0xff393938),.6),
            accent:C.accent,selected:deviceMix(screen,C.accent,light?.12:.16)};
        ListeningDevice.paletteKey=key;
    }
    return ListeningDevice.palette;
}
function devicePolygon(x,y,w,h,cut){
    const k=Math.max(0,Math.min(cut,w/3,h/3));
    return [x+k,y,x+w-k,y,x+w,y+k,x+w,y+h-k,x+w-k,y+h,x+k,y+h,x,y+h-k,x,y+k];
}
function devicePlate(gr,r,color,cut=dp(3),alpha=ListeningView.alpha){
    if(r.w>0&&r.h>0)gr.FillPolygon(withAlpha(color,alpha),0,devicePolygon(r.x,r.y,r.w,r.h,cut));
}
function deviceInset(r,n){return {x:r.x+n,y:r.y+n,w:Math.max(1,r.w-2*n),h:Math.max(1,r.h-2*n)};}
function deviceMaterialPaint(gr,w,h,role){
    const p=devicePalette(),r={x:0,y:0,w,h},cut=role==="shell"?dp(8):dp(2);
    devicePlate(gr,r,p.low,cut,1);devicePlate(gr,deviceInset(r,dp(1)),p.edge,cut,1);
    devicePlate(gr,deviceInset(r,dp(2)),p.rimHigh,cut,1);devicePlate(gr,deviceInset(r,dp(3)),role==="screen"?p.screen:p.shell,cut,1);
    const pad=role==="shell"?dp(7):dp(4),area=deviceInset(r,pad);
    if(role!=="screen"){
        // Deterministic horizontal brushing; fixed once per size/theme, never animated noise.
        for(let yy=area.y;yy<area.y+area.h;yy+=Math.max(1,dp(2))){
            const tone=deviceMix(p.shell,yy<h*.3?p.high:p.low,.035+((Math.round(yy)*17)%11)/500);
            gr.FillSolidRect(area.x,yy,area.w,Math.max(1,dp(.5)),tone);
        }
        gr.FillSolidRect(area.x,area.y,area.w,HAIR,p.rimHigh);
        gr.FillSolidRect(area.x,area.y+area.h-HAIR,area.w,HAIR,p.low);
    }else{
        gr.FillSolidRect(area.x,area.y,area.w,dp(2),deviceMix(p.screen,p.low,.3));
        gr.FillSolidRect(area.x,area.y,dp(2),area.h,deviceMix(p.screen,p.low,.3));
        gr.FillSolidRect(area.x,area.y+area.h-HAIR,area.w,HAIR,deviceMix(p.screen,p.rimHigh,.25));
    }
}
function deviceMaterial(gr,role,r,slot=role){
    const p=devicePalette(),key=[role,Math.ceil(r.w),Math.ceil(r.h),dp(1),ListeningDevice.paletteKey].join(":");
    let cached=ListeningDevice.materials.get(slot);
    if(!cached||cached.key!==key){
        try{
            if(r.w*r.h*4>16*1024*1024)throw Error("material budget");
            const img=d2d.CreateImage(Math.ceil(r.w),Math.ceil(r.h)),g=img.GetGraphics();
            try{deviceMaterialPaint(g,Math.ceil(r.w),Math.ceil(r.h),role);}finally{img.ReleaseGraphics(g);}
            cached={key,img};ListeningDevice.builds++;
        }catch(e){cached={key,img:null};}
        ListeningDevice.materials.set(slot,cached);
    }
    if(role==="shell")for(let i=3;i>=1;i--)devicePlate(gr,{x:r.x-dp(i),y:r.y+dp(i),w:r.w+dp(2*i),h:r.h+dp(i)},0xff000000,dp(10),ListeningView.alpha*.055);
    if(cached.img)gr.DrawImage(cached.img,r.x,r.y,r.w,r.h,0,0,cached.img.Width,cached.img.Height,0,Math.round(ListeningView.alpha*255));
    else {devicePlate(gr,r,p.edge,dp(6));devicePlate(gr,deviceInset(r,dp(2)),role==="screen"?p.screen:p.shell,dp(5));}
}
function deviceWell(gr,r){
    const p=devicePalette();devicePlate(gr,r,deviceMix(p.edge,p.low,.5),dp(2));devicePlate(gr,deviceInset(r,HAIR),p.face,dp(1));
    gr.FillSolidRect(r.x+1,r.y+r.h-HAIR,r.w-2,HAIR,withAlpha(p.rimHigh,ListeningView.alpha*.4));
}
function deviceControlDraw(gr,a,title,options={}){
    const p=devicePalette(),s=listeningControlState(listeningControlKey(a)),enabled=listeningControlEnabled(a),now=performance.now();
    listeningTransitionTo(s.on,options.on?1:0,120,now);
    const hot=enabled?s.hover.value:0,down=enabled?Math.max(s.press.value,options.on?.65:0):0,on=s.on.value,alpha=ListeningView.alpha;
    const lit=options.playing?1:on,success=options.success||0;
    const inset=dp(2),body=deviceInset(a,inset),top=deviceMix(p.key,p.high,.14+hot*.1),base=deviceMix(top,p.low,down*.2);
    if(!options.subtle||hot||down){
        devicePlate(gr,a,p.low,dp(3));devicePlate(gr,deviceInset(a,HAIR),hot||lit?p.edge:deviceMix(p.edge,p.low,.35),dp(2));
        devicePlate(gr,body,options.playing?deviceMix(p.key,p.accent,.72):base,dp(1));
        gr.FillSolidRect(body.x,body.y,body.w,HAIR,withAlpha(down>.1?p.low:p.rimHigh,alpha*.65));
        gr.FillSolidRect(body.x,body.y+body.h-HAIR,body.w,HAIR,withAlpha(down>.1?p.rimHigh:p.low,alpha*.65));
    }
    const color=options.playing?deviceMix(p.fg,p.light?0xff102018:0xff101712,.85):enabled?p.fg:p.muted;
    const textY=a.y+(a.h-dp(20*listeningScale()))/2+dp(1)*down-(options.slot?dp(2):0);
    if(a.id==="listening-scroll"){
        const cx=a.x+a.w/2,cy=a.y+a.h/2,k=Math.min(dp(3),a.w/3),dir=a.data.id==="up"?-1:1;
        gr.FillPolygon(withAlpha(color,alpha),0,[cx-k,cy-dir*k/2,cx+k,cy-dir*k/2,cx,cy+dir*k]);
    }else listeningText(gr,title,a.x+dp(4),textY,a.w-dp(8),color,1);
    if(options.slot){
        const cy=a.y+a.h-dp(5),cw=Math.min(dp(9),a.w/4),cx=a.x+(a.w-cw)/2;
        gr.FillSolidRect(cx,cy,cw,dp(2),withAlpha(options.saved?p.accent:p.low,alpha));
        if(!options.saved)hallLightingBox(gr,cx,cy,cw,dp(2),withAlpha(p.edge,alpha*.6));
        if(options.playing){
            const ix=a.x+a.w-dp(9),iy=a.y+dp(5);
            if(options.paused){gr.FillSolidRect(ix,iy,dp(1),dp(5),color);gr.FillSolidRect(ix+dp(3),iy,dp(1),dp(5),color);}
            else gr.FillPolygon(color,0,[ix,iy,ix,iy+dp(5),ix+dp(4),iy+dp(2.5)]);
        }
        if(options.target)hallLightingBox(gr,a.x+dp(4),a.y+dp(4),a.w-dp(8),a.h-dp(8),withAlpha(p.accent,alpha*.8));
    }else if(on)gr.FillSolidRect(a.x+dp(5),a.y+a.h/2-dp(2),dp(3),dp(4),withAlpha(p.accent,alpha*on));
    if(success)hallLightingBox(gr,body.x,body.y,body.w,body.h,withAlpha(p.accent,success*alpha));
}
function deviceHandleDraw(gr,tag,x,y,h,active){
    const p=devicePalette(),hot=ListeningAppearance.hot==="segment-"+tag.toLowerCase()+":"||active;
    gr.FillSolidRect(x-HAIR,y,Math.max(HAIR,dp(2)),h,withAlpha(p.accent,ListeningView.alpha));
    const r={x:x-dp(4),y:y+dp(3),w:dp(8),h:Math.max(dp(8),h-dp(6))};
    devicePlate(gr,r,p.low,dp(1));devicePlate(gr,deviceInset(r,HAIR),hot?p.high:p.edge,dp(1));
    for(let n=1;n<=3;n++)gr.FillSolidRect(r.x+dp(2),r.y+r.h/2-dp(5)+dp(n*2),dp(4),HAIR,withAlpha(p.low,ListeningView.alpha));
}
function deviceEventDraw(gr,x,y,w,h,on){
    const p=devicePalette(),a=ListeningView.alpha,color=on?deviceMix(p.ink,p.accent,.82):p.ink;
    gr.FillSolidRect(x,y,w,h,withAlpha(color,a));
    if(w>=dp(4)){
        gr.FillSolidRect(x,y,w,HAIR,withAlpha(deviceMix(color,p.high,.45),a));
        gr.FillSolidRect(x,y+h-HAIR,w,HAIR,withAlpha(deviceMix(color,p.low,.35),a));
        if(on&&!p.light)gr.FillSolidRect(x,y+h*.4,w,HAIR,withAlpha(p.high,a*.27));
    }
}
// The sole source of geometry for both painting and hit registration.
function listeningDeviceLayout(frame,rowCount,progress=1){
    const scale=listeningScale(),u=n=>dp(n*scale),pad=dp(10),w=Math.max(1,Math.min(frame.traceW,W-frame.m*2)),x=(W-w)/2;
    const innerW=w-2*pad,narrow=innerW<u(600),headerH=u(36),consoleH=u(narrow?74:40),rulerH=u(54),footerH=u(narrow?58:34),rowH=u(26);
    const top=dp(96),bottom=frame.traceY-dp(24),fixed=2*pad+headerH+consoleH+rulerH+footerH+dp(8);
    const count=Math.max(0,Math.min(8,rowCount,Math.floor((bottom-top-fixed)/rowH)));
    const h=fixed+Math.max(1,count)*rowH,y=bottom-h+(1-progress)*dp(14);
    const region=(xx,yy,ww,hh)=>({x:xx,y:yy,w:ww,h:hh});
    const head=region(x+pad,y+pad,innerW,headerH),consoleRect=region(head.x,head.y+head.h,innerW,consoleH);
    const screen=region(head.x,consoleRect.y+consoleH+dp(4),innerW,rulerH+count*rowH);
    const nameW=Math.min(u(136),innerW*.26),scrollW=u(17),left=screen.x+nameW,right=screen.x+screen.w-scrollW-dp(5),trackW=Math.max(1,right-left);
    const footer=region(head.x,screen.y+screen.h+dp(4),innerW,footerH);
    const memory=region(consoleRect.x+u(8),consoleRect.y+u(4),narrow?consoleRect.w-u(16):consoleRect.w*.43-u(12),u(32));
    const actions=region(narrow?memory.x:consoleRect.x+consoleRect.w*.46,narrow?memory.y+u(34):memory.y,narrow?memory.w:consoleRect.w*.54-u(8),u(28));
    // Confirmation temporarily replaces the operation keys; no permanently empty row.
    const confirm={...actions};
    const band=region(left,screen.y+u(22),trackW,u(16)),readout=region(left,screen.y+u(38),trackW,u(16));
    const abLabel=region(screen.x+u(4),band.y,nameW-u(8),band.h+readout.h);
    const rows=region(left,screen.y+rulerH,trackW,count*rowH),navW=Math.min(u(176),innerW-u(16));
    const nav=region(footer.x+footer.w-navW-u(6),footer.y+u(narrow?29:5),navW,u(24));
    const status=region(footer.x+u(8),footer.y+u(5),narrow?footer.w-u(16):footer.w-navW-u(26),u(22));
    return {x,y,w,h,count,narrow,scale,pad,rowH,head,console:consoleRect,memory,actions,confirm,screen,band,readout,abLabel,rows,footer,nav,status,left,right,trackW,nameW,
        close:region(head.x+head.w-u(26),head.y+u(5),u(22),u(22))};
}
