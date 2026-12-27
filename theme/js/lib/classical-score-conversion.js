"use strict";
// The catalogue belongs to the PDF, never to the current recording.
const ScoreConversion={items:[],selected:new Set(),queue:new Set(),installed:false,busy:false,job:null,paused:false,
    waiting:false,watch:0,active:"",batch:[],detail:"",ratio:0,message:"",review:null,preview:null,serial:0,detailId:"",listOffset:0};

// Only new imports/downloads opt in. Loading history, changing metadata and browsing never enqueue work.
function conversionEnqueue(tasks){
    if(!ScoreAcquire.settings?.auto_recognize)return;
    for(const task of tasks){
        if(task.status==="ready"&&task.asset?.hash)ScoreConversion.queue.add(task.asset.hash);
    }
    conversionDrain();
}
function conversionRestore(){
    if(ScoreConversion.busy||!ScoreAcquire.settings?.auto_recognize)return;
    conversionJob("state",{},result=>{
        for(const row of result.items)if(row.automatic)ScoreConversion.queue.add(row.id);
        conversionList(result);
    });
}
function conversionDrain(result=null){
    const c=ScoreConversion;
    if(c.busy)return;
    if(!ScoreAcquire.settings?.auto_recognize){c.queue.clear();c.waiting=false;return;}
    if(!c.queue.size){c.waiting=false;return;}
    if(!result){
        if(!c.waiting)conversionJob("state",{},conversionList);
        return;
    }
    const ids=result.items.filter(r=>c.queue.has(r.id)&&r.status==="pending").map(r=>r.id);
    c.waiting=!!ids.length&&!result.installed;
    // A transfer can finish while the catalogue snapshot is in flight.
    const present=new Set(result.items.map(r=>r.id));
    c.queue=new Set([...c.queue].filter(id=>!present.has(id)));
    if(c.waiting)for(const id of ids)c.queue.add(id);
    if(!ids.length)return;
    if(c.waiting){
        c.message=ids.length+" 份总谱等待安装识谱组件 · 安装后自动继续";
        return;
    }
    c.message="正在后台识谱";
    conversionJob("run",{ids,assist:false,automatic:true},conversionList);
}
function conversionWatchInstall(){
    const c=ScoreConversion;
    if(c.watch)return;
    let remaining=180;
    c.watch=window.SetInterval(()=>{
        if(c.installed||!remaining--){
            window.ClearInterval(c.watch);c.watch=0;return;
        }
        if(!c.busy)conversionJob("state",{},conversionList);
    },10000);
}
function conversionCurrent(){
    const identity=scoreRecording()?.identity;
    if(!identity)return "";
    const binding=ScoreHost.bindings.find(b=>b.identity===identity);
    if(binding?.document_id)return binding.document_id;
    return !ScoreView.browsing&&ScoreView.data?.recording.identity===identity?ScoreView.data.document_id:"";
}
function conversionFollow(id){
    if(id!==conversionCurrent())return;
    const loaded=!ScoreView.browsing&&ScoreView.data?.document_id===id;
    ScoreFollow.wanted=true;
    scoreAction("acq:close");
    if(loaded&&ScoreView.data?.document_id===id&&!ScoreView.follow)scoreFollowToggle();
    else if(!ScoreView.data)scoreLoadBound();
}
function conversionProgress(values,p){
    const c=ScoreConversion;
    const batch=String(p.stage).match(/^(\d+)\/\d+ · /);
    const pos=batch?Number(batch[1])-1:0;
    const row=c.items.find(r=>r.id===values.ids[pos]);
    if(!row)return;
    c.active=row.id;
    c.detail=p.stage.slice(batch?batch[0].length:0);
    c.ratio=p.total>1?Math.max(0,Math.min(1,p.current/p.total)):0;
    if(c.ratio)c.detail+="  ·  "+p.current+" / "+p.total;
}

