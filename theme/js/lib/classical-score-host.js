"use strict";
// All file access is event/job driven. Paint and animation use memory only.
const ScoreHost={config:null,error:"",jobs:new Map(),timer:0,serial:0,bindings:[],images:new Map(),thumbImages:new Map(),loading:new Set(),failedImages:new Set(),plan:null,pinned:null};
function scoreRoot(){return fb.ProfilePath+"audio-archive-scores\\";}
function scoreMkdir(path){const fso=new ActiveXObject("Scripting.FileSystemObject");if(!fso.FolderExists(path)){const parent=fso.GetParentFolderName(path);if(parent&&!fso.FolderExists(parent))scoreMkdir(parent);fso.CreateFolder(path);}}
function scoreJSON(path){const text=utils.ReadTextFile(path,65001);if(text.length>64*1024*1024)throw Error("总谱数据文件过大");return JSON.parse(text.replace(/^\uFEFF/,""));}
function scoreInit(){
    try{const file=fb.ProfilePath+"audio-archive-score-runtime.json";if(utils.IsFile(file))ScoreHost.config=scoreJSON(file);
        const binding=scoreRoot()+"bindings.json";if(utils.IsFile(binding)){const v=scoreJSON(binding);if(!Array.isArray(v))throw Error("总谱关联文件无效");ScoreHost.bindings=v;}
        const library=scoreRoot()+"acquisition\\library.json";
        if(typeof ScoreAcquire!=="undefined"&&utils.IsFile(library))ScoreAcquire.settings=scoreJSON(library).settings;
        if(typeof conversionRestore==="function"&&ScoreAcquire.settings?.auto_recognize)conversionRestore();
    }catch(e){ScoreHost.error=String(e);}
}
function scoreQuote(path){if(/["\r\n]/.test(path))throw Error("路径含不支持的字符");return '"'+path+'"';}
function scoreJob(action,values,done){
    const conversion=["convert-state","convert-run","convert-scan","convert-ranges","convert-detail","convert-mark"];
    if(ScoreView.readerOnly&&!conversion.includes(action)&&!["choose","prompt","prepare","open","load","bind","render","follow","acquire-state","acquire-setup","acquire-search","acquire-query","acquire-select","acquire-run","acquire-pause","acquire-import","acquire-open","acquire-copy","acquire-delete","acquire-cache"].includes(action)){scoreNotice("当前为乐谱阅读版，未启用同步编辑");return null;}
    const config=ScoreHost.config;if(!config||!utils.IsFile(config.python)||!utils.IsFile(config.worker)){scoreNotice("请先配置项目内总谱运行环境");return null;}
    const id=Date.now().toString(36)+"-"+(++ScoreHost.serial),root=scoreRoot();
    try{
        scoreMkdir(root+"jobs");const request={...values,action};
        if(typeof FONT_FAMILIES!=="undefined"&&["choose","prompt","acquire-setup","acquire-import","acquire-delete","convert-run","convert-scan"].includes(action)){
            const {file,name}=FONT_FAMILIES[FONT_FAMILY];
            request.font={file,name};
        }
        utils.WriteTextFile(root+"jobs\\"+id+".request.json",JSON.stringify(request),false);
        const command=[config.python,config.worker,"--root",root.replace(/\\$/,""),"--job",id].map(scoreQuote).join(" ");
        new ActiveXObject("WScript.Shell").Run(command,0,false);
        ScoreHost.jobs.set(id,{action,done});
        if(!ScoreHost.timer)ScoreHost.timer=window.SetInterval(scorePoll,250);
        return id;
    }catch(e){scoreNotice("无法启动总谱任务："+e);return null;}
}
function scorePoll(){
    for(const [id,job] of [...ScoreHost.jobs]){
        const base=scoreRoot()+"jobs\\"+id;
        try{
            if(utils.IsFile(base+".result.json")){
                const response=scoreJSON(base+".result.json");scoreFinishJob(id,job,response);
            }else if(job.action!=="render"&&utils.IsFile(base+".progress.json")){
                const p=scoreJSON(base+".progress.json");if(job.progress)job.progress(p);else scoreNotice(p.stage+(p.total>1?" · "+p.current+" / "+p.total:""));
            }
        }catch(e){scoreFinishJob(id,job,{ok:false,error:"读取总谱任务失败："+e});}
    }
    if(!ScoreHost.jobs.size&&ScoreHost.timer){window.ClearInterval(ScoreHost.timer);ScoreHost.timer=0;}
}
function scoreFinishJob(id,job,response){
    ScoreHost.jobs.delete(id);
    try{Promise.resolve(job.done(response)).catch(e=>scoreNotice("处理总谱结果失败："+e));}
    catch(e){scoreNotice("处理总谱结果失败："+e);}
}
function scoreCancelJobs(all=false){for(const [id,job] of ScoreHost.jobs)if(all||job.action!=="convert-run")utils.WriteTextFile(scoreRoot()+"jobs\\"+id+".cancel","cancel",false);}
function scoreRemember(workspace,data){
    if(ScoreHost.bindings.some(b=>b.identity===data.recording.identity&&b.workspace===workspace))return;
    scoreJob("bind",{workspace},r=>{if(r.ok)ScoreHost.bindings=r.result;else scoreNotice("总谱已保留，但关联保存失败："+r.error);});
}
function scoreRecording(){
    const h=fb.GetNowPlaying()||fb.GetFocusItem();if(!h)return null;
    return {identity:classicalRecordingIdentity(h),path:classicalLocalPath(h.Path||h.RawPath),subsong:h.SubSong||0,size:h.FileSize,duration:h.Length};
}
// Both views may ask for the current binding before the other has ever opened it.
function scoreLoadBound(){
    const recording=scoreRecording();
    const row=recording&&ScoreHost.bindings.find(b=>b.identity===recording.identity);
    if(!row||ScoreHost.pendingLoad===row.workspace||!utils.IsFile(row.workspace))return;
    ScoreHost.pendingLoad=row.workspace;
    const job=scoreJob("load",{workspace:row.workspace},r=>{
        if(ScoreHost.pendingLoad!==row.workspace)return;
        ScoreHost.pendingLoad="";
        if(scoreRecording()?.identity!==row.identity||ScoreView.browsing&&STATE.view==="score"||
           !ScoreHost.bindings.some(b=>b.identity===row.identity&&b.workspace===row.workspace))return;
        if(r.ok)scoreAttach(r.result);
        else scoreNotice("总谱载入失败："+r.error);
    });
    if(!job)ScoreHost.pendingLoad="";
}
function scoreTrackChanged(){
    if(typeof scoreRefreshPlaylist==="function")scoreRefreshPlaylist();
    scoreCancelGesture();const r=scoreRecording();
    ScoreView.hasRecording=!!(r&&/^(?:[a-z]:\\|\\\\)/i.test(r.path)&&r.size>0&&r.duration>0);
    ScoreView.browsing=null;
    if(ScoreView.data&&r&&ScoreView.data.recording.identity===r.identity){scoreFollowHall();return;}
    scoreFollowPause(true);
    ScoreView.data=null;ScoreView.index=null;ScoreView.document=null;ScoreView.scroll=0;ScoreView.selected="";ScoreView.undo=[];ScoreView.saving=false;
    ScoreView.path="";ScoreView.follow=false;ScoreView.lastOccurrence="";ScoreView.candidate=null;ScoreView.notice="导入 PDF 总谱，开始阅读";ScoreHost.failedImages.clear();
    scoreLoadBound();
    scoreWake();
}
function scoreAttach(result,preview=null){
    ScoreHost.pendingLoad="";
    const r=scoreRecording();if(!preview&&(!r||result.data.recording.identity!==r.identity)){scoreNotice("原录音的总谱任务已完成");scoreRemember(result.workspace,result.data);return;}
    scoreFollowPause(true,!!preview);
    scoreCancelGesture();ScoreView.sources=false;ScoreView.browsing=preview;
    const v=ScoreView;v.data=ScoreModel.validate(result.data);v.index=ScoreModel.index(v.data);v.path=result.workspace;v.hash=result.hash;v.scroll=0;v.pan=0;
    v.document=scoreJSON(scoreRoot()+"documents\\"+v.data.document_id+"\\document.json");v.undo=[];
    if(v.readerOnly){
        v.follow=false;v.annotate=false;v.sidebar="";v.sideClosing="";v.regionEdit="";v.notice="";
        v.focusPage=0;v.turnDirection=1;v.zoom=1;v.fit="page";v.motion=null;v.missingSource=false;v.feedback="";
        if(preview)scoreNotice("预览其他总谱 · 点「返回当前」跟随正在播放的录音");
        ScoreHost.failedImages.clear();scoreInkLoad();
    }
    v.layout=scoreGeometry();if(!preview)scoreRemember(v.path,v.data);
    if(v.readerOnly&&!preview&&ScoreFollow.wanted)scoreFollowRequest(0,false,true);
    else scoreFollowHall();
    scoreImages();scoreWake();
}
function scorePrompt(title,message,value=""){
    // A separate local dialog keeps the JSplitter event loop and segment timer running.
    if(ScoreHost.prompting)return Promise.resolve(null);
    ScoreHost.prompting=true;const path=ScoreView.path,revision=ScoreView.data&&ScoreView.data.revision;
    return new Promise(resolve=>{
        const job=scoreJob("prompt",{title,message,value:String(value)},r=>{
            ScoreHost.prompting=false;
            if(!r.ok){scoreNotice(r.error);resolve(null);return;}
            if(ScoreView.path!==path||(ScoreView.data&&ScoreView.data.revision)!==revision){scoreNotice("总谱已改变，已取消本次输入");resolve(null);return;}
            resolve(r.result.text);
        });
        if(!job){ScoreHost.prompting=false;resolve(null);}
    });
}
function scoreImport(){
    const recording=scoreRecording();if(!recording){scoreNotice("请先选择一条本地录音");return;}
    const auto=typeof ScoreAcquire!=="undefined"&&ScoreAcquire.settings?.auto_recognize;
    const record=auto?scoreAcquireRecord(fb.GetNowPlaying()||fb.GetFocusItem()):null;
    scoreJob("choose",{},async choice=>{
        let pdf=choice.ok?choice.result.pdf:await scorePrompt("导入总谱","输入本地 PDF 总谱路径");
        if(!pdf)return;
        if(!/\.pdf$/i.test(pdf.trim())||!utils.IsFile(pdf.trim())){scoreNotice("请选择有效的本地 PDF 文件");return;}
        if(record){
            acquireJob("import",{record,pdf:pdf.trim()},r=>{
                if(!r.ok)return;
                acquireApply(r.result,true);
                conversionEnqueue([r.result]);
            });
            return;
        }
        scoreJob("prepare",{pdf:pdf.trim()},response=>{
            if(!response.ok){scoreNotice(response.error);return;}
            const doc=response.result;
            scoreJob("open",{document_id:doc.fingerprint,recording},r=>{
                if(!r.ok){scoreNotice(r.error);return;}scoreAttach(r.result);if(!ScoreView.readerOnly)scoreNotice("总谱已打开，请确认乐章页码后开始识谱");
            });
        });
    });
}
async function scoreRecognize(project=null){
    if(ScoreView.readerOnly){scoreNotice("当前为乐谱阅读版，自动识谱已停用");return;}
    const v=ScoreView,c=ScoreHost.config;if(!v.data||!c)return;
    const range=await scorePrompt("识别当前乐章","输入乐章页码范围，例如 3-60（不包括封面）",v.pageRange||"");if(range===null)return;
    const match=/^(\d+)\s*-\s*(\d+)$/.exec(range.trim());if(!match){scoreNotice("请输入起页-止页");return;}
    const a=Number(match[1]),b=Number(match[2]);if(a<1||b<a||b>v.document.pages.length){scoreNotice("页码范围无效");return;}
    const repeat=await scorePrompt("演奏顺序","输入“展开”处理谱面反复；不演奏反复时输入“原序”","展开");if(repeat===null)return;
    if(!["展开","原序"].includes(repeat)){scoreNotice("请选择展开或原序");return;}
    v.pageRange=range;
    scoreJob("recognize",{document_id:v.data.document_id,recording:v.data.recording,pages:Array.from({length:b-a+1},(_,i)=>a+i),audiveris:c.audiveris,tessdata:c.tessdata,project,repeats:repeat==="展开"?"expand":"written"},r=>{
        if(!r.ok){scoreNotice(r.error);return;}
        if(r.result.candidate){
            if(v.data&&v.data.recording.identity===r.result.data.recording.identity)v.candidate=r.result;
            scoreNotice("新识别结果已单独保留，现有标注和校正未覆盖");return;
        }
        scoreAttach(r.result);scoreNotice(r.result.data.occurrences.length?"匹配完成 · 对齐待校验，点击跟随播放":"识谱存在问题，请打开同步校正");
    });
}
function scorePersist(next,undoing=false){
    const v=ScoreView;if(v.saving){scoreNotice("正在保存，请稍候");return;}
    const previous=v.data,path=v.path;v.saving=true;
    const job=scoreJob("save",{workspace:path,data:next,expected:v.hash,previous},r=>{
        if(v.path!==path)return;v.saving=false;
        if(!r.ok){scoreNotice("保存失败："+r.error);return;}
        if(undoing)v.undo.pop();else v.undo.push(previous);if(v.undo.length>30)v.undo.shift();v.data=next;v.index=ScoreModel.index(next);v.hash=r.result.hash;v.flashUntil=performance.now()+200;scoreNotice("已保存");scoreWake();
    });
    if(!job)v.saving=false;
}
function scoreImageWidth(page){return Math.min(3600,Math.max(1200,Math.ceil(page.w*1.35/600)*600));}
function scoreImageKey(page){return ScoreView.data.document_id+":"+page.number+":"+scoreImageWidth(page);}
function scorePageImage(page){
    const key=scoreImageKey(page),cache=ScoreHost.images;
    if(cache.has(key))return cache.get(key);
    if(ScoreHost.failedImages.has(key))return null;
    // During zoom keep the cached resolution until a sharper copy arrives.
    const prefix=ScoreView.data.document_id+":"+page.number+":";
    let best=null;
    for(const [name,image] of cache)if(name.startsWith(prefix)&&(!best||image.Width>best.Width))best=image;
    return best;
}
// Request one PDF render per resolution and spread. The worker opens and checks
// the PDF once for the batch. Decoding completes independently of the playhead.
function scoreRenderPages(doc,width,pages){
    const h=ScoreHost,v=ScoreView;
    const items=pages.map(p=>({page:p.number,key:scoreImageKey(p)}));
    for(const item of items)h.loading.add(item.key);
    async function finish(response){
        const results=new Map(response.ok?response.result.map(r=>[r.page,r.path]):[]);
        const images=await Promise.all(items.map(async item=>{
            if(!results.has(item.page)||v.data?.document_id!==doc)return null;
            try{return await d2d.LoadImageAsyncV2(0,results.get(item.page));}
            catch(e){return null;}
        }));
        h.plan=null;
        for(const [i,item] of items.entries()){
            h.loading.delete(item.key);
            if(v.data?.document_id!==doc)continue;
            if(images[i])h.images.set(item.key,images[i]);
            else h.failedImages.add(item.key);
        }
        if(v.data?.document_id===doc&&!response.ok){
            if(v.document?.source&&!utils.IsFile(v.document.source))v.missingSource=true;
            if(!v.readerOnly)scoreNotice(response.error);
        }
        scoreTrimImages();
        scoreWake();
    }
    const job=scoreJob("render",{document_id:doc,pages:items.map(i=>i.page),width},finish);
    if(!job)finish({ok:false,error:"无法启动谱页载入任务"});
}

const SCORE_IMAGE_BYTES=256*1024*1024,SCORE_IMAGE_COUNT=12;
function scoreImages(){
    const h=ScoreHost,v=ScoreView,l=v.layout;
    if(!v.data||!l||scoreOverlay()||scoreLanding())return;
    const dir=-Math.sign(scoreDragOffset())||v.turnDirection||1;
    const current=v.follow?ScoreFollow.current:null,plan=h.plan;
    if(plan&&plan.layout===l&&plan.shown===l.shown&&plan.current===current&&plan.dir===dir&&plan.failed===h.failedImages.size)return;
    const vp=l.viewport,visible=l.spread?l.shown:l.pages.filter(p=>p.y+p.h>=vp.y&&p.y<=vp.y+vp.h);
    if(!visible.length)return;
    h.pinned=new Set(visible.map(scoreImageKey));
    const batches=new Map();
    function queue(page){
        const key=scoreImageKey(page),width=scoreImageWidth(page);
        if(h.images.has(key)){
            const img=h.images.get(key);
            h.images.delete(key);h.images.set(key,img);
        }else if(!h.loading.has(key)&&!h.failedImages.has(key)){
            if(!batches.has(width))batches.set(width,[]);
            batches.get(width).push(page);
        }
    }
    for(const p of visible)queue(p);
    // Visible pages take precedence. Repeats can make the preceding spread next.
    if([...h.pinned].every(key=>h.images.has(key))){
        const last=visible[visible.length-1];
        const ahead=l.spread?(current?scoreFollowNext(l):l.groups[last.group+dir]?.pages||[]):
            l.pages.slice(last.index+1,last.index+2);
        let room=SCORE_IMAGE_BYTES;
        for(const key of h.pinned){
            const img=h.images.get(key);
            room-=img.Width*img.Height*4;
        }
        for(const p of ahead){
            const width=scoreImageWidth(p);
            room-=width*Math.min(6000,Math.ceil(width*p.h/p.w))*4;
            if(room<0||h.pinned.size>=SCORE_IMAGE_COUNT)break;
            h.pinned.add(scoreImageKey(p));queue(p);
        }
    }
    let slots=2-[...h.jobs.values()].filter(j=>j.action==="render").length;
    for(const [width,pages] of batches){
        if(slots--<=0)return;
        scoreRenderPages(v.data.document_id,width,pages);
    }
    h.plan={layout:l,shown:l.shown,current,dir,failed:h.failedImages.size};
}
function scoreTrimImages(){
    const h=ScoreHost,images=h.images;
    let bytes=0;
    for(const img of images.values())bytes+=img.Width*img.Height*4;
    for(const [key,img] of images){
        if(images.size<=SCORE_IMAGE_COUNT&&bytes<=SCORE_IMAGE_BYTES)break;
        if(h.pinned?.has(key))continue;
        bytes-=img.Width*img.Height*4;
        images.delete(key);
    }
}
function scoreUnload(){scoreFollowPause(true);scoreCancelJobs(true);if(ScoreHost.timer)window.ClearInterval(ScoreHost.timer);ScoreHost.timer=0;}
