"""Shared work matching, reviewed full scores and Mutopia discovery."""
import hashlib
import html
from html.parser import HTMLParser
import re
import time
import unicodedata
from urllib.parse import urlencode, urljoin, urlparse
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.error import HTTPError, URLError
from . import public_scores, edition_rank

MUTOPIA = 'https://www.mutopiaproject.org/'
ALIASES = {
    'bach': ['bach', '巴赫', '巴哈'], 'beethoven': ['beethoven', '贝多芬', '貝多芬'],
    'mozart': ['mozart', '莫扎特'], 'tchaikovsky': ['tchaikovsky', 'tchaikovski', 'tschaikowsky', 'cajkovskij', '柴可夫斯基', '柴科夫斯基'],
    'faure': ['faure', '福雷', '佛瑞'], 'chopin': ['chopin', '肖邦', '蕭邦'],
    'brahms': ['brahms', '勃拉姆斯', '布拉姆斯'], 'schubert': ['schubert', '舒伯特'],
    'schumann': ['schumann', '舒曼'], 'haydn': ['haydn', '海顿', '海頓'],
    'debussy': ['debussy', '德彪西'], 'ravel': ['ravel', '拉威尔', '拉威爾'],
    'dvorak': ['dvorak', '德沃夏克'], 'vivaldi': ['vivaldi', '维瓦尔第'],
    'handel': ['handel', '亨德尔'], 'mahler': ['mahler', '马勒', '馬勒'],
}


def norm(value):
    value = ''.join(c for c in unicodedata.normalize('NFKD', str(value)).casefold() if not unicodedata.combining(c))
    return re.sub(r'[^\w\u3400-\u9fff]+', ' ', value).strip()


def composer(value):
    n = norm(value)
    for key, names in ALIASES.items():
        if any(name in n for name in names):
            # Do not collapse the Bach or Strauss families into a single identity.
            if key == 'bach' and re.search(r'c\s*p\s*e|carl|wilhelm|johann christian', n):
                return n
            if (key=='haydn' and 'michael' in n) or (key=='schumann' and 'clara' in n) or (key=='mozart' and 'leopold' in n) or (key=='tchaikovsky' and 'boris' in n):return n
            return key
    return n


def composer_conflict(who, meta):
    # A compilation or a conflicting track title must not inherit the first author's score.
    author=norm(meta.get('composer',''))
    tags=norm(' '.join(str(meta.get(k,'')) for k in ('composer','work','title')))
    def present(name, text):
        return name in text if not name.isascii() else bool(re.search(r'(?<![a-z])'+re.escape(name)+r'(?![a-z])',text))
    return (not any(present(alias,author) for alias in ALIASES[who])
            or any(present(alias,tags) for key,names in ALIASES.items() if key!=who for alias in names))


def catalogue(value):
    m = re.search(r'\b(op(?:us)?|bwv|kv?|d|hob|rv)\s*\.?\s*([\divx]+[a-z]?(?:\s*[:./]\s*\d+)?)(?:\s*[,;]?\s*(?:no\.?|nr\.?|№)\s*(\d+))?', str(value), re.I)
    if not m:
        return ''
    prefix = m[1].lower().replace('opus', 'op').replace('kv', 'k')
    return prefix+re.sub(r'\s+', '', m[2].lower())+('/'+m[3] if m[3] else '')


