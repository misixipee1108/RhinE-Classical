// Read visible state only. Login, legal acknowledgement, and challenges belong to the visitor.
(() => {
    if (document.readyState === "loading" || !document.body) return "loading";
    const text = document.body.innerText.slice(0, 12000);
    if (/I understand|I accept|I agree|confirm (?:your|that)|verify (?:you|that)|security check|captcha|我已了解|我同意|验证您|人機驗證/i.test(text) ||
        document.querySelector('input[type="password"],iframe[src*="captcha"],iframe[src*="challenges.cloudflare.com"]'))
        return "user";
    if (/please wait|download (?:will (?:begin|start)|in \d+)|\d+\s*seconds? (?:left|remaining)|请等待|請稍候|\d+\s*秒|秒后|秒後/i.test(text))
        return "timer";
    if (/redirecting|please enable javascript|checking your browser|just a moment/i.test(text)) return "loading";
    // Only the displayed ordinary download link, after any waiting period has finished.
    for (const a of document.querySelectorAll("a[href]")) {
        if (!/^(?:click here to (?:continue (?:to )?)?download(?: (?:this|the) file)?|download(?: (?:this )?file)?|按这里继续下载|按這裡繼續下載|点击这里下载|點此下載|下载文件)[.!。！]?$/i.test(a.innerText.trim())) continue;
        const css = getComputedStyle(a);
        if (!a.getClientRects().length || css.visibility !== "visible" || css.opacity === "0" ||
            css.pointerEvents === "none" || a.getAttribute("aria-disabled")==="true") continue;
        if (a.protocol!=="https:" || !/(^|\.)imslp\.org$/i.test(a.hostname) || a.username || a.password ||
            !/\.pdf$/i.test(a.pathname) || /disclaimer|accept|agree|log_?in/i.test(a.pathname)) continue;
        a.click();
        return "download";
    }
    return "unknown";
})()
