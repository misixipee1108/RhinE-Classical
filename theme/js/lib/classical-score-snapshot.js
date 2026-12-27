"use strict";
// Shared by the playlist manager and reader; snapshot handles now, never retain playlist indices.
function scoreTagMap(){
    try{
        const value=getSetting("classicalTagMap",{});
        return (typeof value==="string"?JSON.parse(value):value)||{};
    }catch(e){return {};}
}
// Keep the original fields separate. A performer credit is not a composer credit.
const SCORE_TAGS={
    composer:["COMPOSER","作曲家","作曲","TCOM"],work:["WORK","WORKTITLE","WORK TITLE","作品","GROUPING"],
    albumartist:["ALBUM ARTIST","ALBUMARTIST","ALBUM_ARTIST"],composersort:["COMPOSERSORT","COMPOSER SORT"],
    subtitle:["SUBTITLE","PART","TIT3"],grouping:["GROUPING","CONTENTGROUP"],opus:["OPUS","WORKNUMBER"],
    tracknumber:["TRACKNUMBER","TRACK"],discnumber:["DISCNUMBER","DISC"]
};
const SCORE_FIELDS=["composer","work","movement","title","orchestra","ensemble","edition","album","artist",
    "albumartist","composersort","subtitle","grouping","opus","tracknumber","discnumber"];