function conversionJob(action,values,done){
    const c=ScoreConversion;
    const snapshot=action==="state"?new Set(c.queue):null;
    c.busy=true;
    const id=scoreJob("convert-"+action,values,r=>{
        c.busy=false;
        if(action==="run"){c.job=null;c.paused=false;c.active="";c.batch=[];}
        if(r.ok){
            if((action==="run"&&!r.result.cancelled&&values.ids.includes(ScoreView.data?.document_id))||
               (action==="ranges"&&values.id===ScoreView.data?.document_id&&values.ranges!==undefined)){
                scoreFollowPause(true);ScoreFollow.wanted=false;
            }
            done(r.result);
            if(r.result.paused)c.queue.clear();
            else if(snapshot){
                const added=[...c.queue].some(key=>!snapshot.has(key));
                conversionDrain(r.result);
                if(added&&!c.busy&&!c.waiting&&c.queue.size)conversionDrain();
            }else conversionDrain();
            if(action==="run"&&!r.result.paused&&!r.result.cancelled){
                const current=conversionCurrent();
                const finished=r.result.items.find(row=>row.id===current&&values.ids.includes(row.id));
                if(finished){
                    ScoreFollow.hallStatus="";
                    if(typeof STATE!=="undefined"&&STATE.view==="signal")scoreFollowHall();
                    if(!r.result.vision&&["ready","review"].includes(finished.status)&&finished.movements)c.message="已可跟随当前录音 · 可随时核对疑点";
                }
            }
        }else{
            c.message=r.error||"识谱中断，可重新开始";
        }
        scoreWake();
    });
    if(!id){c.busy=false;c.message="无法启动识谱任务，请检查总谱运行环境";return;}
    if(action==="run"){
        c.job=id;c.batch=values.ids;c.active=values.ids[0];c.detail="正在准备识谱";c.ratio=0;
    }
    ScoreHost.jobs.get(id).progress=p=>{
        if(action==="run"&&!c.paused)conversionProgress(values,p);
        if(!c.paused)c.message=p.stage+(p.total>1?"  "+p.current+" / "+p.total:"");
        if(ScoreAcquire.visible&&ScoreAcquire.conversion)scoreWake();
    };
}

function conversionList(result){
    const c=ScoreConversion;
    c.installed=result.installed;c.items=result.items;
    if(c.watch&&c.installed){window.ClearInterval(c.watch);c.watch=0;}
    c.selected=new Set([...c.selected].filter(id=>c.items.some(t=>t.id===id&&!["ready","review"].includes(t.status))));
    c.message=!c.installed?"安装本地识谱组件后点击「刷新列表」，阅读和下载可直接使用":result.paused?"已暂停 · 重新开始时复用已完成页":
        ScoreAcquire.settings?.auto_recognize?"已开启自动识谱 · 可在 API 设置中启用乐章标题核对":"勾选总谱后，可选择本地识谱或 API 辅助识谱";
    if(result.cancelled)c.message="已取消本批 API 辅助，未发送谱面";
    if(result.vision){
        const v=result.vision;
        c.message=(result.paused?"已暂停 · ":"")+v.model+" · 请求 "+v.requests+"/"+v.limit+" · 复用 "+v.reused+
            (v.error?" · "+v.error:v.requests>=v.limit?" · 已达上限，余下使用本地结果":" · 已报告用量 "+v.tokens+" tokens");
    }
}

function conversionShow(locate=""){
    const c=ScoreConversion;
    acquireShow();ScoreAcquire.conversion=true;
    c.serial++;c.review=null;c.preview=null;c.listOffset=0;
    if(!c.busy)conversionJob("state",{},result=>{
        conversionList(result);
        if(!ScoreAcquire.visible||!ScoreAcquire.conversion||!locate||locate!==ScoreView.data?.document_id)return;
        const index=c.items.findIndex(t=>t.id===locate);
        if(index>=0){
            ScoreAcquire.offset=index;
            const row=c.items[index];
            c.selected=new Set(conversionPending(row)?[row.id]:[]);
            if(row.status==="ranges"||ScoreFollow.hallStatus==="ranges")c.message="录音乐章与页段不一致 · 请确认乐章或选择 API 辅助识谱";
            else if(c.installed&&conversionPending(row))c.message="已选中当前总谱 · 识谱完成后即可跟随";
        }
        else c.message="请先点击「当前 PDF 入库」，再选择识谱方式";
    });
}

