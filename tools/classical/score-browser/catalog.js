// Return public catalogue fields only. Never inspect site storage, forms or download targets.
(() => {
    if (!document.body || document.readyState === "loading") return "loading";
    const title = document.querySelector("h1#firstHeading");
    if (!title || !document.querySelector(".categorypagelink, div[id^=tabScore]")) {
        const text = document.body.innerText.slice(0, 6000);
        if (/verify (?:you|that)|security check|captcha|验证您|人機驗證|just a moment|checking your browser/i.test(text) ||
            document.querySelector('input[type="password"],iframe[src*="captcha"],iframe[src*="challenges.cloudflare.com"]')) return "user";
        return "unknown";
    }
    const esc = s => s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
    const out = ['<h1 id="firstHeading">', esc(title.textContent), "</h1>"];
    if (document.querySelector(".categorypagelink")) {
        for (const a of document.querySelectorAll("a[href]")) {
            const row = a.classList.contains("categorypagelink");
            if (!row && !/^\(?next\s+(?:\d+|page)\)?$/i.test(a.textContent.trim())) continue;
            if (a.origin !== location.origin || a.username || a.password) continue;
            const url = new URL(a.href);
            for (const k of [...url.searchParams.keys()])
                if (!/^(title|pagefrom|subcatfrom|filefrom|from)$/i.test(k)) url.searchParams.delete(k);
            out.push('<a class="'+(row?"categorypagelink":"")+'" href="'+esc(url.pathname+url.search)+
                '" title="'+esc(a.title)+'">'+esc(a.textContent)+'</a>');
        }
    }
    for (const tab of document.querySelectorAll("div[id^=tabScore]")) {
        if (!/^tabScore\d+$/.test(tab.id) || !tab.querySelector("span.mw-headline:is(#Full_Scores,#Scores)")) continue;
        out.push('<div id="'+tab.id+'"><span id="Full_Scores" class="mw-headline"></span>');
        for (const block of tab.querySelectorAll("div.we")) {
            out.push('<div class="we"><table>');
            for (const tr of block.querySelectorAll("tr")) {
                const cells=tr.cells;
                if (cells.length!==2 || cells[0].tagName!=="TH" || cells[1].tagName!=="TD" ||
                    !/^(copyright|pub.*info|editor|reprinted|misc\. notes)/i.test(cells[0].textContent.trim())) continue;
                out.push("<tr><th>"+esc(cells[0].textContent)+"</th><td>"+esc(cells[1].textContent)+"</td></tr>");
            }
            out.push("</table>");
            for (const entry of block.querySelectorAll("div[id^=IMSLP]")) {
                const section=entry.querySelector("div.we_file_download");
                if (!section || !/^IMSLP[1-9]\d{0,9}$/.test(entry.id)) continue;
                const id=entry.id.slice(5);
                out.push('<div id="'+entry.id+'"><div class="we_file_download">',esc(section.textContent));
                for (const a of section.querySelectorAll("a")) {
                    if (a.origin===location.origin && a.pathname==="/wiki/Special:ImagefromIndex/"+id && !a.search)
                        out.push('<a href="'+a.pathname+'">'+esc(a.textContent)+'</a>');
                    else if (a.title.startsWith("File:") && a.textContent.trim()==="#"+id)
                        out.push('<a title="'+esc(a.title)+'">#'+id+'</a>');
                }
                out.push("</div></div>");
            }
            out.push("</div>");
        }
        out.push("</div>");
    }
    return out.join("");
})()
