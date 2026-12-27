"use strict";
// Acquisition is a reader workflow; network and disk work run in the Python worker.
const ScoreAcquire={visible:false,picker:null,settings:null,tasks:[],selected:new Set(),records:[],detail:"",offset:0,busy:false,job:null,
    message:"选择作品后获取总谱",batch:false,trackCount:0,info:-1,wrapped:null,filter:"all",pageSize:1,limit:0,history:false,apiOpen:false,
    listOffset:0,versionOffset:0};
function acquireVisible(){return ScoreAcquire.visible;}
function acquireJob(action,values,done,progress){
    const id=scoreJob("acquire-"+action,values,r=>{if(!r.ok){ScoreAcquire.message=r.error;scoreNotice(r.error);}if(done)done(r);scoreWake();});
    if(id&&progress)ScoreHost.jobs.get(id).progress=progress;if(!id&&done)done({ok:false,error:"无法启动总谱任务"});return id;
}
function acquireMerge(tasks){
    const a=ScoreAcquire;for(const t of tasks){const i=a.tasks.findIndex(v=>v.id===t.id);if(i<0)a.tasks.push(t);else a.tasks[i]=t;}scoreWake();
}
function acquireShow(){
    const a=ScoreAcquire;
    a.picker=null;ScoreView.sources=false;a.conversion=false;a.visible=true;
    a.offset=a.listOffset=a.versionOffset=0;a.detail="";a.info=-1;a.filter="all";
    scoreCancelGesture();scoreWake();
}
function acquireHistory(){
    if(ScoreAcquire.busy){acquireShow();return;}
    acquireShow();ScoreAcquire.busy=true;acquireJob("state",{},r=>{ScoreAcquire.busy=false;if(!r.ok)return;const a=ScoreAcquire;a.settings=r.result.settings;a.tasks=r.result.tasks;a.detail="";a.selected.clear();a.message="任务保留在本机，点击「继续下载」可恢复已暂停的任务";
        for(const t of a.tasks)if(["queued","downloading","paused"].includes(t.status)){t.status="paused";a.selected.add(t.id);}
        a.trackCount=new Set(a.tasks.flatMap(t=>t.records.map(r=>r.recording.identity))).size;
        a.history=true;a.batch=true;if(acquirePending().length)a.message=acquireSummary();});
}
// Menu IDs are local to the native popup. All other controls use the same named commands.
const ScoreCommands=[
    [28,"selected","从歌单选曲获取总谱…"],[29,"playlist","为整张歌单获取总谱"],[],
    [21,"history","全部下载任务与总谱库"],[23,"refresh","刷新本次匹配"],
    [27,"tasks","识谱任务…"],[],
    [30,"api-settings","API 设置（总谱识别与曲目匹配）…"],[22,"settings","存储位置与自动识谱…"],
    [25,"cache","清理图像缓存"],[],
    [24,"copy-current","当前 PDF 加入谱库"],[26,"delete-current","删除当前总谱文件…"]
];
function acquireMenu(menu){
    const a=ScoreAcquire,local=ScoreView.data&&!ScoreView.browsing&&!a.visible;
    let separator=false;
    for(const [id,action,label] of ScoreCommands){
        if(!id){separator=true;continue;}
        if(action==="refresh"&&(!a.records.length||a.history))continue;
        if(action.endsWith("-current")&&!local)continue;
        if(separator){menu.AppendMenuSeparator();separator=false;}
        menu.AppendMenuItem(0,id,label);
    }
}
function acquireApiSettings(){
    const a=ScoreAcquire;
    if(a.apiOpen)return;
    a.apiOpen=true;scoreWake();
    // Credentials and model details stay in the native settings window.
    acquireJob("setup",{api:true,light:((C.bg>>>16)&255)>150},r=>{
        a.apiOpen=false;
        if(!r.ok||!r.result.saved)return;
        if(r.result.open_tasks){conversionShow();return;}
        const message="API 设置已保存 · 在「识谱任务」选择「API 辅助识谱」使用";
        if(!a.busy)a.message=message;
        if(a.conversion&&!ScoreConversion.busy)ScoreConversion.message=message;
        scoreNotice(message);
    });
}
function acquireMenuAction(id){
    const entry=ScoreCommands.find(row=>row[0]===id);
    if(entry)acquireCommand(entry[1]);
}
function acquireCommand(action){
    if(action==="api-settings"){acquireApiSettings();return;}
    if(action==="tasks"){conversionShow(!scoreOverlay()&&!ScoreView.browsing?ScoreView.data?.document_id:"");return;}
    if(ScoreAcquire.busy&&action!=="history"){scoreNotice("请先暂停当前总谱任务");return;}
    if(action==="selected")acquirePick(scorePlaylistSnapshot(plman.ActivePlaylist));
    else if(action==="playlist")acquireStart(scoreAcquirePlaylist(plman.ActivePlaylist),true);
    else if(action==="history")acquireHistory();else if(action==="settings")acquireSettings();
    else if(action==="refresh"){if(ScoreAcquire.records.length){acquireShow();acquireSearch(true);}else acquireStart();}
    else if(action==="copy-current"||action==="delete-current"){
        const data=ScoreView.data;
        if(!data){scoreNotice("请先打开一份总谱");return;}
        const snapshot={document_id:data.document_id,recording:data.recording,meta:ClassicalMeta.fields};
        const run=()=>{
            ScoreAcquire.busy=true;
            acquireJob(action==="copy-current"?"copy":"delete",snapshot,r=>{
                ScoreAcquire.busy=false;if(!r.ok)return;
                scoreNotice(r.result.message);
                if(r.result.task){
                    acquireApply(r.result.task);
                    conversionEnqueue([r.result.task]);
                    if(ScoreAcquire.visible&&ScoreAcquire.conversion)conversionShow(data.document_id);
                }
                if(r.result.deleted&&ScoreView.data===data){
                    scoreFollowPause(true);ScoreFollow.wanted=false;
                    ScoreView.data=null;ScoreView.document=null;
                    ScoreHost.bindings=ScoreHost.bindings.filter(b=>b.workspace!==ScoreView.path);
                    if(ScoreAcquire.visible&&!ScoreAcquire.conversion)acquireHistory();
                }
            });
        };
        if(action==="copy-current"&&!ScoreAcquire.settings)acquireSettings(run);else run();
    }
    else if(action==="cache")acquireJob("cache",{active:ScoreView.data?ScoreView.data.document_id:null},r=>{if(r.ok)scoreNotice(r.result.message);});
}
function acquireNearby(pos){
    const ctx=ScoreView.playlist,row=ctx?.rows.find(r=>r.index===pos);
    if(!row?.identity||ScoreAcquire.busy)return;
    const snapshot=scorePlaylistSnapshot(ctx.index);
    const index=snapshot.positions.indexOf(pos);
    if(snapshot.records[index]?.recording.identity!==row.identity){
        scoreRefreshPlaylist();scoreNotice("歌单已更新，请重新选曲");return;
    }
    acquirePick(snapshot,index);
}
function acquirePick(snapshot,initial=-1){
    const a=ScoreAcquire;
    if(a.busy){if(!a.picker)acquireShow();a.message="请先暂停当前下载任务";return;}
    const back={visible:a.visible,conversion:a.conversion,offset:a.offset,filter:a.filter,info:a.info,detail:a.detail,
        listOffset:a.listOffset,versionOffset:a.versionOffset,sources:ScoreView.sources};
    acquireShow();
    const rows=snapshot.records.map((record,i)=>{
        const album=record.meta.album||snapshot.albums?.[i]||"";
        if(album&&!record.meta.album)record={...record,meta:{...record.meta,album}};
        const fallback=String(record.recording.path||"").split(/[\\/]/).pop();
        return {record,pos:snapshot.positions[i],album,...scoreTrackParts(record.meta,album,fallback)};
    });
    const current=rows.findIndex(r=>r.pos===snapshot.focus);
    const checked=new Set();
    if(initial>=0)checked.add(rows[initial].pos);
    a.picker={name:snapshot.name,rows,visible:rows,checked,current,opening:initial>=0?initial:current,query:"",review:null,cursor:-1,back};
}
// Search localised composer names without rewriting tags or sending search terms off-device.
const ScoreComposerAliases=[
    ["柴可夫斯基","柴","tchaikovsky","tschaikowsky","tchaikovski","chaikovsky","tchaikowsky","чайковский"],
    ["贝多芬","贝","beethoven"],["马勒","马","mahler"],["海顿","海","haydn"],
    ["布鲁克纳","布","bruckner"],["肖斯塔科维奇","肖","shostakovich","schostakowitsch","肖斯塔高维奇"],
    ["勃拉姆斯","勃","brahms","布拉姆斯"],["莫扎特","莫","mozart"],["舒伯特","舒","schubert"],
    ["德沃夏克","德","dvorak","德弗札克"],["西贝柳斯","西","sibelius"],["门德尔松","门","mendelssohn"],
    ["普罗科菲耶夫","普","prokofiev"],["拉赫玛尼诺夫","拉","rachmaninov","rachmaninoff"]
];
function scoreFold(s){return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");}
function scoreSearchNumber(word){
    if(!/^[一二三四五六七八九]?十[一二三四五六七八九]?$|^[一二三四五六七八九]$/.test(word))return word;
    const digit=v=>"零一二三四五六七八九".indexOf(v);
    const [a,b]=word.split("十");
    return String(b===undefined?digit(a):(digit(a)||1)*10+digit(b));
}
function scoreSearchIndex(row){
    const m=row.record.meta;
    const raw=scoreFold([row.title,row.album,m.composer,m.composersort,m.albumartist,m.artist,m.work,m.movement,m.subtitle,m.opus,...(m.hints||[])].join(" "));
    const names=ScoreComposerAliases.filter(a=>a.some((word,i)=>i!==1&&raw.includes(word))).map(a=>a[0]);
    const numbers=Array.from(raw.matchAll(/第?([一二三四五六七八九十]+)号?交响曲/g),m=>scoreSearchNumber(m[1]));
    return [raw,...names,...numbers].join(" ");
}
function scoreSearchTerms(query){
    const normal=scoreFold(query).replace(/gustav\s+mahler/g,"mahler")
        .replace(/第?\s*([一二三四五六七八九十]+|\d+)\s*号?交响曲/g," $1 ");
    const terms=[];
    for(const word of normal.trim().split(/\s+/)){
        const match=word.match(/^([\u4e00-\u9fff]+?)(?:第)?([一二三四五六七八九十]+|\d+)(?:号)?$/);
        const name=match?match[1]:word;
        const alias=ScoreComposerAliases.find(a=>a.some((v,i)=>v===name&&(i!==1||match)));
        terms.push(alias?alias[0]:scoreSearchNumber(name));
        if(match)terms.push(scoreSearchNumber(match[2]));
    }
    return terms;
}
function scoreSearchContains(text,word){
    if(/^\d+$/.test(word))return text.match(/\d+/g)?.includes(word);
    if(/^[ivx]+$/.test(word))return text.match(/\b[ivx]+\b/g)?.includes(word);
    return text.includes(word);
}
function acquirePickQuery(input){
    const a=ScoreAcquire,p=a.picker;
    if(!p.query)p.beforeSearch=a.offset;
    p.query=input.trim();
    p.cursor=-1;
    if(!p.query){p.visible=p.rows;a.offset=p.beforeSearch;return;}
    const words=scoreSearchTerms(p.query);
    p.visible=p.rows.filter(r=>{
        const text=r.search||(r.search=scoreSearchIndex(r));
        return words.every(word=>scoreSearchContains(text,word));
    });
    a.offset=0;
}
function acquirePickReview(){
    const a=ScoreAcquire,p=a.picker;
    if(p.review){
        a.offset=p.review.offset;
        p.visible=p.review.rows;
        p.review=null;
    }else{
        p.review={offset:a.offset,rows:p.visible};
        p.visible=p.rows.filter(r=>p.checked.has(r.pos));
        a.offset=0;
    }
    p.cursor=-1;
}
function acquirePickAction(value){
    const a=ScoreAcquire,p=a.picker;
    if(!p||a.busy)return;
    const [id,arg]=value.split(":");
    if(id==="back"&&p.review)acquirePickReview();
    else if(id==="back"&&p.query)acquirePickQuery("");
    else if(id==="back"){
        const {sources,...state}=p.back;
        Object.assign(a,state,{picker:null});ScoreView.sources=sources;
        scoreCancelGesture();
    }else if(id==="toggle"){
        const pos=Number(arg);
        if(p.checked.has(pos))p.checked.delete(pos);else p.checked.add(pos);
        if(p.review){
            p.visible=p.visible.filter(r=>p.checked.has(r.pos));
            p.cursor=Math.min(p.cursor,p.visible.length-1);
            if(!p.checked.size)acquirePickReview();
        }
    }else if(id==="review"&&(p.review||p.checked.size))acquirePickReview();
    else if(id==="current"&&p.current>=0){
        if(p.review)acquirePickReview();
        if(p.query)acquirePickQuery("");
        a.offset=Math.max(0,p.current-Math.floor(a.pageSize/2));
        p.cursor=p.current;
    }else if(id==="clear"){
        p.checked.clear();
        if(p.review)acquirePickReview();
    }else if(id==="all"){
        const clear=p.visible.every(r=>p.checked.has(r.pos));
        for(const r of p.visible)if(clear)p.checked.delete(r.pos);else p.checked.add(r.pos);
    }else if(id==="find"){
        acquirePrompt("在歌单中搜索","输入作品名、简称或多个关键词，例如 柴六、Mahler 4",p.query).then(input=>{
            if(input===null||a.picker!==p)return;
            if(p.review)acquirePickReview();
            acquirePickQuery(input);scoreWake();
        });
    }else if(id==="reset")acquirePickQuery("");
    else if(id==="start"&&p.checked.size){
        acquireStart(p.rows.filter(r=>p.checked.has(r.pos)).map(r=>r.record),true);
    }
    scoreWake();
}
function acquirePickKey(vk){
    const a=ScoreAcquire,p=a.picker;
    if(vk===0x46&&utils.IsKeyPressed(0x11)){acquirePickAction("find");return true;}
    if(vk===0x0d&&p.visible[p.cursor]){
        ScoreKeys.instant=true;
        acquirePickAction("toggle:"+p.visible[p.cursor].pos);return true;
    }
    if(vk!==0x26&&vk!==0x28)return false;
    if(!p.visible.length)return true;
    if(p.cursor<0){
        const index=p.visible.indexOf(p.rows[p.current]);
        p.cursor=index>=a.offset&&index<a.offset+a.pageSize?index:a.offset;
    }else p.cursor=Math.min(p.visible.length-1,Math.max(0,p.cursor+(vk===0x26?-1:1)));
    a.offset=Math.max(p.cursor-a.pageSize+1,Math.min(a.offset,p.cursor));
    scoreWake();return true;
}
function acquirePickTitle(gr,row,x,y,w,h,small,who){
    const p=scorePalette(),{title,context,part}=row;
    if(context&&(small||scoreTextWidth(gr,title,12,600)>w)){
        scoreLabel(gr,context,x,y,w,h/2,10,600,p.muted);
        scoreLabel(gr,part,x,y+h/2,w,h/2,11,600);
    }else{
        scoreLabel(gr,title,x,y,w,small?h/2:h,12,600);
        if(small)scoreLabel(gr,who,x,y+h/2,w,h/2,10,500,p.muted);
    }
}
// The list, page buttons, keyboard and drag gesture share one integer row offset.
function scoreListWindow(gr,key,x,y,w,h,total,count){
    const u=scoreUnit,a=ScoreAcquire,p=scorePalette(),max=Math.max(0,total-count);
    a.pageSize=count;a.limit=max;
    a.offset=Math.max(0,Math.min(max,a.offset));
    if(!max||h<=0)return w;
    const rail=u(18),thumb=Math.min(h*.85,Math.max(u(26),h*count/total)),travel=h-thumb;
    const top=y+travel*a.offset/max;
    const drag=ScoreView.gesture?.kind==="list-scroll";
    const hot=ListeningAppearance.controls.get("score-scroll:"+key)?.hover.value||0;
    const width=u(4)+Math.round(u(3)*hot),cx=x+w-rail/2;
    hits.add("score-scroll",x+w-rail,y,rail,h,{id:key,top,thumb,travel,max});
    gr.FillSolidRect(cx-HAIR,y,HAIR*2,h,withAlpha(p.fg,.16));
    gr.FillSolidRect(cx-width/2,top,width,thumb,drag?p.accent:deviceMix(p.muted,p.accent,hot));
    return w-rail;
}
function scoreListDrag(g,y){
    const {travel,max}=g.a.data;
    ScoreAcquire.offset=Math.max(0,Math.min(ScoreAcquire.limit,Math.round((y-g.a.y-g.grab)*max/travel)));
    scoreWake();
}
function scoreListPager(gr,l,foot,total,locate=false){
    const a=ScoreAcquire,u=scoreUnit,x=l.m,w=l.w,h=u(28),gap=u(6);
    const pageW=Math.min(u(73),w*.20),nav=a.limit?2*(pageW+gap):0;
    const locateW=locate?Math.min(u(84),w*.25):0;
    if(total)scoreLabel(gr,(a.offset+1)+" – "+Math.min(total,a.offset+a.pageSize)+"   /   "+total,x,foot,w-nav-locateW-gap,h,10,600,scorePalette().muted);
    if(locate)scoreButton(gr,"pick:current","定位当前",{x:x+w-nav-locateW,y:foot,w:locateW,h});
    if(!nav)return;
    scoreButton(gr,"acq:up","上一页",{x:x+w-2*pageW-gap,y:foot,w:pageW,h},false,a.offset>0);
    scoreButton(gr,"acq:down","下一页",{x:x+w-pageW,y:foot,w:pageW,h},false,a.offset<a.limit);
}
function acquirePickDraw(gr,l){
    const a=ScoreAcquire,p=a.picker,u=scoreUnit,ink=scorePalette(),x=l.m,w=l.w,y=l.viewport.y+u(5);
    const small=w<u(560),rows=p.visible,h=u(28),gap=u(6),n=p.checked.size;
    const button=(id,label,left,top,width,ok=true,style="outline")=>
        scoreButton(gr,"pick:"+id,label,{x:left,y:top,w:width,h},false,ok,style);
    button("back","返回",x,y,u(56));
    const runW=Math.min(u(130),w*.41);
    scoreLabel(gr,"从歌单选曲 / "+p.name,x+u(68),y,w-runW-u(74),h,13,700);
    button("start","获取所选 "+n+" 首",x+w-runW,y,runW,n>0&&!a.busy,"primary");
    const by=y+u(37),bw=Math.min(u(84),(w-3*gap)/4),all=rows.length&&rows.every(r=>p.checked.has(r.pos));
    const sx=small?x:x+4*(bw+gap),sy=small?by+h:by;
    if(p.review){
        button("review",p.query?"返回结果":"返回歌单",x,by,bw);
        scoreLabel(gr,"已选 "+n+" 首，点击曲目可移除",x+bw+gap,by,w-bw-gap,h,11,600,ink.emphasis);
    }else{
        button("find","搜索曲目",x,by,bw,!!p.rows.length);
        button("all",p.query?(all?"取消本次":"全选结果"):(all?"取消全选":"全选"),x+bw+gap,by,bw,!!rows.length);
        button("review","只看已选",x+2*(bw+gap),by,bw,!!n);
        button("clear","清空已选",x+3*(bw+gap),by,bw,!!n,"plain");
        const summary=p.query?rows.length+" 首结果   /   "+p.query:"共 "+rows.length+" 首";
        scoreLabel(gr,summary,sx,sy,x+w-sx-(p.query?u(70):0),h,10,600,ink.muted);
        if(p.query)button("reset","清除搜索",x+w-u(70),sy,u(70),true,"plain");
    }
    const top=(p.review?by:sy)+h+u(6),foot=H-l.bottom-u(37),rowH=u(small?47:39);
    const count=Math.max(1,Math.floor((foot-top)/rowH));
    if(p.opening!==null){
        a.offset=p.opening-Math.min(2,Math.floor(count/2));
        p.opening=null;
    }
    const body=scoreListWindow(gr,"picker",x,top,w,foot-top,rows.length,count);
    scoreLine(gr,x,top,w,true);
    if(!rows.length)scoreLabel(gr,p.query?"没有匹配的曲目":"歌单里没有可获取总谱的本地曲目",x,top,w,Math.max(1,foot-top),12,600,ink.muted,true);
    const credit=small?0:Math.min(u(250),Math.round(body*.23)),number=u(40),status=small?0:u(75);
    let hovered=null;
    if(foot>top){
        gr.PushClip(x,top,w,foot-top);
        rows.slice(a.offset,a.offset+count).forEach((row,i)=>{
            const {record,pos}=row,ry=top+i*rowH,current=row===p.rows[p.current];
            const box={x:x+u(8),y:ry+(rowH-u(14))/2,w:u(14)};
            scoreCheckRow(gr,"pick:toggle:"+pos,{x,y:ry,w:body,h:Math.min(rowH,foot-ry)},box,p.checked.has(pos),!a.busy);
            if(a.offset+i===p.cursor)scoreFrame(gr,{x,y:ry,w:body,h:rowH-HAIR},ink.emphasis);
            if(ListeningAppearance.hot==="score-action:pick:toggle:"+pos)hovered=row;
            scoreLabel(gr,String(pos+1).padStart(2,"0"),x+u(29),ry,number,small&&current?rowH/2:rowH,10,600,current?ink.emphasis:ink.muted);
            if(small&&current)scoreLabel(gr,"当前",x+u(29),ry+rowH/2,number,rowH/2,10,600,ink.emphasis);
            const tx=x+u(29)+number,tw=x+body-tx-status-credit-u(6);
            const m=record.meta,who=m.composer||m.orchestra||m.ensemble||(!row.context&&m.work)||"";
            acquirePickTitle(gr,row,tx,ry,tw,rowH,small,who);
            if(!small){
                scoreLabel(gr,who,x+body-credit-status,ry,credit-u(8),rowH,10,500,ink.muted);
                scoreLabel(gr,current?"当前曲目":fmtTime(record.recording.duration),x+body-status,ry,status,rowH,10,600,current?ink.emphasis:ink.muted,true);
            }
            scoreLine(gr,x,ry+rowH-HAIR,body);
        });
        gr.PopClip();
    }
    scoreListPager(gr,l,foot,rows.length,p.current>=0);
    const focus=rows[p.cursor]||hovered;
    const hint=focus?focus.title:n?"优先从 IMSLP 获取，若需验证将在内置窗口提示，完成后自动继续":"点击曲目勾选或取消   ·   方向键选曲，回车勾选";
    if(l.bottom)scoreFooter(gr,l,hint,"已选   /   "+n+" 首");
}
function acquireSettings(done){ScoreAcquire.busy=true;acquireJob("setup",{},r=>{ScoreAcquire.busy=false;if(r.ok&&r.result.settings){ScoreAcquire.settings=r.result.settings;if(!ScoreAcquire.settings.auto_recognize&&typeof ScoreConversion!=="undefined"){ScoreConversion.queue.clear();ScoreConversion.waiting=false;}if(done)done();}});}
function acquireStart(records=null,quick=false,versions=false){
    const a=ScoreAcquire;if(a.busy){if(!a.picker)acquireShow();a.message="已有任务正在处理，可暂停后再查找";return;}
    if(!records)records=[scoreAcquireRecord(fb.GetNowPlaying()||fb.GetFocusItem())];
    records=records.filter(Boolean);if(!records.length){scoreNotice("请先选择一条本地录音");return;}
    const submitted=JSON.parse(JSON.stringify(records)),picker=a.picker;
    // Keep the live picker, including its search and scroll position, until setup succeeds.
    const start=()=>{
        if(picker&&a.picker!==picker)return;
        a.history=false;a.records=submitted;a.batch=quick||submitted.length>1;a.trackCount=submitted.length;
        a.tasks=[];a.selected.clear();acquireShow();acquireSearch(versions,quick);
    };
    a.busy=true;acquireJob("state",{},r=>{
        a.busy=false;
        if(!r.ok||picker&&a.picker!==picker)return;
        a.settings=r.result.settings;
        if(!a.settings)acquireSettings(start);else start();
    });
}
function acquireSearchProgress(p){
    const a=ScoreAcquire,c=p.current;
    if(c&&c.tasks){acquireMerge(c.tasks);a.message="匹配总谱 "+c.done+" / "+c.count+"   ·   优先从 IMSLP 获取";}
    else if(c&&c.id){acquireMerge([c]);a.message=c.message;}
    else if(p.stage)a.message=p.stage;
}
function acquireTransferred(result){
    if(ScoreAcquire.settings?.auto_recognize&&result.transferred?.length)
        conversionEnqueue(result.tasks.filter(t=>result.transferred.includes(t.id)));
}
function acquireSearch(refresh=false,quick=false){
    const a=ScoreAcquire;if(a.busy)return;a.busy=true;a.message="正在匹配作品，IMSLP 如需验证将打开内置窗口";
    a.matching=null;
    a.job=acquireJob("search",{records:a.records,refresh,quick,assist:true,auto_download:!refresh&&!quick},r=>{
        a.busy=false;a.job=null;if(!r.ok)return;a.tasks=r.result.tasks;a.matching=r.result.matching;
        a.selected=new Set(a.tasks.filter(t=>t.status==="available").map(t=>t.id));
        for(const t of a.tasks)if(t.opened)acquireApply(t);
        acquireTransferred(r.result);
        a.message=acquireSummary();
        if(quick){
            if(a.selected.size)acquireRun([...a.selected],acquireDiscover);
            else acquireDiscover();
            return;
        }
        if(acquirePending().length&&!a.selected.size){acquireComplete();return;}
        if(a.tasks.length===1){
            const t=a.tasks[0];
            if(refresh)a.detail=t.id;
            else if(!a.batch){
                if(t.status==="existing"||t.status==="ready")acquireOpen(t);
                else if(t.status==="available")acquireRun([t.id],null,!r.result.prompted);
                else if(t.status==="confirm"&&t.work.certain)a.detail=t.id;
            }
        }
        else if(!refresh&&a.selected.size)acquireRun([...a.selected],null,!r.result.prompted);
    },acquireSearchProgress);
    if(!a.job)a.busy=false;
}
function acquirePending(){return ScoreAcquire.tasks.filter(t=>t.status==="verification").map(t=>t.id);}
function acquireSummary(){
    const a=ScoreAcquire,parts=[a.tasks.length+(a.history?" 条任务":" 部作品")];
    for(const [status,title] of [["verification","待验证"],["ready","完成"],["existing","复用"],["available","可下载"],["paused","已暂停"],["confirm","待核对"],["website","待查找"],["failed","待重试"]]){
        const n=a.tasks.filter(t=>t.status===status).length;if(n)parts.push(title+" "+n);
    }
    if(!a.history&&a.matching){
        const m=a.matching;
        if(m.error)parts.push(m.error);
        else if(m.requests||m.reused)parts.push("API "+m.requests+"/"+m.limit+" 次，复用 "+m.reused+" 次");
    }
    return parts.join("   ·   ");
}
function acquireComplete(){
    const pending=acquirePending().length;
    ScoreAcquire.message=acquireSummary();
    if(pending){
        ScoreAcquire.reminder="还有 "+pending+" 部总谱需要 IMSLP 验证，点击“下载与谱库”中的“继续验证”即可恢复";
        scoreNotice(ScoreAcquire.reminder);
    }else if(ScoreAcquire.reminder&&ScoreView.notice===ScoreAcquire.reminder){
        ScoreView.notice=ScoreAcquire.message;ScoreAcquire.reminder="";
    }
}
function acquireApply(task,open=false){
    acquireMerge([task]);const current=scoreRecording();
    for(const result of task.opened||[]){
        if(result.preview)continue;
        const identity=result.identity||(result.data&&result.data.recording.identity);ScoreHost.bindings=ScoreHost.bindings.filter(b=>b.identity!==identity);ScoreHost.bindings.push({identity,workspace:result.workspace,document_id:task.asset?.hash});
        if(open&&current&&current.identity===identity)scoreJob("load",{workspace:result.workspace},r=>{const live=scoreRecording();if(r.ok&&live&&live.identity===identity){scoreAttach(r.result);ScoreAcquire.visible=false;scoreWake();}});}
    if(!open&&task.opened?.length)scoreFollowHall();
}
function acquireCurrentVersions(){
    const h=fb.GetNowPlaying()||fb.GetFocusItem(),record=scoreAcquireRecord(h);
    if(!record){scoreNotice("请先选择一条本地录音");return;}
    acquireStart([record],false,true);
}
function acquireOpen(task){
    const a=ScoreAcquire;if(a.busy)return;
    const current=scoreRecording(),opened=task.opened||[];
    const link=opened.find(b=>current&&b.identity===current.identity)||opened[0];
    a.busy=true;
    if(!link){
        acquireJob("open",{id:task.id},r=>{a.busy=false;if(r.ok){acquireApply(r.result);if(r.result.opened.length)acquireOpen(r.result);}});
        return;
    }
    // Explicitly browsing a different work never switches playback or rewrites its bindings.
    const job=scoreJob("load",{workspace:link.workspace},r=>{
        a.busy=false;
        if(!r.ok){a.message=r.error;scoreWake();return;}
        const live=scoreRecording();
        if(!a.visible||a.conversion)return;
        a.visible=false;scoreAttach(r.result,link.preview||!live||live.identity!==link.identity?task.work:null);
    });
    if(!job)a.busy=false;
}
// Search only the uncached works. A batch can show at most one verification prompt.
function acquireDiscover(allowPrompt=true,rows=ScoreAcquire.tasks){
    const a=ScoreAcquire;
    if(a.busy)return;
    if(!a.settings){acquireComplete();return;}
    const records=[];
    for(const t of rows)if(t.quick&&t.status==="website")records.push(...t.records);
    if(!records.length){acquireComplete();return;}
    a.busy=true;a.message="正在从 IMSLP 查找总谱，若需验证将在内置窗口提示";
    a.job=acquireJob("search",{records,allow_prompt:allowPrompt,auto_download:true},r=>{
        a.busy=false;a.job=null;if(!r.ok)return;
        const ids=[];
        for(const t of r.result.tasks){
            acquireApply(t);
            if(t.status==="available"){a.selected.add(t.id);ids.push(t.id);}
        }
        acquireTransferred(r.result);
        if(ids.length)acquireRun(ids,null,allowPrompt&&!r.result.prompted);else acquireComplete();
    },acquireSearchProgress);
}
function acquireRun(ids,after=null,allowPrompt=true){
    const a=ScoreAcquire;if(a.busy||!ids.length)return;a.busy=true;a.message="正在获取 "+ids.length+" 部总谱，IMSLP 验证后自动继续";
    a.job=acquireJob("run",{ids,allow_prompt:allowPrompt},r=>{
        a.busy=false;a.job=null;if(!r.ok)return;
        for(const t of r.result.tasks){acquireApply(t,!a.batch);if(["ready","verification"].includes(t.status))a.selected.delete(t.id);}
        if(a.settings?.auto_recognize)conversionEnqueue(r.result.tasks);
        if(r.result.tasks.some(t=>t.status==="paused"))a.message="任务已暂停，稍后可继续下载";
        else if(after)after(allowPrompt&&!r.result.prompted);
        else acquireComplete();
    },p=>{
        if(p.current&&p.current.id){acquireMerge([p.current]);a.message=p.current.message;}
        else if(p.stage)a.message=p.stage;
    });if(!a.job)a.busy=false;
}
function acquireSafeSite(url){
    return typeof url==="string"&&!/[\s"\\\x00-\x1f]/.test(url)&&/^https:\/\/(?:(?:www\.)?(?:imslp\.org|mutopiaproject\.org)\/|commons\.wikimedia\.org\/wiki\/File:|archive\.org\/details\/)/i.test(url);
}
function acquireWebsite(task,candidate,route="work"){
    if(!candidate||!acquireSafeSite(candidate.url)){scoreNotice("来源链接无效");return;}
    ScoreAcquire.busy=true;ScoreAcquire.message=route==="api"?"正在通过 IMSLP 目录 API 匹配作品；可暂停":"正在准备官网入口";
    ScoreAcquire.job=acquireJob("select",{id:task.id,candidate:candidate.id,resolve:route,preview:true},r=>{
        ScoreAcquire.busy=false;ScoreAcquire.job=null;if(r.ok){acquireMerge([r.result]);
            const resolved=r.result.candidates.find(c=>c.id===candidate.id),url=resolved&&(route==="composer"?resolved.composer_url:route==="search"?resolved.search_url:resolved.url);
            if(!acquireSafeSite(url)){scoreNotice("此备用入口不可用");return;}
            new ActiveXObject("WScript.Shell").Run(scoreQuote(url),1,false);ScoreAcquire.message="在官网选择并下载后，返回点击“导入已下载文件”";
        }});
}
function acquireImport(task){
    if(ScoreAcquire.busy)return;
    ScoreAcquire.busy=true;
    acquireJob("import",{id:task.id},r=>{
        ScoreAcquire.busy=false;
        if(!r.ok)return;
        acquireApply(r.result,true);conversionEnqueue([r.result]);
    });
}
function acquirePrompt(title,message,value){return new Promise(resolve=>{const id=scoreJob("prompt",{title,message,value},r=>resolve(r.ok?r.result.text:null));if(!id)resolve(null);});}
async function acquireQuery(task){
    const composer=await acquirePrompt("修正查找","作曲家（仅用于查找，不修改音乐标签）",task.work.composer);if(composer===null)return;
    const work=await acquirePrompt("修正查找","作品与作品编号；例如 Symphony No. 6 Op. 74",task.work.title);if(work===null)return;
    ScoreAcquire.busy=true;acquireJob("query",{id:task.id,meta:{composer,work}},r=>{ScoreAcquire.busy=false;if(r.ok){ScoreAcquire.tasks=ScoreAcquire.tasks.filter(t=>t.id!==task.id);acquireMerge(r.result.tasks);ScoreAcquire.detail=r.result.tasks[0].id;ScoreAcquire.offset=0;}});
}
function acquireSize(bytes){return Number.isFinite(bytes)?(bytes/1048576).toFixed(1)+" MiB":"体积未知";}
function acquireDetailLines(gr,c,width){
    const a=ScoreAcquire,text=["作品："+c.composer+" · "+c.title,"编制："+(c.instrumentation||"未知"),"范围："+(c.partial?"单乐章／节选":"请核对完整范围"),"版本／出版信息："+(c.edition||"未知"),"维护／编辑："+(c.maintainer||"未知"),"来源："+c.source,"许可："+(c.license||"未知"),"许可依据："+(c.license_url||"需在官网核对"),"页数："+(c.pages||"未知")+" · "+acquireSize(c.bytes),"来源地址："+c.url,c.reason||"尚未匹配具体版本"].join("\n");
    const key=[width,FONT_FAMILY,TEXT_SCALE,text].join(":");
    if(a.wrapped&&a.wrapped.key===key)return a.wrapped.lines;
    const lines=[];
    for(const para of text.split("\n")){
        let line="",used=0;
        for(const run of scoreTextRuns(para)){
            const font=fontFor(run,11,500);
            let part="";
            for(const ch of run){
                if((line||part)&&used+gr.CalcTextWidth(part+ch,font,true)>width){
                    lines.push(line+part);line="";part="";used=0;
                }
                part+=ch;
            }
            line+=part;used+=gr.CalcTextWidth(part,font,true);
        }
        lines.push(line,"");
    }
    a.wrapped={key,lines};return lines;
}
function acquireRows(){
    const a=ScoreAcquire;
    return a.tasks.filter(t=>a.filter==="all"||(a.filter==="ready")===!!t.asset);
}
function acquireCanSelect(row){return !row.asset&&!!row.selected&&["available","paused","failed"].includes(row.status)&&row.candidates.some(c=>c.id===row.selected&&c.access==="automatic");}
function acquireRunLabel(){
    const a=ScoreAcquire,rows=acquireRows(),count=rows.filter(row=>a.selected.has(row.id)).length;
    if(a.busy)return ["pause","暂停任务",!!a.job];
    if(!count&&a.tasks.some(t=>["queued","paused","downloading"].includes(t.status)))return ["pause","继续下载",true];
    if(count)return ["run","下载所选  "+count,true];
    const waiting=rows.filter(t=>t.quick&&t.status==="website").length;
    if(waiting)return ["discover","继续获取 "+waiting,true];
    return rows.some(acquireCanSelect)?["run","下载所选",false]:null;
}
function acquireListBar(gr,l){
    const a=ScoreAcquire,u=scoreUnit,p=scorePalette(),x=l.m,w=l.w;
    const y=l.viewport.y+u(l.short?0:6),h=u(28);
    const ready=a.tasks.filter(t=>t.asset).length,pending=acquirePending().length;
    const tabs=[["all","全部",a.tasks.length],["todo","待处理",a.tasks.length-ready],["ready","已入库",ready]];
    const tw=Math.min(u(86),Math.floor(w/3));
    tabs.forEach(([id,t,n],i)=>scoreButton(gr,"acq:filter-"+id,t+"  "+n,{x:x+i*tw,y,w:tw,h},a.filter===id,true,"tab"));
    const edge=withAlpha(C.fg,.39);
    scoreFrame(gr,{x,y,w:tw*3,h},edge);
    for(let i=1;i<3;i++)gr.FillSolidRect(x+tw*i,y,HAIR,h,edge);
    const track=scoreValue("library-filter",tabs.findIndex(t=>a.filter===t[0]),170);
    gr.FillSolidRect(x+track*tw+tw-scoreUnit(4),y,scoreUnit(4),scoreUnit(4),p.accent);
    const actions=[];
    if(pending)actions.push(["verify","继续验证 "+pending,!a.busy]);
    const primary=acquireRunLabel();
    if(primary&&(a.filter!=="ready"||a.busy))actions.push(primary);
    if(a.tasks.length)actions.push(["sources","获取总谱",!a.busy]);
    const small=w<tw*3+u(12)+actions.length*u(97);
    const bw=Math.min(u(112),(w-(small?0:tw*3+u(12)))/Math.max(1,actions.length)),ty=small?y+u(34):y;
    actions.forEach(([id,title,ok],i)=>{
        scoreButton(gr,id==="sources"?id:"acq:"+id,title,{x:x+w-(actions.length-i)*bw+u(4),y:ty,w:bw-u(4),h},false,ok,
            id==="verify"||["run","discover"].includes(id)&&!pending?"primary":"outline");
    });
    const by=ty+h+u(l.short?2:6),items=acquireRows().filter(acquireCanSelect);
    const cw=Math.min(u(83),w*.24);
    if(items.length)scoreButton(gr,"acq:all",items.every(t=>a.selected.has(t.id))?"取消全选":"全选可下载",{x,y:by,w:cw,h:u(26)},false,!a.busy,"plain");
    const sx=items.length?cw+u(10):0;
    const cmd=Math.min(u(80),w*.29),room=w-sx-cmd*2;
    const label=(room<u(175)?"":(a.history?"本机记录":"本次任务")+"   /   ")+a.trackCount+" 条录音";
    if(room>u(68))scoreLabel(gr,label,x+sx,by,room,u(26),10,600,p.muted);
    const install=typeof ScoreConversion!=="undefined"&&ScoreConversion.waiting&&ScoreHost.config?.recognition_setup&&!ScoreConversion.watch;
    scoreButton(gr,install?"convert:install":"tasks",install?"安装识谱组件":"识谱任务",{x:x+w-2*cmd,y:by,w:cmd,h:u(26)},false,true,install?"primary":"plain");
    scoreButton(gr,"acq:history",a.history?"刷新任务":"全部任务",{x:x+w-cmd,y:by,w:cmd,h:u(26)},false,!a.busy,"plain");
    scoreLine(gr,x,by+u(30),w,true);
    return by+u(31);
}
function acquireTaskRow(gr,row,x,y,w,h,small){
    const a=ScoreAcquire,p=scorePalette(),u=scoreUnit,can=acquireCanSelect(row),checked=can&&a.selected.has(row.id);
    const state=({ready:"已入库",existing:"已有总谱",verification:"待验证",website:row.quick?"等待查找":"待匹配",confirm:"待核对",paused:"已暂停",
        downloading:"下载中",failed:"未完成",queued:"排队中",available:"可下载",searching:"查找中"})[row.status]||"待处理";
    const key=row.id,asset=row.asset;
    const ax=x+u(8),xx=ax+u(26),bh=u(27);
    const buttons=[];
    if(asset)buttons.push(["open","打开总谱"],["versions","其他版本"]);
    else if(row.status==="verification")buttons.push(["verify","验证并继续"]);
    else if(row.quick)buttons.push(["lookup","获取总谱"]);
    else if(row.status==="confirm"&&!row.work.certain)buttons.push(["lookup","重新匹配"],["versions","查看版本"]);
    else if(row.status==="website"||row.status==="failed"&&!can)buttons.push(["versions","查看版本"],["lookup","重新匹配"]);
    else buttons.push(["versions","查看版本"]);
    if(!asset)buttons.push(["query","修正查找"]);
    // Reserve the same status and action columns even when a work has fewer actions.
    const slot=Math.min(u(92),Math.floor(w*.115)),right=small?x+w-u(8):x+w-3*slot-u(12);
    const bw=small?Math.min(u(92),(w-u(40))/buttons.length):3*slot/buttons.length;
    const actionY=small?h-bh-u(8):(h-bh)/2,room=small?actionY:h;
    const tx=right-u(86);
    const tip=row.status==="verification"||row.status==="failed"||row.status==="downloading"?p.emphasis:p.muted;
    if(can){
        const r={x,y,w:small?w:right-x,h:room};
        scoreCheckRow(gr,"acq:toggle:"+key,r,{x:ax,y:y+u(17),w:u(14)},checked,!a.busy);
    }else gr.FillSolidRect(ax+u(4),y+u(22),u(5),u(5),asset?p.fg:tip);
    scoreLabel(gr,row.work.title||"作品信息待补充",xx,y+u(9),tx-xx-u(4),u(27),small?12:14,600);
    scoreLabel(gr,state,tx,y+u(9),u(86),u(27),11,700,tip,true);
    const tracks=row.records?.find(item=>item.disc_tracks)?.disc_tracks?.map(t=>t.number);
    const range=tracks?.length>1&&tracks.every((n,i)=>n===tracks[0]+i)?tracks[0]+"–"+tracks[tracks.length-1]:tracks?.join("、");
    const meta=[row.work.composer,range?"CD 第 "+range+" 轨":(row.records||[]).length+" 条录音"];
    if(row.work.evidence?.length)meta.push("来自"+row.work.evidence.join("、"));
    if(asset&&asset.edition)meta.push(asset.edition.source,asset.pages?asset.pages+" 页":"");
    const progress=row.status==="downloading"&&row.received>0?"   ·   "+acquireSize(row.received)+(row.total?" / "+acquireSize(row.total):""):"";
    const waiting=asset&&typeof ScoreConversion!=="undefined"&&ScoreConversion.waiting&&ScoreConversion.queue.has(asset.hash);
    const summary=meta.filter(Boolean).join("   /   "),detail=waiting?"等待安装识谱组件 · 安装后自动继续":(asset?.edition?.edition||row.message||"")+progress;
    if(room>=u(56))scoreLabel(gr,room>=u(78)?summary:detail||summary,xx,y+u(36),right-xx,u(19),10,600,p.muted);
    if(room>=u(78))scoreLabel(gr,detail,xx,y+u(56),right-xx,u(21),10,500,p.muted);
    if(row.status==="downloading"&&row.total&&room>=u(81)){
        const filled=scoreValue("download:"+key,Math.min(1,(row.received||0)/row.total),210);
        gr.FillSolidRect(xx,y+u(79),right-xx,u(2),withAlpha(p.fg,.14));
        if(filled)gr.FillSolidRect(xx,y+u(79),(right-xx)*filled,u(2),p.accent);
    }
    buttons.forEach(([id,title],i)=>scoreButton(gr,"acq:"+id+":"+key,title,{x:(small?xx:right+u(4))+i*bw,y:y+actionY,w:bw-u(6),h:bh},false,!a.busy,i?"plain":"outline"));
    scoreLine(gr,x,y+h-HAIR,w);
}
function acquireVersionRow(gr,task,row,i,x,y,w,h,small){
    const p=scorePalette(),u=scoreUnit,a=ScoreAcquire,active=task.asset&&task.asset.edition.id===row.id;
    const handoff=row.id==="imslp:search",selected=active||task.selected===row.id;
    const state=active?"当前版本":selected?"已选版本":row.access==="automatic"?"可下载":"官网获取";
    const inset=u(14),left=x+inset,inner=w-inset*2;
    const buttonsY=Math.min(u(111),h-u(small&&handoff?65:33)),tight=buttonsY<u(65);
    if(selected){
        gr.FillSolidRect(x,y,w,h-HAIR,withAlpha(p.accent,.055));gr.FillSolidRect(x,y,u(2),h-HAIR,p.accent);
    }
    const first=y+u(tight?1:10);
    scoreLabel(gr,state,left,first,u(70),u(24),11,700,selected?p.emphasis:p.muted);
    scoreLabel(gr,(row.source||"")+"   /   "+(row.file_id?"#"+row.file_id+"   /   ":"")+(row.pages?row.pages+" 页   /   ":"")+acquireSize(row.bytes),
        left+u(76),first,inner-u(76),u(24),10,600,p.muted);
    const edition=row.edition&&row.edition!=="未知"?row.edition:row.title;
    scoreLabel(gr,handoff?row.title:edition,left,first+u(24),inner,u(26),small?12:14,600);
    if(buttonsY>=u(82))scoreLabel(gr,[row.instrumentation,row.partial?"节选":"",row.license].filter(Boolean).join("   /   "),left,y+u(61),inner,u(20),10,500,p.muted);
    if(buttonsY>=u(104))scoreLabel(gr,active&&task.asset.edition.reason||row.reason||"请在官网核对版本和许可",left,y+u(82),inner,u(21),10,600,selected?p.emphasis:p.muted);
    const web=["candidate-web",handoff&&row.link_kind==="work"?"打开作品页":"前往官网"];
    const options=row.access==="automatic"?[active?["open-current","打开总谱"]:["candidate-download",task.asset?"改用此版":"下载此版"],web]:[web,["import","导入 PDF"]];
    options.push(["info","详情"]);
    if(handoff)options.push(["composer","作曲家目录"],["api","备用匹配"],["search","搜索备用"]);
    const bw=Math.min(u(112),inner/(small?3:options.length));
    options.forEach(([id,title],j)=>{
        const k=small?j%3:j;
        scoreButton(gr,"acq:"+id+":"+i,title,{x:left+k*bw,y:y+buttonsY+(small&&j>=3?u(32):0),w:bw-u(5),h:u(26)},false,!a.busy&&(id!=="composer"||!!row.composer_url),j>1?"plain":"outline");
    });
    scoreLine(gr,x,y+h-HAIR,w);
}
function acquireDraw(gr,l){
    const a=ScoreAcquire;
    if(a.picker){acquirePickDraw(gr,l);return;}
    if(a.conversion){conversionDraw(gr,l);return;}
    const p=scorePalette(),u=scoreUnit,x=l.m,w=l.w,small=w<u(650);
    const task=a.tasks.find(t=>t.id===a.detail),info=task&&task.candidates[a.info];
    let top=l.viewport.y+u(6);
    if(task){
        scoreButton(gr,"acq:back",info?"返回版本":"返回作品",{x,y:top,w:u(82),h:u(28)});
        scoreLabel(gr,task.work.composer+"  /  "+task.work.title,x+u(96),top,w-u(96),u(28),12,600);
        top+=u(39);scoreLine(gr,x,top,w,true);
    }else top=acquireListBar(gr,l);
    const rows=info?acquireDetailLines(gr,info,w-u(38)):task?task.candidates:acquireRows();
    const foot=H-l.bottom-u(l.short?31:37);
    const rowH=Math.max(1,Math.min(foot-top,u(info?22:task?(small?179:149):small?119:87)));
    const count=Math.max(1,Math.floor((foot-top)/rowH));
    const body=scoreListWindow(gr,info?"edition":task?"versions":"library",x,top,w,foot-top,rows.length,count);
    if(!rows.length){
        const mid=top+(foot-top)/2;
        const empty=task?"暂无匹配版本":a.filter==="all"?"还没有下载任务":a.filter==="ready"?"还没有已入库的总谱":"所有任务已处理";
        scoreLabel(gr,a.busy?"正在读取总谱任务…":empty,x,mid-u(35),w,u(28),14,600,p.fg,true);
        if(!a.busy){
            const [id,label]=task?["acq:query:"+task.id,"修正查找"]:a.tasks.length?["acq:show-all","查看全部任务"]:["sources","获取总谱"];
            scoreButton(gr,id,label,{x:x+(w-u(122))/2,y:mid,w:u(122),h:u(33)},false,true,"primary");
        }
    }else if(foot-top<u(info?22:task?(small?116:84):small?72:42)){
        scoreLabel(gr,"请增大窗口以显示更多操作",x,top,w,foot-top,11,600,p.muted,true);
    }else{
        gr.PushClip(x,top,w,foot-top);
        rows.slice(a.offset,a.offset+count).forEach((row,j)=>{
            const y=top+j*rowH;
            if(info)scoreLabel(gr,row,x+u(8),y,body-u(16),rowH,11,500);
            else if(task)acquireVersionRow(gr,task,row,a.offset+j,x,y,body,rowH,small);
            else acquireTaskRow(gr,row,x,y,body,rowH,small);
        });
        gr.PopClip();
    }
    scoreListPager(gr,l,foot,rows.length);
    scoreFooter(gr,l,a.message,a.busy?"进行中":"SCORE   /   LIBRARY");
}
function acquireAction(value){
    const a=ScoreAcquire,[id,arg]=value.split(":");const task=a.tasks.find(t=>t.id===arg),detail=a.tasks.find(t=>t.id===a.detail),candidate=detail&&detail.candidates[Number(arg)];
    if(id==="close"){a.visible=false;scoreCancelGesture();}
    else if(id==="back"){
        if(a.info>=0){a.info=-1;a.offset=a.versionOffset;}
        else{a.detail="";a.offset=a.listOffset;}
    }
    else if(id==="up"||id==="down")a.offset=Math.max(0,a.offset+(id==="up"?-1:1)*a.pageSize);
    else if(id==="show-all"||id.startsWith("filter-")){
        const filter=id==="show-all"?"all":id.slice(7);
        if(a.filter!==filter){a.filter=filter;a.offset=0;}
    }
    else if(id==="pause"){if(a.busy&&a.job){if(ScoreHost.jobs.get(a.job)?.action==="acquire-run")acquireJob("pause",{},()=>{});else utils.WriteTextFile(scoreRoot()+"jobs\\"+a.job+".cancel","cancel",false);}else acquireRun(a.tasks.filter(t=>["queued","paused","downloading"].includes(t.status)).map(t=>t.id));}
    else if(!a.busy){
        if(id==="history")acquireCommand("history");
        else if(id==="all"){
            const rows=acquireRows().filter(acquireCanSelect),clear=rows.every(t=>a.selected.has(t.id));
            for(const t of rows)if(clear)a.selected.delete(t.id);else a.selected.add(t.id);
        }
        else if(id==="run")acquireRun(acquireRows().filter(t=>a.selected.has(t.id)).map(t=>t.id));
        else if(id==="discover")acquireDiscover(true,acquireRows());
        else if(id==="verify"){
            const ids=acquirePending();
            if(task&&ids.includes(task.id))ids.unshift(...ids.splice(ids.indexOf(task.id),1));
            acquireRun(ids);
        }
        else if(id==="versions"&&task&&!task.asset){a.listOffset=a.offset;a.detail=task.id;a.offset=0;}
        else if(id==="open"&&task)acquireOpen(task);
        else if(id==="open-current"&&detail)acquireOpen(detail);
        else if((id==="lookup"||id==="versions")&&task){
            a.listOffset=a.offset;a.busy=true;a.message="正在从 IMSLP 查找完整总谱";
            const retry=id==="lookup";
            const lookup={records:retry?scoreRereadTags(task.records):task.records,refresh:!task.quick,assist:retry,auto_download:!!task.quick};
            if(id==="versions")lookup.versions_for=task.id;
            a.job=acquireJob("search",lookup,r=>{a.busy=false;a.job=null;if(!r.ok)return;
                a.tasks=a.tasks.filter(t=>t.id!==task.id);
                a.matching=r.result.matching;
                acquireMerge(r.result.tasks);a.offset=0;a.message=acquireSummary();
                acquireTransferred(r.result);
                if(task.quick){
                    const ids=r.result.tasks.filter(t=>t.status==="available").map(t=>t.id);
                    if(ids.length)acquireRun(ids,null,!r.result.prompted);else acquireComplete();
                }else a.detail=r.result.tasks.length===1&&r.result.tasks[0].status!=="verification"?r.result.tasks[0].id:"";
            },acquireSearchProgress);
        }
        else if(id==="toggle"&&task){if(a.selected.has(task.id))a.selected.delete(task.id);else a.selected.add(task.id);}
        else if(id==="query"&&task){if(!a.detail)a.listOffset=a.offset;acquireQuery(task);}
        else if(id==="info"&&candidate){a.versionOffset=a.offset;a.info=Number(arg);a.offset=0;}
        else if(id==="import"&&candidate){a.busy=true;acquireJob("select",{id:detail.id,candidate:candidate.id},r=>{a.busy=false;if(r.ok){acquireMerge([r.result]);acquireImport(r.result);}});}
        else if(id==="candidate-web"&&candidate)acquireWebsite(detail,candidate);
        else if(["composer","api","search"].includes(id)&&candidate)acquireWebsite(detail,candidate,id);
        else if(id==="candidate-download"&&candidate){a.busy=true;acquireJob("select",{id:detail.id,candidate:candidate.id},r=>{a.busy=false;if(r.ok){acquireMerge([r.result]);acquireRun([detail.id]);}});}
    }scoreWake();
}