def work(meta):
    from .score_metadata import resolve
    meta, evidence, problem = resolve(meta)
    name = str(meta.get('work') or meta.get('title') or '').strip()
    who = composer(meta.get('composer', ''))
    cat = catalogue(name) or catalogue(meta.get('title','')) or catalogue(meta.get('opus',''))
    # Opus collections and arrangements must not inherit another recording's edition.
    ins = instrumentation(' '.join(str(meta.get(k, '')) for k in ['work','title','orchestra','ensemble']))
    variant = 'arrangement' if re.search(r'arrang|transcri|改编|改編|缩编|縮編', name, re.I) else 'original'
    edition, conflict, number = public_scores.identify(who, meta)
    if problem:
        edition, conflict = None, True
    preferences=edition_rank.hints(' '.join(str(meta.get(k,'') or '') for k in ('work','title','edition','version'))) if number else []
    if number and composer_conflict(who,meta):
        edition, conflict = None, True
    if edition:
        name, cat, ins = edition.title, 'op'+str(edition.opus), 'orchestra'
    elif number and not conflict:
        ins='orchestra'
        # "Op. 67: 2. Andante" is the second movement of the same numbered work.
        cat=re.sub(r'^((?:op|k|d)\d+):\d+$',r'\1',cat)
        if not cat:name=f'Symphony No. {number}'
    components = ','.join(k for k,pattern in [('prelude',r'praelud|prelud|前奏'),('fugue',r'fug|赋格|賦格')] if re.search(pattern,name,re.I))
    identity = '|'.join([who, cat or norm(name), ins, variant, components])
    # Conflicting symphony numbers must not share an unknown opus and its cached files.
    if number and cat and not edition:identity+='|symphony|'+str(number)
    if preferences:identity+='|edition|'+'|'.join(preferences)
    if conflict:
        identity += '|check|'+norm(str(meta.get('work',''))+' '+str(meta.get('title','')))
    certain=bool(not conflict and who and name and (meta.get('work') or cat or number))
    if not certain and not problem:
        problem=('作品编号或编制有冲突，请核对版本' if conflict else
                 '未找到明确的作曲家，请核对作曲家' if not who else '缺少可区分作品的名称或编号，请核对作品')
    return {'key': hashlib.sha256(identity.encode()).hexdigest(), 'composer': str(meta.get('composer', '')),
            'canonical_composer': who, 'title': name, 'catalogue': cat,
            'instrumentation': ins, 'variant': variant,
            'query': ' '.join(v for v in [who, re.sub(r'^([a-z]+)(\d)',r'\1 \2',cat) if cat else name] if v)[:240],
            'public_id': edition.id if edition else None,
            'preferences': preferences,
            'symphony': None if conflict else number,
            'certain': certain, 'evidence':evidence, 'problem':problem}


def instrumentation(text):
    n = norm(text)
    if re.search(r'orchestra|symphon|sinfon|concerto|交响|交響|协奏|協奏|管弦', n): return 'orchestra'
    if re.search(r'quartet|trio|quintet|重奏', n): return 'chamber'
    if re.search(r'voice|soprano|歌|声乐', n): return 'vocal'
    if re.search(r'guitar|吉他', n): return 'guitar'
    if re.search(r'piano|harpsichord|clavier|klavier|钢琴|鋼琴|鍵盤|键盘', n): return 'keyboard'
    if re.search(r'organ|管风琴', n): return 'organ'
    return 'unknown'


class Node:
    def __init__(self, tag='', attrs=()): self.tag, self.attrs, self.children = tag, dict(attrs), []
    def text(self): return html.unescape(''.join(c.text() if isinstance(c, Node) else c for c in self.children)).strip()
    def all(self, tag):
        return [n for c in self.children if isinstance(c, Node) for n in ([c] if c.tag == tag else [])+c.all(tag)]


class Page(HTMLParser):
    def __init__(self, text):
        super().__init__(convert_charrefs=True); self.root=Node(); self.stack=[self.root]; self.feed(text)
    def handle_starttag(self, tag, attrs):
        n=Node(tag,attrs);self.stack[-1].children.append(n)
        if tag not in ['br','img','meta','link','input','hr']:self.stack.append(n)
    def handle_endtag(self, tag):
        for i in range(len(self.stack)-1,0,-1):
            if self.stack[i].tag==tag:self.stack=self.stack[:i];break
    def handle_data(self, data): self.stack[-1].children.append(data)


def safe_url(url):
    p=urlparse(url)
    if p.scheme!='https' or p.hostname not in ['www.mutopiaproject.org','mutopiaproject.org'] or p.username or p.port not in (None,443):
        raise ValueError('来源链接不在允许的下载范围')
    return url


