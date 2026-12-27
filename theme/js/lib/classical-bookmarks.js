"use strict";
// User data lives outside the deployed theme. Never read files during paint or timer ticks.
const BookmarkStore={document:null,raw:null,error:"",identity:"",slots:[null,null,null,null,null]};
function bookmarkFile(){return fb.ProfilePath+"audio-archive-listening.json";}
function bookmarkValidate(document){
    if(!document||document.schema_version!==1||!Array.isArray(document.recordings))throw Error("书签文件格式无效");
    const seen=new Set();
    for(const row of document.recordings){
        if(!row||typeof row.identity!=="string"||seen.has(row.identity)||!Array.isArray(row.slots)||row.slots.length!==5)throw Error("书签录音或槽位无效");
        const identity=JSON.parse(row.identity);
        if(!Array.isArray(identity)||identity.length!==4||typeof identity[0]!=="string"||!Number.isSafeInteger(identity[1])||identity[1]<0||!Number.isSafeInteger(identity[2])||identity[2]<=0||!Number.isFinite(identity[3])||identity[3]<=0)throw Error("书签录音身份无效");
        seen.add(row.identity);
        for(const slot of row.slots)if(slot!==null&&(!slot||!segmentRange(slot.a,slot.b,identity[3])||slot.a<0||slot.b>identity[3]||(slot.section!==undefined&&(typeof slot.section!=="string"||!/^[a-z][a-z0-9_]{0,63}$/.test(slot.section)))))throw Error("书签范围无效");
    }
    return document;
}
function bookmarkRead(){
    const file=bookmarkFile();
    if(!utils.IsFile(file))return {raw:null,document:{schema_version:1,recordings:[]}};
    const raw=utils.ReadTextFile(file,65001);if(raw.length>8*1024*1024)throw Error("书签文件过大");
    return {raw,document:bookmarkValidate(JSON.parse(raw))};
}
function bookmarkLoad(){
    const store=BookmarkStore,c=listeningContext();store.identity=c.identity;store.error="";
    try {Object.assign(store,bookmarkRead());}catch(e){store.document=null;store.raw=null;store.error=String(e);console.log("Listening bookmarks: "+e);}
    const row=store.document&&store.document.recordings.find(r=>r.identity===c.identity);
    store.slots=row?row.slots.slice():[null,null,null,null,null];
}
function bookmarkSlots(){return BookmarkStore.identity===Segments.identity?BookmarkStore.slots:[null,null,null,null,null];}
function bookmarkWrite(slot,value){
    const c=listeningContext(),store=BookmarkStore;
    if(!listeningValid(c)||c.identity!==store.identity||store.error||!Number.isInteger(slot)||slot<0||slot>=5)return false;
    try {
        const latest=bookmarkRead();
        // Refuse stale writers; no silent clobber if another instance changed the file.
        if(latest.raw!==store.raw)throw Error("书签文件已改变，请重新载入曲目后再试");
        const document=JSON.parse(JSON.stringify(latest.document));let row=document.recordings.find(r=>r.identity===c.identity);
        if(!row){row={identity:c.identity,slots:[null,null,null,null,null]};document.recordings.push(row);}
        row.slots[slot]=value;bookmarkValidate(document);
        const raw=JSON.stringify(document,null,1),file=bookmarkFile();
        if(latest.raw!==null){utils.WriteTextFile(file+".bak",latest.raw,false);if(utils.ReadTextFile(file+".bak",65001)!==latest.raw)throw Error("书签备份失败");}
        utils.WriteTextFile(file,raw,false);
        if(utils.ReadTextFile(file,65001)!==raw)throw Error("书签写入校验失败");
        Object.assign(store,{raw,document,slots:row.slots.slice(),error:""});return true;
    }catch(e){store.error=String(e);console.log("Listening bookmark save: "+e);return false;}
}
function bookmarkSave(slot){
    const s=Segments,c=listeningContext();
    if(!s.range||s.draft||!listeningValid(c))return;
    const value={...s.range};if(Listening.focus)value.section=Listening.focus;
    if(bookmarkWrite(slot,value)){
        s.save=false;s.confirm=null;s.flashSlot=slot;s.flashAt=performance.now();segmentNotice("已保存到 "+SEGMENT_NUMERALS[slot]);
    }else segmentNotice("保存失败，请检查书签文件或重新载入曲目",3000);
}
function bookmarkClick(slot){
    const c=listeningContext();if(!segmentSync(c)||BookmarkStore.identity!==c.identity)return;
    const saved=bookmarkSlots()[slot];
    if(Segments.save){
        if(saved){Segments.confirm={action:"replace",slot,identity:c.identity};segmentChanged();}else bookmarkSave(slot);
    }else if(saved){
        segmentCancel();Segments.range={a:saved.a,b:saved.b};Segments.confirm=null;
        if(saved.section&&c.sections.some(s=>s.id===saved.section))listeningSelect(saved.section,false);
        segmentPlayerStart("bookmark",Segments.range,slot);segmentChanged();
    }else segmentNotice("先选择片段，再保存");
}
function bookmarkConfirm(){
    const pending=Segments.confirm,c=listeningContext();if(!pending||pending.identity!==c.identity||!listeningValid(c))return;
    if(pending.action==="replace")bookmarkSave(pending.slot);
    else if(bookmarkWrite(pending.slot,null)){Segments.confirm=null;Segments.save=false;segmentNotice("已删除书签 "+SEGMENT_NUMERALS[pending.slot]);}
    else segmentNotice("删除失败，原书签未确认删除",3000);
}
function bookmarkMenu(a,x,y){
    if(!a||a.id!=="segment-action"||!a.data.id.startsWith("slot-"))return false;
    const c=listeningContext(),slot=Number(a.data.id.slice(5));
    if(!listeningValid(c)||!bookmarkSlots()[slot])return true;
    const menu=window.CreatePopupMenu();menu.AppendMenuItem(0,1,"删除书签 "+SEGMENT_NUMERALS[slot]);
    if(menu.TrackPopupMenu(x,y,0)===1){Segments.save=false;Segments.confirm={action:"delete",slot,identity:c.identity};segmentChanged();}
    return true;
}
