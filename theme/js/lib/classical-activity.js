"use strict";
// Independent overlay. The chart uses section boundaries, not individual seats.
function hallDrawActivity(gr,geometry,activity) {
    if(geometry && geometry.hall25d) {
        orchestraDrawActivity(gr,geometry,activity,{time:fb.PlaybackTime,playing:fb.IsPlaying,
            reduce:typeof REDUCE_MOTION!=="undefined" && REDUCE_MOTION,selected:Hall.selected,
            hot:typeof hover!=="undefined" && hover && hover.id==="hall-section"?hover.data:""});
        return;
    }
    if(geometry && geometry.chart) {
        chartDrawActivity(gr,geometry,activity,{time:fb.PlaybackTime,playing:fb.IsPlaying,
            reduce:typeof REDUCE_MOTION!=="undefined" && REDUCE_MOTION,selected:Hall.selected,
            hot:typeof hover!=="undefined" && hover && hover.id==="hall-section"?hover.data:""});
        return;
    }
    if(!geometry || !activity.sections.length) return;
    for(const item of geometry.sections) {
        if(!activity.sections.includes(item.s.id)) continue;
        for(const p of item.seats) {
            const r=dp(7)*item.s.size;
            box(gr,p[0]-r,p[1]-r*.7,2*r,1.4*r,C.accent,Math.max(HAIR,dp(2)));
        }
        gr.FillSolidRect(item.p[0]-dp(12),item.p[1]-item.sh*.5-dp(4),dp(24),dp(3),C.accent);
    }
}