function conversionDetails(id,index=-1,token=null){
    const c=ScoreConversion,serial=++c.serial;
    c.detailId=id;
    conversionJob(token?"mark":"detail",{id,index,token},detail=>{
        if(c.serial!==serial)return;
        c.review=detail;c.preview=null;ScoreAcquire.offset=0;
        c.message="核对记录仅保存在本机 · 不写入播放时间轴";
        d2d.LoadImageAsyncV2(0,detail.preview).then(image=>{
            if(c.serial===serial){c.preview=image;scoreWake();}
        },()=>{if(c.serial===serial){c.preview=false;c.message="原谱图像载入失败，可返回重试";scoreWake();}});
    });
}

function conversionRanges(id){
    conversionJob("scan",{id,preview:true,light:((C.bg>>>16)&255)>150},result=>{
        if(!result.choice)return;
        conversionJob("ranges",{id,...result.choice},catalogue=>{
            conversionList(catalogue);
            conversionJob("run",{ids:[id],assist:false},conversionList);
        });
    });
}

function conversionAction(value){
    const c=ScoreConversion,a=ScoreAcquire,[id,arg]=value.split(":"),d=c.review;
    const row=c.items.find(r=>r.id===arg);
    if(id==="close"){a.visible=false;scoreCancelGesture();}
    else if(id==="follow"&&row)conversionFollow(arg);
    else if(id==="pause"&&c.job&&!c.paused){
        utils.WriteTextFile(scoreRoot()+"jobs\\"+c.job+".pause","pause",false);
        c.paused=true;c.message="正在保存进度，将在当前页处理后暂停";
    }else if(id==="open"&&row){
        try{new ActiveXObject("Shell.Application").Explore(row.path);}
        catch(e){c.message=row.path;}
    }else if(!c.busy){
        if(id==="back"){c.serial++;c.review=null;c.preview=null;a.offset=c.listOffset;conversionJob("state",{},conversionList);}
        else if(id==="review"&&row){c.listOffset=a.offset;conversionDetails(row.id);}
        else if(id==="mark"&&d)conversionDetails(c.detailId,d.index,d.token);
        else if((id==="prev"||id==="next")&&d)conversionDetails(c.detailId,d.index+(id==="prev"?-1:1));
        else if(id==="ranges"&&row)conversionRanges(row.id);
        else if(id==="refresh")conversionJob("state",{},conversionList);
        else if(id==="install"&&!c.installed){
            const installer=ScoreHost.config?.recognition_setup;
            if(installer&&utils.IsFile(installer)){
                try{new ActiveXObject("WScript.Shell").Run(scoreQuote(installer),1,false);conversionWatchInstall();c.message="正在等待安装完成 · 安装完成后自动刷新";}
                catch(e){c.message="请手动运行识谱安装程序 "+installer;}
            }else c.message="请从完整安装包重新安装总谱组件";
        }
        else if(id==="toggle"&&row&&row.status!=="running"){
            if(c.selected.has(arg))c.selected.delete(arg);else c.selected.add(arg);
        }else if(id==="all"){
            const rows=c.items.filter(conversionPending),clear=rows.every(t=>c.selected.has(t.id));
            for(const t of rows)if(clear)c.selected.delete(t.id);else c.selected.add(t.id);
        }else if((id==="run"||id==="assist")&&c.installed&&c.selected.size){
            const ids=[...c.selected]; // additions during this batch wait for the next click
            c.paused=false;c.message=id==="assist"?"请在本机窗口确认模型和请求上限":"正在核对所选 PDF";
            conversionJob("run",{ids,assist:id==="assist"},conversionList);
        }else if(id==="retry"&&row&&c.installed){
            c.message="正在重新识别，旧结果保留";
            conversionJob("run",{ids:[arg],force:true},conversionList);
        }
    }
    scoreWake();
}