function scoreTagFormat(key,mapping){
    const tags=Array.isArray(mapping[key])?mapping[key]:SCORE_TAGS[key]||CLASSICAL_TAGS[key];
    return tags.slice(0,8).filter(t=>typeof t==="string"&&/^[A-Za-z0-9_ \u3400-\u9fff-]{1,64}$/.test(t))
        .reduceRight((tail,tag)=>"$if2($meta("+tag+"),"+tail+")","");
}
function scoreExtraTags(h,meta){
    if(!h.GetFileInfo||meta.composer&&meta.work&&h.Length<1200)return;
    // Only retain short musical clues from unusual fields. Never forward a tag dump.
    try{
        const info=h.GetFileInfo(),seen=new Set(Object.values(meta)),extra=[],names=[];
        for(let i=0;info&&i<info.MetaCount;i++){
            const key=info.MetaName(i);
            if(/lyrics|replaygain|picture|artwork|url|copyright|musicbrainz|^date$/i.test(key))continue;
            for(let j=0;j<Math.min(6,info.MetaValueCount(i));j++){
                const value=String(info.MetaValue(i,j)).trim();
                if(!value||seen.has(value))continue;
                if(/^cuesheet$/i.test(key)){
                    if(!h.SubSong&&value.length<=65536)meta.cuesheet=value;
                    continue;
                }
                if(value.length>350||extra.length>=8||/https?:\/\/|[\\\/]{2}/i.test(value))continue;
                if(/compos|author|work|title|artist|group|作曲|作品|曲名/i.test(key)||
                    /symphon|sinfon|concerto|sonat|quartet|交[响響]|[协協]奏|奏[鸣鳴]|\b(?:op|bwv|kv?|hob|rv)\.?\s*\d/i.test(value)){
                    extra.push(value);seen.add(value);
                }else if(names.length<6&&/^[a-zÀ-ž\u3400-\u9fff ,.'-]{2,60}$/i.test(value)){
                    names.push(value);
                }
            }
        }
        if(extra.length)meta.hints=extra;
        if(names.length)meta.local_names=names;
    }catch(e){ /* Handles without file info still supply the batch fields. */ }
}
function scoreRecordingFile(h){
    if(!h)return null;const path=String(h.Path||h.RawPath||"").replace(/^file:\/\//i,"").replace(/\//g,"\\").toLowerCase();
    if(!/^(?:[a-z]:\\|\\\\)/i.test(path)||!(h.Length>0)||!(h.FileSize>0))return null;
    const recording={path,subsong:h.SubSong||0,size:h.FileSize,duration:h.Length};recording.identity=JSON.stringify([path,recording.subsong,recording.size,recording.duration]);
    return recording;
}
function scoreAcquireRecord(h,metadata=null){
    const recording=scoreRecordingFile(h);
    if(!recording)return null;
    const meta=metadata||{};
    if(!metadata){
        const mapping=scoreTagMap();
        for(const key of SCORE_FIELDS){
            const format=scoreTagFormat(key,mapping);
            meta[key]=format?String(fb.TitleFormat(format).EvalWithMetadb(h)||"").replace(/^\?$/,"").trim():"";
        }
    }
    scoreExtraTags(h,meta);
    return {recording,meta};
}
function scoreAcquirePlaylist(index,positions=null){
    if(index<0)return [];
    const records=[],items=plman.GetPlaylistItems(index),fields={},mapping=scoreTagMap();
    if(!items.Count)return [];
    for(const key of SCORE_FIELDS){
        const format=scoreTagFormat(key,mapping);
        fields[key]=format?fb.TitleFormat(format).EvalWithMetadbs(items):[];
    }
    for(let i=0;i<items.Count;i++){
        const meta={};
        for(const key of Object.keys(fields))meta[key]=String(fields[key][i]||"").replace(/^\?$/,"").trim();
        const r=scoreAcquireRecord(items[i],meta);
        if(!r)continue;
        if(positions)positions.push(i);
        records.push(r);
    }
    return records;
}
function scorePlaylistInfo(index){
    if(index<0)return {name:"暂无歌单",count:0,focus:-1,playing:false};
    const count=plman.PlaylistItemCount(index),loc=plman.GetPlayingItemLocation();
    const playing=loc.IsValid&&loc.PlaylistIndex===index;
    const focus=playing?loc.PlaylistItemIndex:count?plman.GetPlaylistFocusItemIndex(index):-1;
    return {name:plman.GetPlaylistName(index),count,focus,playing};
}
function scorePlaylistSnapshot(index){
    const positions=[],info=scorePlaylistInfo(index),records=scoreAcquirePlaylist(index,positions);
    return {...info,positions,records};
}
// Retry can upgrade an old job whose snapshot did not include album fields.
// Never substitute the currently playing track for a missing recording.
function scoreRereadTags(records){
    const missing=new Set(records.filter(r=>!r.disc_tracks&&!r.source).map(r=>r.recording.identity));
    const updated=new Map();
    for(const list of [()=>plman.GetPlaylistItems(plman.ActivePlaylist),()=>fb.GetLibraryItems()]){
        if(!missing.size)break;
        let items;
        try{items=list();}catch(e){continue;}
        for(let i=0;items&&i<items.Count&&missing.size;i++){
            const h=items[i],id=scoreRecordingFile(h)?.identity;
            if(!missing.has(id))continue;
            updated.set(id,scoreAcquireRecord(h));missing.delete(id);
        }
    }
    return records.map(r=>updated.get(r.recording.identity)||r);
}
// Keep a complete title intact. For movement-only titles the album often carries the work.
function scoreTrackParts(m,album=m.album||"",fallback=""){
    const title=m.title||"",work=m.work||"",movement=m.movement||"";
    const norm=s=>s.toLowerCase().replace(/[\s.:：·,，'“”"–—-]/g,"");
    const name=title||movement,head=work||album;
    if(!name)return {title:work||fallback,context:"",part:""};
    const split=name.match(/^(.+)(?:[:：]|\s[-–—·])\s*((?:[IVXLCDM]+|\d{1,2})[.、:)\s-].+|第.+[乐樂]章.*)$/i);
    if(split)return {title:name,context:split[1].trim(),part:split[2]};
    const complete={title:name,context:"",part:""};
    const workTitle=/symphon|sinfon|concerto|sonat|交[响響]曲|[協协]奏曲/i.test(title);
    if(movement&&title&&(norm(title)===norm(head)||workTitle)){
        if(norm(title).includes(norm(movement)))return complete;
        return {title:title+" · "+movement,context:title,part:movement};
    }
    if(!head||norm(name).includes(norm(head))||workTitle)return complete;
    const numbered=/^(?:[IVXLCDM]+|\d{1,2})[.、:)-]|^第.+[乐樂]章/i.test(name);
    const tempo=/^(?:(?:[IVXLCDM]+|\d{1,2})\s+)?(?:adagio|allegro|allegretto|andante|andantino|moderato|lento|largo|presto|vivace|scherzo|menuetto|finale|molto|grave|maestoso|rondo|introduction)\b/i.test(name);
    if(!work&&!movement&&!numbered&&!tempo)return complete;
    return {title:head+" · "+name,context:head,part:name};
}
// Keep the live playlist context separate from the immutable picker snapshot.
function scoreRefreshPlaylist(){
    if(typeof plman==="undefined"||typeof STATE!=="undefined"&&STATE.view!=="score")return;
    const active=scorePlaylistInfo(plman.ActivePlaylist),loc=plman.GetPlayingItemLocation();
    const index=loc.IsValid?loc.PlaylistIndex:plman.ActivePlaylist;
    const list=index===plman.ActivePlaylist?active:scorePlaylistInfo(index),rows=[];
    if(list.count){
        const items=plItems(index),first=Math.max(0,Math.min(list.focus-2,items.Count-5));
        const mapping=scoreTagMap(),keys=["title","work","movement","album"];
        const format=fb.TitleFormat(keys.map(k=>scoreTagFormat(k,mapping)).join("\u0001"));
        for(let i=first;i<Math.min(first+5,items.Count);i++){
            const h=items[i],values=format.EvalWithMetadb(h).split("\u0001"),meta={};
            keys.forEach((key,j)=>{meta[key]=(values[j]||"").replace(/^\?$/,"").trim();});
            const parts=scoreTrackParts(meta,meta.album,String(h.Path||"").split(/[\\/]/).pop());
            rows.push({index:i,...parts,duration:h.Length,identity:scoreRecordingFile(h)?.identity});
        }
    }
    ScoreView.playlist={active,list,index,rows};
    scoreWake();
}
