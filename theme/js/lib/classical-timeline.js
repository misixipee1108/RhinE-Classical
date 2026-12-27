"use strict";
// Activity and ambient audio are independent. This module has no AUDIO/Hall.light dependencies.
const ClassicalTimeline = { data:null, bound:"", error:"", notice:"", candidate:false };
function classicalLocalPath(path) { return typeof path==="string"?path.replace(/^file:\/\//i,"").replace(/\//g,"\\").toLowerCase():""; }
function classicalRecordingMatches(recording,handle) {
    return !!(recording && handle && typeof recording.path==="string" &&
        classicalLocalPath(recording.path)===classicalLocalPath(handle.Path || handle.RawPath) &&
        recording.subsong===(handle.SubSong || 0) && Number.isFinite(recording.duration_sec) &&
        Number.isFinite(handle.Length) && Math.abs(recording.duration_sec-handle.Length)<=.1 &&
        Number.isSafeInteger(recording.file_size) && recording.file_size>0 && recording.file_size===handle.FileSize);
}
function classicalTrackKey(h) { return h ? JSON.stringify([h.RawPath,h.SubSong || 0]) : ""; }
function classicalTimelineClear() { ClassicalTimeline.data=null; ClassicalTimeline.bound=""; ClassicalTimeline.error=""; ClassicalTimeline.notice=""; ClassicalTimeline.candidate=false; }
function classicalTimelineCompile(data, ids) {
    if (!data || data.schema_version!==1 || !["test","score_aligned"].includes(data.mode) || data.time_domain!=="recording") throw Error("Expected recording-time test/aligned timeline");
    if (!["symphony","chamber","solo"].includes(data.layout) || !Number.isFinite(data.duration_sec) || data.duration_sec<=0) throw Error("Invalid timeline layout/duration");
    if (!Array.isArray(data.events) || data.events.length>100000) throw Error("Invalid event list");
    const groups=new Map();
    for(const e of data.events) {
        if (!e || !ids.includes(e.section) || !Number.isFinite(e.start_sec) || !Number.isFinite(e.end_sec) || e.start_sec<0 || e.end_sec<=e.start_sec || e.end_sec>data.duration_sec) throw Error("Invalid interval or unknown section");
        if (!groups.has(e.section)) groups.set(e.section,[]);
        groups.get(e.section).push([e.start_sec,e.end_sec]);
    }
    for(const [id,values] of groups) {
        values.sort((a,b)=>a[0]-b[0]);const merged=[];
        for(const v of values) {const last=merged[merged.length-1];if(last && v[0]<=last[1]) last[1]=Math.max(last[1],v[1]);else merged.push(v.slice());}
        groups.set(id,merged);
    }
    return {mode:data.mode,layout:data.layout,duration:data.duration_sec,groups,
        reviewed:!!(data.alignment && data.alignment.reviewed===true)};
}
function classicalTimelineAttach(data, handle, ids) {
    classicalTimelineClear();
    try {
        if (!handle || typeof handle.RawPath!=="string" || !handle.RawPath) throw Error("Start playback before enabling a timeline");
        const compiled=classicalTimelineCompile(data,ids);
        if(data.mode==="score_aligned") {
            const r=data.recording;
            if (!classicalRecordingMatches(r,handle) || Math.abs(data.duration_sec-r.duration_sec)>.1) throw Error("Recording identity mismatch");
        }
        ClassicalTimeline.data=compiled;ClassicalTimeline.bound=classicalTrackKey(handle);
        return true;
    } catch(e) {ClassicalTimeline.error=String(e);console.log("Classical timeline: "+e);return false;}
}
// The hall consumes the same recording-time intervals as a registered MusicXML
// timeline. Calibration shifts a view of those intervals, never the source.
function classicalTimelineCalibrate(seconds){
    const d=ClassicalTimeline.data;
    if(!d||d.mode!=="score_aligned"||(d.offset||0)===seconds)return;
    const original=d.original||d.groups;
    const groups=seconds?new Map():original;
    if(seconds)for(const [section,spans] of original){
        const shifted=[];
        for(const [a,b] of spans){
            const start=Math.max(0,a-seconds),end=Math.min(d.duration,b-seconds);
            if(start<end)shifted.push([start,end]);
        }
        if(shifted.length)groups.set(section,shifted);
    }
    // A fresh object also invalidates the listening panel's cached entry markers.
    ClassicalTimeline.data={...d,original,groups,offset:seconds};
}
function classicalFollowAttach(activity,handle){
    const t=ClassicalTimeline;
    if(!handle||!activity?.events?.length||!classicalRecordingMatches(activity.recording,handle))return false;
    if(t.data?.mode==="test"||t.data?.reviewed)return false;
    if(activity.layout!=="symphony"||(Hall.effectiveTemplate||Hall.template)!=="symphony")return false;
    const ids=Hall.layout.sections.map(s=>s.id);
    if(!classicalTimelineAttach(activity,handle,ids))return false;
    t.data.follow=true;t.candidate=true;
    return true;
}
function classicalTimelineAt(seconds,handle,playing,layout) {
    const d=ClassicalTimeline.data;
    const empty={source:"layout",sections:[],time:seconds};
    if(!d || !playing || classicalTrackKey(handle)!==ClassicalTimeline.bound || layout!==d.layout) return empty;
    const result={source:d.mode==="test"?"test":d.reviewed?"score_sync":"score_unreviewed",sections:[],time:seconds};
    if(!Number.isFinite(seconds) || seconds<0 || seconds>=d.duration) return result;
    for(const [id,values] of d.groups) {
        let lo=0,hi=values.length;
        while(lo<hi) {const mid=(lo+hi)>>>1;if(values[mid][0]<=seconds)lo=mid+1;else hi=mid;}
        if(lo && seconds<values[lo-1][1]) result.sections.push(id);
    }
    return result;
}
// Only explicit local filenames, no arbitrary paths or automatic network requests.
function classicalLoadTimelineFile(name,handle,ids) {
    classicalTimelineClear();
    try {
        if(!/^[a-zA-Z0-9_-]+\.json$/.test(name)) throw Error("Invalid timeline filename");
        const raw=utils.ReadTextFile(THEME_ROOT+"assets\\classical\\timelines\\"+name,65001);
        if(raw.length>8*1024*1024) throw Error("Timeline too large");
        return classicalTimelineAttach(JSON.parse(raw),handle,ids);
    } catch(e) {ClassicalTimeline.error=String(e);console.log("Classical timeline: "+e);return false;}
}
function classicalStartDemo() {
    // Synthetic events begin at the current playhead, including late in a long movement.
    // Each template uses its own IDs; no unknown-part filtering is applied to real scores.
    if (!fb.IsPlaying) {
        classicalTimelineClear();
        ClassicalTimeline.error="Start playback before enabling a timeline";
        return false;
    }
    const layout=Hall.effectiveTemplate || Hall.template || "symphony";
    const ids=Hall.layout.sections.map(s=>s.id), start=Number.isFinite(fb.PlaybackTime)?fb.PlaybackTime:0;
    let data;
    try {
        data=JSON.parse(utils.ReadTextFile(THEME_ROOT+"assets\\classical\\timelines\\test-events.json",65001));
        if(layout!=="symphony") data={schema_version:1,mode:"test",time_domain:"recording",layout,
            duration_sec:Math.max(15,ids.length*5+5),events:ids.map((section,i)=>({section,start_sec:i*5,end_sec:i*5+4}))};
        data.duration_sec+=start;
        data.events=data.events.map(e=>({...e,start_sec:e.start_sec+start,end_sec:e.end_sec+start}));
        return classicalTimelineAttach(data,fb.GetNowPlaying(),ids);
    } catch(e) {classicalTimelineClear();ClassicalTimeline.error=String(e);console.log("Classical timeline: "+e);return false;}
}
function classicalToggleDemo() {
    if(ClassicalTimeline.data && ClassicalTimeline.data.mode==="test") classicalTimelineClear();
    else classicalStartDemo();
    window.Repaint();clock.wake();
}

// Files are read at track/load actions only, never in a paint or animation callback.
function classicalScoreLoad(handle,preview=false) {
    classicalTimelineClear();
    if(!handle) {ClassicalTimeline.notice="stopped";return false;}
    try {
        const root=THEME_ROOT+"assets\\classical\\timelines\\";
        const indexRaw=utils.ReadTextFile(root+"recordings.json",65001);
        if(indexRaw.length>1024*1024) throw Error("Recording index too large");
        const index=JSON.parse(indexRaw);
        if(index.schema_version!==1 || !Array.isArray(index.recordings) || index.recordings.length>1000) throw Error("Invalid recording index");
        const matches=index.recordings.filter(r=>r && classicalLocalPath(r.path)===classicalLocalPath(handle.Path || handle.RawPath) && r.subsong===(handle.SubSong || 0));
        if(!matches.length) {ClassicalTimeline.notice="no-score";return false;}
        if(matches.length!==1 || !/^[a-zA-Z0-9_-]+\.json$/.test(matches[0].file)) throw Error("Ambiguous or invalid recording entry");
        const raw=utils.ReadTextFile(root+matches[0].file,65001);
        if(raw.length>8*1024*1024) throw Error("Timeline too large");
        const data=JSON.parse(raw);
        if(data.mode!=="score_aligned" || !classicalRecordingMatches(data.recording,handle)) throw Error("Recording identity mismatch; regenerate/rebind offline");
        const layout=JSON.parse(utils.ReadTextFile(THEME_ROOT+"assets\\classical\\layouts\\"+
            (["symphony","chamber","solo"].includes(data.layout)?data.layout:"invalid")+".json",65001));
        const ids=hallValidate(layout).sections.map(s=>s.id);
        classicalTimelineCompile(data,ids);
        if(!preview && !(data.alignment && data.alignment.reviewed===true)) {
            ClassicalTimeline.notice="review-required";ClassicalTimeline.candidate=true;return false;
        }
        if(!classicalTimelineAttach(data,handle,ids))return false;
        ClassicalTimeline.candidate=!(data.alignment && data.alignment.reviewed===true);
        return true;
    } catch(e) {ClassicalTimeline.error=String(e);console.log("Classical score: "+e);return false;}
}
function classicalScoreTrackChanged() {
    const h=fb.IsPlaying?fb.GetNowPlaying():null;
    // Production view follows the exact matching recording automatically. Keep review provenance;
    // enabling an existing candidate is not equivalent to declaring its alignment reviewed.
    classicalScoreLoad(h,true);
    if(h && typeof classicalEnsembleFor==="function") {
        const fields=classicalReadMeta(h),layout=classicalEnsembleFor(fields,ClassicalTimeline.data&&ClassicalTimeline.data.layout);
        hallLoad(layout);
        if(ClassicalTimeline.candidate)console.log("Classical score: automatic playback of matched alignment; review flag remains unreviewed.");
    }
}
function classicalToggleScore() {
    if(ClassicalTimeline.data && ClassicalTimeline.data.mode==="score_aligned") {
        if(Hall.effectiveTemplate!==ClassicalTimeline.data.layout) hallChoose(ClassicalTimeline.data.layout);
        else classicalTimelineClear();
    }
    else {
        const h=fb.IsPlaying?fb.GetNowPlaying():null;
        if(classicalScoreLoad(h,true) && Hall.effectiveTemplate!==ClassicalTimeline.data.layout) hallChoose(ClassicalTimeline.data.layout);
    }
    window.Repaint();clock.wake();
}