function conversionPending(t){return !["ready","review","running"].includes(t.status);}
function conversionBar(gr,l){
    const c=ScoreConversion,d=c.review,p=scorePalette(),u=scoreUnit;
    const x=l.m,w=l.w,y=l.viewport.y+u(l.short?0:6),gap=u(6);
    const pending=c.items.filter(conversionPending),all=pending.length&&pending.every(t=>c.selected.has(t.id));
    const controls=d?[["back","返回列表",!c.busy],["prev","上一处",!c.busy&&d.index>0],
        ["next","下一处",!c.busy&&d.index+1<d.count],["mark",d.checked?"撤销核对":"记为已核对",!c.busy]]:
        !c.installed&&ScoreHost.config?.recognition_setup?[["install","安装识谱组件",!c.busy],["refresh","刷新列表",!c.busy]]:
        [["all",all?"取消全选":"全选待识别",!c.busy&&!!pending.length],["run",c.job?"识谱中":"本地识谱",!c.busy&&c.installed&&c.selected.size>0],
         ["assist","API 辅助识谱",!c.busy&&c.installed&&c.selected.size>0],
         ...(c.job?[["pause","暂停",!c.paused]]:[]),["refresh","刷新列表",!c.busy]];
    if(!d&&c.items.length&&ScoreView.data&&!ScoreView.browsing&&!c.items.some(r=>r.id===ScoreView.data.document_id))
        controls.unshift(["copy-current","当前 PDF 入库",!c.busy&&!ScoreAcquire.busy]);
    const cols=Math.min(controls.length,Math.max(1,Math.floor((w+gap)/u(92))));
    const inline=w>=u(208+108*controls.length),bw=inline?u(102):Math.min(u(124),(w+gap)/cols-gap);
    const left=inline?x+w-controls.length*(bw+gap)+gap:x,by=inline?y:y+u(28);
    const title=d?"疑点 "+(d.index+1)+" / "+d.count+"   ·   剩余 "+d.remaining+" 处":
        "共 "+c.items.length+" 份总谱   /   已选 "+c.selected.size+" 份";
    scoreLabel(gr,title,x,y,inline?left-x-gap:w,u(28),11,600,c.selected.size&&!d?p.emphasis:p.fg);
    controls.forEach(([id,label,enable],i)=>{
        const r={x:left+i%cols*(bw+gap),y:by+Math.floor(i/cols)*u(34),w:bw,h:u(28)};
        const primary=["run","install"].includes(id)||id==="mark"&&!d.checked;
        scoreButton(gr,id==="copy-current"?id:"convert:"+id,label,r,false,enable,primary?"primary":id==="all"?"plain":"outline");
    });
    const top=by+u(34)*Math.ceil(controls.length/cols)+u(5);
    scoreLine(gr,x,top-u(3),w,true);
    return top;
}
function conversionDraw(gr,l){
    const c=ScoreConversion,a=ScoreAcquire,d=c.review,p=scorePalette(),u=scoreUnit;
    const x=l.m,w=l.w,top=conversionBar(gr,l),foot=H-l.bottom-u(l.short?31:37),height=foot-top;
    if(height<u(100)){
        a.limit=0;scoreText(gr,"请增大窗口以显示总谱列表",x,top,w,p.muted);
    }
    else if(d){
        scoreText(gr,"第 "+d.issue.page+" 页   /   "+(d.checked?"已核对":"待核对")+"   ·   "+d.issue.reason,x,top,w,p.emphasis);
        const left=w>=u(500)?w*.49:w,ih=w>=u(500)?height-u(30):Math.max(0,(height-u(30))*.48);
        if(c.preview){
            const img=c.preview,scale=Math.min(left/img.Width,ih/img.Height);
            gr.DrawImage(img,x+(left-img.Width*scale)/2,top+u(26),img.Width*scale,img.Height*scale,0,0,img.Width,img.Height);
        }else scoreLabel(gr,c.preview===false?"预览载入失败":"正在载入原谱…",x,top+u(26),left,ih,11,500,p.muted,true);
        const right=w>=u(500)?x+left+u(12):x,ty=top+u(26)+(w>=u(500)?0:ih+u(6));
        const lines=[...d.description,...d.notes],count=Math.max(1,Math.floor((foot-ty)/u(22)));
        const body=scoreListWindow(gr,"review",right,ty,w+x-right,foot-ty,lines.length,count);
        lines.slice(a.offset,a.offset+count).forEach((s,i)=>scoreText(gr,s,right,ty+u(22*i),body,i+a.offset<d.description.length?p.fg:p.muted));
        if(a.limit)scoreListPager(gr,l,foot,lines.length);
    }else{
        const currentId=conversionCurrent();
        const small=w<u(650),rowH=u(small?96:70),count=Math.max(1,Math.floor(height/rowH));
        const usable=scoreListWindow(gr,"recognition",x,top,w,height,c.items.length,count);
        if(!c.items.length){
            scoreLabel(gr,c.busy?"正在读取总谱库":"还没有待识别的总谱",x,top+height*.36,w,u(30),14,600,p.muted,true);
            if(!c.busy){
                const add=!!ScoreView.data&&!ScoreView.browsing;
                scoreButton(gr,add?"copy-current":"sources",add?"当前 PDF 加入谱库":"获取总谱",{x:x+(w-u(142))/2,y:top+height*.36+u(38),w:u(142),h:u(32)},false,true,"primary");
            }
        }
        c.items.slice(a.offset,a.offset+count).forEach((r,j)=>{
            const ry=top+j*rowH,selected=c.selected.has(r.id),current=r.id===currentId;
            const running=c.active===r.id,waiting=c.waiting&&c.queue.has(r.id);
            const position=c.batch.indexOf(r.id),active=c.batch.indexOf(c.active);
            const queued=position>active,processed=position>=0&&position<active;
            const done=position<0&&r.movements>0&&["ready","review"].includes(r.status);
            const needsRange=r.status==="ranges"||current&&ScoreFollow.hallStatus==="ranges"&&r.id===ScoreView.data?.document_id;
            const status=running?(c.paused?"暂停中":"识谱中"):queued?"排队中":processed?"已处理":waiting?"待安装":needsRange?"待分章":
                done?"可跟随":({pending:"待识谱",running:"识谱中",paused:"已暂停",failed:"未完成",review:"待核对",ready:"已完成"})[r.status]||"待识谱";
            const buttons=[];
            if(current&&done&&!needsRange)buttons.push(["follow",ScoreView.follow?"返回跟随":"开始跟随",!running]);
            buttons.push(["ranges",needsRange?"确认乐章":"乐章范围",!c.busy&&c.installed]);
            if(r.issues>0&&!needsRange)buttons.push(["review","疑点 "+r.issues,!c.busy]);
            if(r.movements>0)buttons.push(["open","结果目录",true]);
            if(done&&!needsRange)buttons.push(["retry","本地重识",!c.busy&&c.installed]);
            const bw=Math.min(u(78),(usable-u(8))/buttons.length);
            const actionX=small?x+u(5):x+usable-buttons.length*bw;
            const body={x,y:ry,w:small?usable:actionX-x,h:small?u(60):rowH};
            const textX=x+u(34),tw=body.w-u(43);
            scoreCheckRow(gr,"convert:toggle:"+r.id,body,{x:x+u(8),y:ry+u(14),w:u(14)},selected,!c.busy&&r.status!=="running");
            scoreLabel(gr,status,textX,ry+u(8),u(57),u(26),11,700,selected||running||done||needsRange?p.emphasis:p.muted);
            scoreLabel(gr,(current?"当前  /  ":"")+r.title,textX+u(60),ry+u(8),tw-u(60),u(26),13,600,current?p.emphasis:p.fg);
            const note=running?(c.paused?c.message:c.detail):queued?"等待前一份总谱":processed?"本批完成后更新结果":waiting?"安装识谱组件后自动继续":
                needsRange?"核对乐章起始页，或使用 API 辅助识谱":r.status==="failed"?r.message:
                r.method==="finale"?"仅终乐章  ·  第 "+r.ranges+" 页":r.ranges||(r.status==="pending"?"等待识谱":r.message);
            scoreLabel(gr,running?note:[r.pages+" 页",r.recordings+" 条录音",note].filter(Boolean).join("   /   "),textX,ry+u(34),tw,u(22),10,500,p.muted);
            if(running&&c.ratio){
                const fill=scoreValue("recognition:"+r.id,c.ratio,210);
                gr.FillSolidRect(textX,ry+u(56),tw,u(2),withAlpha(p.fg,.14));
                gr.FillSolidRect(textX,ry+u(56),tw*fill,u(2),p.accent);
            }
            buttons.forEach(([id,title,ok],i)=>scoreButton(gr,"convert:"+id+":"+r.id,title,
                {x:actionX+i*bw,y:ry+u(small?62:21),w:bw-u(5),h:u(27)},false,ok,
                id==="follow"||id==="ranges"&&needsRange?"primary":i?"plain":"outline"));
            scoreLine(gr,x,ry+rowH-HAIR,usable);
        });
        scoreListPager(gr,l,foot,c.items.length);
    }
    scoreFooter(gr,l,c.message,d?"SCORE   /   REVIEW":"SCORE   /   TASKS");
}