class Redirects(HTTPRedirectHandler):
    def __init__(self, origin, reviewed=False):
        super().__init__()
        self.origin=origin
        self.reviewed=reviewed

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if self.reviewed:
            public_scores.validate_redirect(self.origin,newurl)
        else:
            safe_url(newurl)
        return super().redirect_request(req,fp,code,msg,headers,newurl)


def connect(url, headers=None, *, catalogue_pdf=False):
    from .public_catalog import public_pdf
    reviewed=url in public_scores.BY_URL or (catalogue_pdf and public_pdf(url))
    if not reviewed:safe_url(url)
    return build_opener(Redirects(url,reviewed)).open(Request(url,headers={'User-Agent':'RhinE-ScoreReader/1.0',**(headers or {})}),timeout=75 if reviewed else 25)


def fetch(url):
    for attempt in range(3):
        try:
            with connect(url) as r:
                body=r.read(4*1024*1024+1)
                if len(body)>4*1024*1024:raise ValueError('来源页面过大')
                return body.decode('utf-8',errors='replace')
        except HTTPError as e:
            if e.code not in [429,500,502,503,504] or attempt==2:raise
            delay=e.headers.get('Retry-After','')
            if delay and (not delay.isdigit() or int(delay)>30):raise ValueError('来源暂时限流，请稍后重试') from e
            time.sleep(max(2**attempt,int(delay or 0)))
        except (URLError,TimeoutError):
            if attempt==2:raise
            time.sleep(2**attempt)


def detail(source_id, html_text=None):
    if source_id in public_scores.BY_ID:
        return public_scores.BY_ID[source_id].candidate()
    if not re.fullmatch(r'mutopia:\d+',source_id):raise ValueError('来源编号无效')
    url=MUTOPIA+'cgibin/piece-info.cgi?id='+source_id.split(':')[1]
    page=Page(html_text if html_text is not None else fetch(url)).root
    headings=page.all('h2'); authors=page.all('h4')
    if not headings or not authors:raise ValueError('来源页面格式已变化，请前往官网')
    cells={}
    for td in page.all('td'):
        bold=td.all('b')
        if bold:
            label=bold[0].text();cells[label.rstrip(':')]=td.text()[len(label):].strip()
    links=page.all('a'); pdfs=[urljoin(url,a.attrs.get('href','')) for a in links if 'a4' in a.attrs.get('href','').lower() and a.attrs.get('href','').lower().endswith('.pdf')]
    license_name=cells.get('Copyright','').strip()
    allowed=license_name in ['Public Domain','Creative Commons Attribution 4.0','Creative Commons Attribution 3.0','Creative Commons Attribution 2.5','Creative Commons Attribution-ShareAlike 4.0','Creative Commons Attribution-ShareAlike 3.0','Creative Commons Attribution-ShareAlike 2.5','Creative Commons Attribution-ShareAlike 2.0','Creative Commons Attribution-ShareAlike 1.0']
    title=headings[0].text();author=re.sub(r'^by\s+|\s*\(\d{4}.*$', '', authors[0].text())
    partial=bool(re.search(r'movement|excerpt|selection|part\s*\d|\b[1-9](?:st|nd|rd|th)\b',title,re.I))
    arrangement=bool(re.search(r'arrang|transcrib|adaptation',cells.get('Source',''),re.I))
    # Explicit edition permission plus a conservative, reviewed original-work list.
    # Unknown composers/arrangements remain a browser handoff even with a license badge.
    dates=re.search(r'\((\d{4})\D+(\d{4})\)',authors[0].text())
    original_reviewed=composer(author) in ALIASES and bool(dates and int(dates[2])<=1975) and not arrangement
    return {'id':source_id,'source':'Mutopia','url':url,'title':title,'composer':author,
            'catalogue':catalogue(cells.get('Opus','')),'instrumentation':cells.get('Instrument(s)','未知'),
            'edition':cells.get('Source','未知'),'maintainer':cells.get('Maintainer','未知'),
            'license':license_name or '未知','license_url':MUTOPIA+'legal.html','checked_at':time.time(),
            'pdf_url':safe_url(pdfs[0]) if pdfs else None,'access':'automatic' if allowed and original_reviewed and pdfs else 'website',
            'rights':{'region':'CN','policy':'mutopia-explicit-edition-v1','original_reviewed':original_reviewed,
                      'original_author':author,'death_year':int(dates[2]) if dates else None,
                      'edition_permission':license_name,'basis':MUTOPIA+'legal.html','checked_at':time.time()},
            'partial':partial,'arrangement':arrangement,'pages':None,'bytes':None}


