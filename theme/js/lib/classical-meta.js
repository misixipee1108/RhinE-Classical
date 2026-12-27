"use strict";
// Read only. Explicit $meta avoids title-format remapping of composer/artist fields.
const ClassicalMeta = { fields:{}, headline:"", credits:"" };
const CLASSICAL_TAGS = {composer:["COMPOSER"],work:["WORK","GROUPING"],movement:["MOVEMENT","MOVEMENTNAME"],
    conductor:["CONDUCTOR"],orchestra:["ORCHESTRA"],soloist:["SOLOIST"],ensemble:["ENSEMBLE"],title:["TITLE"],artist:["ARTIST"],
    album:["ALBUM"],genre:["GENRE"],edition:["EDITION","VERSION"],layout:["CLASSICAL_ENSEMBLE","ORCHESTRA_LAYOUT"]};
function classicalEnsembleFor(fields,scoreLayout) {
    if(["symphony","chamber","solo"].includes(scoreLayout))return scoreLayout;
    const f=fields||{},explicit=String(f.layout||"").trim().toLowerCase();
    if(["symphony","chamber","solo"].includes(explicit))return explicit;
    const work=[f.work,f.title,f.album,f.genre].filter(Boolean).join(" ").toLowerCase();
    const ensemble=String(f.ensemble||"").toLowerCase();
    // A concerto remains orchestral even if SOLOIST is present. Never classify from audio.
    if(/symphon|sinfon|concerto|交响|交響|协奏|協奏/.test(work))return "symphony";
    if(/quartet|quintet|sextet|septet|octet|trio|chamber|重奏|室内|室內/.test(work+" "+ensemble))return "chamber";
    if(f.orchestra||/orchestra|philharm|管弦|交响|交響/.test(ensemble))return "symphony";
    if(/solo|unaccompanied|独奏|獨奏|无伴奏|無伴奏/.test(work+" "+ensemble))return "solo";
    if(/sonata|奏鸣曲|奏鳴曲/.test(work))return /violin|cello|flute|clarinet|小提琴|大提琴|长笛|單簧|单簧/.test(work)?"chamber":"solo";
    if(/piano|keyboard|钢琴|鋼琴/.test(work)&&/étude|etude|prelude|nocturne|练习曲|練習曲|前奏曲|夜曲/.test(work))return "solo";
    return "symphony"; // Unknown metadata retains the normal orchestral default; manual buttons remain.
}
function classicalReadMeta(handle, mapping) {
    const out={};
    for (const key of Object.keys(CLASSICAL_TAGS)) {
        out[key]="";
        const tags=mapping && Array.isArray(mapping[key])?mapping[key]:CLASSICAL_TAGS[key];
        if (!handle) continue;
        for (const tag of tags.slice(0,8)) {
            if (typeof tag!=="string" || !/^[A-Za-z0-9_ ]{1,64}$/.test(tag)) continue;
            try { const value=fb.TitleFormat("$meta("+tag+")").EvalWithMetadb(handle).trim();
                if(value && value!=="?") {out[key]=value;break;} } catch(e) { /* optional tag */ }
        }
    }
    return out;
}
function classicalMetaRefresh(handle) {
    let map={};
    try { const v=getSetting("classicalTagMap",{});map=typeof v==="string"?JSON.parse(v):v; } catch(e) { /* defaults */ }
    const f=classicalReadMeta(handle,map); ClassicalMeta.fields=f;
    ClassicalMeta.headline=[f.composer,f.work||f.title,f.movement].filter(Boolean).join(" · ");
    if (!ClassicalMeta.headline && handle) ClassicalMeta.headline=handle.Path.split(/[\\/]/).pop();
    ClassicalMeta.credits=[f.conductor,f.orchestra||f.ensemble,f.soloist].filter(Boolean).join(" · ") || f.artist;
}
function classicalDrawMeta(gr,x,y,w) {
    if (!ClassicalMeta.headline) return;
    text(gr,ClassicalMeta.headline,9,500,C["fg-soft"],x,y,w,dp(17));
    if (ClassicalMeta.credits) text(gr,ClassicalMeta.credits,8,400,C["text-muted"],x,y+dp(17),w,dp(15));
}
