"use strict";
// Pure score workspace model. No player, drawing, file system, or ORCH layout dependency.
const ScoreModel=(()=>{
    const copy=v=>JSON.parse(JSON.stringify(v));
    const finite=v=>typeof v==="number"&&Number.isFinite(v);
    function rect(r){return Array.isArray(r)&&r.length===4&&r.every(finite)&&r[0]>=0&&r[1]>=0&&r[2]>0&&r[3]>0&&r[0]+r[2]<=1.000001&&r[1]+r[3]<=1.000001;}
    function validate(d){
        if(!d||d.schema_version!==1||!Number.isInteger(d.revision)||d.revision<0||!/^[a-f0-9]{64}$/.test(d.document_id)||!d.recording||typeof d.recording.identity!=="string"||!finite(d.recording.duration)||d.recording.duration<=0)throw Error("总谱数据无效");
        for(const field of ["pages","measures","occurrences","annotations","issues"])if(!Array.isArray(d[field]))throw Error("总谱数据不完整");
        const pages=new Set(),ids=new Set(),occ=new Set(),notes=new Set();
        for(const p of d.pages){if(!Number.isInteger(p.number)||p.number<1||pages.has(p.number)||!finite(p.width)||!finite(p.height)||p.width<=0||p.height<=0)throw Error("页码无效");pages.add(p.number);}
        for(const m of d.measures){if(typeof m.id!=="string"||ids.has(m.id)||!pages.has(m.page)||!rect(m.rect))throw Error("小节位置无效");ids.add(m.id);}
        let end=-1;
        for(const o of d.occurrences){
            if(typeof o.id!=="string"||occ.has(o.id)||!ids.has(o.measure_id)||!["candidate","reviewed","blocked"].includes(o.status))throw Error("演奏顺序无效");
            if(o.status!=="blocked"&&(!finite(o.start)||!finite(o.end)||o.start<end-1e-8||o.start<0||o.end<=o.start||o.end>d.recording.duration+1e-6))throw Error("录音时间无效");
            if(o.status!=="blocked")end=o.end;occ.add(o.id);
        }
        for(const a of d.annotations){if(typeof a.id!=="string"||notes.has(a.id)||!pages.has(a.page)||!rect(a.rect)||!["point","range","text"].includes(a.type)||typeof a.text!=="string"||a.text.length>10000)throw Error("标注无效");
            if(a.time!==undefined&&(!finite(a.time)||a.time<0||a.time>=d.recording.duration))throw Error("标注时间无效");
            if(a.occurrence_id&&!occ.has(a.occurrence_id))throw Error("标注关联失效");notes.add(a.id);}
        return d;
    }
    function index(d){validate(d);return {document:d,measures:new Map(d.measures.map(m=>[m.id,m])),occurrences:new Map(d.occurrences.map(o=>[o.id,o])),timed:d.occurrences.filter(o=>o.status!=="blocked")};}
    function current(idx,time,identity){
        if(!idx||identity!==idx.document.recording.identity||!finite(time))return null;
        const a=idx.timed;let lo=0,hi=a.length;
        while(lo<hi){const m=(lo+hi)>>>1;if(a[m].start<=time)lo=m+1;else hi=m;}
        const o=a[lo-1];return o&&time<o.end?o:null;
    }
    function target(idx,id,identity){const o=idx&&idx.occurrences.get(id);return o&&identity===idx.document.recording.identity&&o.status!=="blocked"?o.start:null;}
    function at(d,page,x,y){return d.measures.find(m=>m.page===page&&x>=m.rect[0]&&x<=m.rect[0]+m.rect[2]&&y>=m.rect[1]&&y<=m.rect[1]+m.rect[3])||null;}
    function normalize(x1,y1,x2,y2){const x=Math.max(0,Math.min(.998,Math.min(x1,x2))),y=Math.max(0,Math.min(.998,Math.min(y1,y2)));return [x,y,Math.max(.002,Math.min(1,Math.max(x1,x2))-x),Math.max(.002,Math.min(1,Math.max(y1,y2))-y)];}
    function edit(d,fn){const n=copy(d);fn(n);n.revision++;return validate(n);}
    function annotation(d,a){return edit(d,n=>{const i=n.annotations.findIndex(v=>v.id===a.id);if(i<0)n.annotations.push(copy(a));else n.annotations[i]=copy(a);});}
    function remove(d,id){return edit(d,n=>{n.annotations=n.annotations.filter(a=>a.id!==id);});}
    function calibrate(d,id,time){
        if(!finite(time)||time<0||time>=d.recording.duration)throw Error("绑定时间无效");
        return edit(d,n=>{
            const i=n.occurrences.findIndex(o=>o.id===id);if(i<0)throw Error("小节不存在");
            const anchor=n.occurrences[i];if(!finite(anchor.score_start))throw Error("缺少小节时值，请先识谱");
            const points=(n.manual_anchors||[]).filter(a=>a.id!==id);points.push({id,score:anchor.score_start,time});points.sort((a,b)=>a.score-b.score);
            for(let j=1;j<points.length;j++)if(points[j].score<=points[j-1].score||points[j].time<=points[j-1].time)throw Error("同步点顺序冲突");
            n.manual_anchors=points;
            // Only interpolate between explicit anchors; a single point updates its boundary, not an invented tempo.
            anchor.start=time;anchor.status="reviewed";
            if(i>0&&n.occurrences[i-1].status!=="blocked")n.occurrences[i-1].end=time;
            for(let j=1;j<points.length;j++){
                const a=points[j-1],b=points[j],map=q=>a.time+(q-a.score)*(b.time-a.time)/(b.score-a.score);
                for(const o of n.occurrences)if(o.score_start>=a.score&&o.score_end<=b.score){o.start=map(o.score_start);o.end=map(o.score_end);o.status="reviewed";}
            }
        });
    }
    function split(d,id,ratio=.5){
        if(!finite(ratio)||ratio<=.05||ratio>=.95)throw Error("拆分位置需在小节内部");
        return edit(d,n=>{
            const i=n.measures.findIndex(m=>m.id===id);if(i<0)throw Error("小节不存在");
            const m=n.measures[i],newId=id+"-split-"+n.revision,[x,y,w,h]=m.rect;
            m.rect=[x,y,w*ratio,h];m.user_geometry=true;
            n.measures.splice(i+1,0,{...copy(m),id:newId,label:m.label+"b",rect:[x+w*ratio,y,w*(1-ratio),h]});
            const occurrences=[];
            for(const o of n.occurrences){occurrences.push(o);if(o.measure_id===id){o.status="blocked";o.start=o.end=null;occurrences.push({...copy(o),id:o.id+"-split-"+n.revision,measure_id:newId});}}
            n.occurrences=occurrences;n.issues.push({page:m.page,measure_id:id,kind:"split",message:"已拆分区域，请校正两个小节的录音起止位置"});
        });
    }
    function merge(d,id){return edit(d,n=>{
        const i=n.measures.findIndex(m=>m.id===id),a=n.measures[i],b=n.measures[i+1];
        if(!a||!b||a.page!==b.page||a.system!==b.system)throw Error("只能合并同一谱表系统中的相邻小节");
        const left=Math.min(a.rect[0],b.rect[0]),top=Math.min(a.rect[1],b.rect[1]);
        a.rect=[left,top,Math.max(a.rect[0]+a.rect[2],b.rect[0]+b.rect[2])-left,Math.max(a.rect[1]+a.rect[3],b.rect[1]+b.rect[3])-top];a.user_geometry=true;
        const merged=[],remap=new Map();
        for(let j=0;j<n.occurrences.length;j++){
            const o=n.occurrences[j];if(o.measure_id===id){const next=n.occurrences[j+1];if(!next||next.measure_id!==b.id||next.pass!==o.pass)throw Error("反复顺序不允许直接合并");
                if(o.status==="blocked"||next.status==="blocked"){o.status="blocked";o.start=o.end=null;}else o.end=next.end;
                o.score_end=next.score_end;remap.set(next.id,o.id);j++;}else if(o.measure_id===b.id)throw Error("演奏顺序不允许直接合并");merged.push(o);
        }
        n.occurrences=merged;n.measures.splice(i+1,1);for(const note of n.annotations)if(remap.has(note.occurrence_id))note.occurrence_id=remap.get(note.occurrence_id);
    });}
    function reorder(d,order){return edit(d,n=>{
        if(!Array.isArray(order)||!order.length)throw Error("演奏顺序不能为空");
        const map=new Map(n.measures.map(m=>[m.id,m])),counts={};
        n.occurrences=order.map((id,i)=>{if(!map.has(id))throw Error("未知小节："+id);counts[id]=(counts[id]||0)+1;return {id:"order-"+n.revision+"-"+i,measure_id:id,pass:counts[id],start:null,end:null,status:"blocked"};});
        for(const note of n.annotations)delete note.occurrence_id;
        n.manual_anchors=[];n.issues.push({kind:"order",message:"演奏顺序已改变；请重新匹配或明确绑定录音区间"});
    });}
    return {copy,rect,validate,index,current,target,at,normalize,edit,annotation,remove,calibrate,split,merge,reorder};
})();
if(typeof module!=="undefined")module.exports=ScoreModel;