def assess(w, c):
    same_composer=bool(w['canonical_composer']) and w['canonical_composer']==composer(c['composer'])
    same_catalogue=bool(w['catalogue']) and w['catalogue']==c['catalogue']
    same_title=norm(w['title'])==norm(c['title'])
    instr=instrumentation(c['instrumentation'])
    compatible=w['instrumentation']!='unknown' and instr==w['instrumentation']
    c['match']=same_composer and (same_catalogue or same_title)
    # A catalogue number can denote a collection (BWV 846 has a prelude AND a fugue).
    component=bool(re.search(r'praelud|prelud|fug|sonat|étude|etude|nocturne', c['title'],re.I))
    complete=same_title or (same_catalogue and not component and bool(re.search(r'symphon|concerto|交响|协奏',c['title'],re.I)))
    c['recommended']=bool(w['certain'] and c['match'] and compatible and complete and w['variant']=='original' and not c['partial'] and not c['arrangement'] and c['access']=='automatic')
    c['reason']=('匹配明确' if c['recommended'] else '作品尚未匹配，请核对标题与编号' if not c['match'] else '编制不符，请核对是否为改编版' if not compatible else '仅单乐章／节选，不是完整总谱' if c['partial'] else '请核对作品、编制及完整范围')
    return c


def search(w, cancel=lambda:False):
    if not w['query']:return []
    query={'searchingfor':w['query']}
    # The source search does not normalize Fauré's accent. Use its verified composer filter.
    if w['canonical_composer']=='faure':query={'Composer':'FaureG','searchingfor':re.sub(r'^[a-z]+','',w['catalogue']) or w['title']}
    url=MUTOPIA+'cgibin/make-table.cgi?'+urlencode(query)
    root=Page(fetch(url)).root
    ids=[]
    for a in root.all('a'):
        m=re.search(r'piece-info\.cgi\?id=(\d+)',a.attrs.get('href',''))
        if m and m[1] not in ids:ids.append(m[1])
    candidates=[]
    for source_id in ids[:12]:
        if cancel():raise InterruptedError('已取消查找')
        time.sleep(1)
        c=assess(w,detail('mutopia:'+source_id))
        if composer(c['composer'])!=w['canonical_composer']:continue
        if w['catalogue'] and c['catalogue'] and w['catalogue']!=c['catalogue']:continue
        candidates.append(c)
    candidates.sort(key=lambda c:(not c['recommended'],not c['match'],instrumentation(c['instrumentation'])!=w['instrumentation'],bool(c['partial']),c.get('bytes') or float('inf')))
    if any(re.search(r'next\s+\d+',a.text(),re.I) for a in root.all('a')):
        for c in candidates:c['recommended']=False;c['reason']='来源还有更多结果，请选择版本或前往官网查看'
        candidates.append({'id':'mutopia:search','source':'Mutopia','url':url,'title':'查看来源的更多结果','composer':w['composer'],
                           'access':'website','recommended':False,'edition':'需在官网选择','license':'需核对具体版本','instrumentation':'未知'})
    if w.get('public_id'):candidates.insert(0,detail(w['public_id']))
    # A search link is a handoff, never a claimed matching edition.
    candidates.append(handoff(w))
    return candidates


def handoff(w):
    from .imslp_catalog import fallback
    return fallback(w)
