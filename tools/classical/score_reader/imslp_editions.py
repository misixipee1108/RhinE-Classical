"""Find complete orchestral scores in the public IMSLP work page, never direct file URLs."""
import re
import time
from urllib.parse import urljoin, urlsplit
from . import acquisition_sources as sources
from . import imslp_catalog as catalog
from .public_scores import AUTHORS


def clean(text):
    return ' '.join(text.split())


def classes(node):
    return (node.attrs.get('class') or '').split()


def supported(work):
    return (work['certain'] and work['canonical_composer'] in AUTHORS and work['variant']=='original'
            and work['instrumentation']=='orchestra' and bool(work.get('symphony'))
            and (bool(work.get('catalogue')) or work['canonical_composer'] not in ('dvorak','schubert','haydn','mozart')))


def work_url(work, title):
    person = catalog.PEOPLE[work['canonical_composer']]
    if not catalog.match_work(work,[{'title':title,'url':'ok'}]):
        raise ValueError('作品名与录音标签不一致')
    if catalog.genre(title)!='symphony' or catalog.number(title)!=work.get('symphony'):
        raise ValueError('交响曲序号不匹配')
    return catalog.page_url(title+' ('+person+')')


def fields(block):
    result = {}
    for row in block.all('tr'):
        cells = [x for x in row.children if getattr(x,'tag',None) in ('th','td')]
        if len(cells)!=2 or cells[0].tag!='th' or cells[1].tag!='td':
            continue
        key = clean(cells[0].text()).casefold()
        result[key] = clean(cells[1].text())
    return result


def candidates(work, title, body):
    if not supported(work):
        return []
    link = work_url(work,title)
    root = sources.Page(body).root
    heading = next((n for n in root.all('h1') if n.attrs.get('id')=='firstHeading'),None)
    expected = title+' ('+catalog.PEOPLE[work['canonical_composer']]+')'
    if not heading or sources.norm(heading.text())!=sources.norm(expected):
        return []
    # The arrangements, parts, recordings and book tabs can ALSO contain "Complete Score".
    tabs = [d for d in root.all('div') if re.fullmatch(r'tabScore\d+',d.attrs.get('id',''))]
    tab = next((t for t in tabs if any(h.attrs.get('id') in ('Full_Scores','Scores')
               for h in t.all('span') if 'mw-headline' in classes(h))),None)
    if not tab:
        return []
    found = {}
    author,death = AUTHORS[work['canonical_composer']]
    for block in (d for d in tab.all('div') if 'we' in classes(d)):
        info = fields(block)
        license_label = re.sub(r'\s*\[\s*tag\s*/\s*del\s*\]$','',info.get('copyright','')).strip()
        # Restricted regional mirrors, partial licenses and ambiguous editions stay on the site.
        if license_label.casefold()!='public domain':
            continue
        publisher = next((v for k,v in info.items() if k.startswith('pub') and 'info' in k),'')
        editor = info.get('editor','')
        edition = ' · '.join(x for x in (editor,publisher,info.get('reprinted')) if x)
        notes = info.get('misc. notes','')
        if not edition or re.search(r'piano|klavier|transcrib|reduction|arrang|incomplete|pages? missing|missing pages?',edition+' '+notes,re.I):
            continue
        for entry in block.all('div'):
            match = re.fullmatch(r'IMSLP([1-9]\d{0,9})',entry.attrs.get('id',''))
            if not match:
                continue
            number = match[1]
            section = next((n for n in entry.all('div') if 'we_file_download' in classes(n)),None)
            if not section:
                continue
            # Only use the download arrow exposed to visitors. Never resolve hidden storage links.
            path = '/wiki/Special:ImagefromIndex/'+number
            anchors = section.all('a')
            arrow = next((a for a in anchors if urljoin(link,a.attrs.get('href',''))==catalog.BASE+path),None)
            if not arrow or not re.fullmatch(r'(?:complete(?: full)?|full) score(?:\s*\((?:scan|monochrome|color|low resolution|high resolution)\))?',clean(arrow.text()),re.I):
                continue
            meta = next((a for a in anchors if clean(a.text())=='#'+number and a.attrs.get('title','').startswith('File:')),None)
            if not meta:
                continue
            filename = meta.attrs['title'][5:]
            if not filename.lower().endswith('.pdf') or any(c in filename for c in ('/','\\','\n','\r')):
                continue
            size = re.search(r'#'+number+r'\s*[-–]\s*([\d.]+)\s*(MB|KB),\s*(\d+)\s*pp?\.',clean(section.text()),re.I)
            if not size:
                continue
            try:
                amount = int(float(size[1])*(1024**2 if size[2].upper()=='MB' else 1024))
            except (ValueError,OverflowError):
                continue
            pages = int(size[3])
            if not 12<=pages<=2000 or not 0<amount<=512*1024**2:
                continue
            now = time.time()
            found[number] = dict(id='imslp:file:'+number,source='IMSLP',url=link,
                title=title,composer=author,catalogue=sources.catalogue(title),instrumentation='Orchestra · 管弦乐总谱',
                edition=edition[:360],maintainer=editor[:140] or 'IMSLP',license=license_label,
                license_url=link+'#IMSLP'+number,checked_at=now,partial=False,arrangement=False,
                pages=pages,bytes=amount,match=True,recommended=True,access='automatic',
                filename=filename,file_id=number,link_kind='file',notes=notes[:320],
                rights=dict(policy='imslp-public-domain-score-v1',original_author=author,
                            original_reviewed=True,death_year=death,edition_permission=license_label,
                            basis=link+'#IMSLP'+number,checked_at=now),
                reason='完整管弦乐总谱 · 通过 RhinE 专用窗口获取')
    return list(found.values())


def discover(work, handoff, folder, refresh, cancel, browser=None):
    if not supported(work) or handoff.get('link_kind')!='work':
        return []
    if cancel():raise InterruptedError('已取消查找')
    url = work_url(work,handoff['title'])
    if catalog.safe(handoff['url'])!=url:
        return []
    return candidates(work,handoff['title'],catalog.cached(url,folder,refresh,browser))


def revalidate(work, selected, browser=None):
    """Rebuild the endpoint from a matched work, re-read the authoritative edition information."""
    if not supported(work) or not re.fullmatch(r'imslp:file:[1-9]\d{0,9}',selected['id']):
        raise ValueError('IMSLP 版本编号无效')
    title = selected['title']
    url = work_url(work,title)
    if urlsplit(url).hostname!='imslp.org' or url!=selected['url']:
        raise ValueError('IMSLP 作品链接已改变')
    choices = candidates(work,title,catalog.public_page(url,browser))
    fresh = next((c for c in choices if c['id']==selected['id']),None)
    if not fresh or any(selected.get(k)!=fresh[k] for k in ('file_id','filename','edition','license','pages','bytes')):
        raise ValueError('IMSLP 版本、许可或文件已改变，请重新查找')
    return fresh
