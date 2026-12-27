"""IMSLP metadata only: category links and the public directory API, never score files."""
from pathlib import Path
import gzip
import hashlib
import io
import json
import re
import time
from urllib.parse import quote, unquote, urlencode, urljoin, urlparse
from urllib.request import Request, HTTPRedirectHandler, build_opener
from urllib.error import HTTPError
from .storage import read, write
from . import acquisition_sources as sources
from .imslp_browser import VerificationRequired

VERSION=2
BASE='https://imslp.org'
PEOPLE={'bach':'Bach, Johann Sebastian','beethoven':'Beethoven, Ludwig van','mozart':'Mozart, Wolfgang Amadeus',
        'tchaikovsky':'Tchaikovsky, Pyotr','faure':'Fauré, Gabriel','chopin':'Chopin, Frédéric','brahms':'Brahms, Johannes',
        'schubert':'Schubert, Franz','schumann':'Schumann, Robert','haydn':'Haydn, Joseph','debussy':'Debussy, Claude',
        'ravel':'Ravel, Maurice','dvorak':'Dvořák, Antonín','vivaldi':'Vivaldi, Antonio','handel':'Handel, George Frideric','mahler':'Mahler, Gustav'}


def safe(url):
    p=urlparse(url)
    if p.scheme!='https' or p.hostname not in ('imslp.org','www.imslp.org') or p.username or p.port not in (None,443):raise ValueError('IMSLP 目录链接无效')
    return p._replace(path=quote(unquote(p.path),safe='/:,_().-'),query=quote(p.query,safe='=&/%:+,.-_()'),fragment=quote(unquote(p.fragment),safe='_-')).geturl()


def page_url(title):return BASE+'/wiki/'+quote(title.replace(' ','_'),safe=':,_().-')


class Redirects(HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        return super().redirect_request(req,fp,code,msg,headers,safe(newurl))


def fetch(url):
    with build_opener(Redirects()).open(Request(safe(url),headers={'User-Agent':'RhinE-ScoreReader/1.0'}),timeout=15) as response:
        data=response.read(4*1024*1024+1)
        if data.startswith(b'\x1f\x8b'):
            with gzip.GzipFile(fileobj=io.BytesIO(data)) as content:
                data=content.read(4*1024*1024+1)
        if len(data)>4*1024*1024:raise ValueError('IMSLP 目录响应过大')
        return data.decode('utf-8')


def public_page(url, browser=None):
    """Keep IMSLP challenges out of the catalogue cache. WebView owns the entire site session."""
    if browser and browser.catalog_active:
        return browser.catalog(url)
    try:
        text=fetch(url)
    except HTTPError as error:
        if error.code not in (401,403,503) or not browser:raise
    else:
        if not re.search(r'challenge-platform|cf-chl-|<title[^>]*>\s*(?:Just a moment|Security Check|Verify you are human)|challenges\.cloudflare\.com/turnstile',text,re.I):
            return text
        if not browser:raise ValueError('IMSLP 需要在内置窗口验证')
    return browser.catalog(url)


def cached(url,directory,refresh=False,browser=None):
    path=Path(directory)/(hashlib.sha256(url.encode()).hexdigest()+'.json')
    if path.exists() and not refresh:
        value=read(path)
        if time.time()-value['time']<7*86400 and (not browser or value.get('catalog_checked')):return value['body']
    text=public_page(url,browser) if browser else fetch(url)
    write(path,{'time':time.time(),'body':text,'catalog_checked':bool(browser)})
    return text


def fallback(w):
    person=PEOPLE.get(w['canonical_composer']);search=BASE+'/index.php?'+urlencode({'title':'Special:Search','search':w['query']})
    category=page_url('Category:'+person) if person else None
    return {'id':'imslp:search','source':'IMSLP','url':category or search,'search_url':search,'composer_url':category,
            'title':'IMSLP · '+w['composer']+'作品目录' if category else '前往 IMSLP 查找',
            'composer':w['composer'],'access':'website','recommended':False,'edition':'需在作品页选择具体版本',
            'license':'需核对具体版本','instrumentation':'未知','partial':None,'pages':None,'bytes':None,
            'link_kind':'composer' if category else 'search','reason':'尚未匹配具体作品；可从作曲家目录继续查找'}


def genre(title):
    n=sources.norm(title)
    for key,pattern in [('symphony',r'symphon|sinfon|交响|交響'),('concerto',r'concerto|协奏|協奏'),('sonata',r'sonata|奏鸣|奏鳴'),('quartet',r'quartet|四重奏'),('pavane',r'pavane|帕凡|帕瓦'),('prelude',r'prelud|praelud|前奏'),('fugue',r'fugue|fuga|赋格')]:
        if re.search(pattern,n):return key
    return ''


def number(title):
    match=re.search(r'(?:symphony|concerto|sonata|quartet)\s*(?:no\.?\s*)?(\d+)',title,re.I)
    if match:return int(match[1])
    match=re.search(r'第\s*([一二三四五六七八九十\d]+)\s*(?:号|號|交响|交響|钢琴|小提琴)',title)
    if match:
        value=match[1];return int(value) if value.isdigit() else {'一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10}.get(value)
    return None


def match_work(w,rows):
    found={};g=genre(w['title']);n=w.get('symphony') or number(w['title'])
    for row in rows:
        title=row['title'];cat=sources.catalogue(title)
        if w['catalogue']:
            if cat!=w['catalogue']:continue
            if g and genre(title) and g!=genre(title):continue
            if n and number(title) and n!=number(title):continue
        elif sources.norm(title)!=sources.norm(w['title']):
            # A numbered symphony is unique within a confirmed composer's directory.
            if not (g=='symphony' and genre(title)==g and n is not None and number(title)==n):continue
        found[row['url']]=row
    return next(iter(found.values())) if len(found)==1 else None


def category_rows(person,directory,refresh,cancel,browser=None):
    url=page_url('Category:'+person);seen=set();rows=[]
    for _ in range(4):
        if cancel():raise InterruptedError('已取消 IMSLP 目录匹配')
        root=sources.Page(cached(url,directory,refresh,browser)).root;seen.add(url)
        for a in root.all('a'):
            title=a.attrs.get('title','');suffix=' ('+person+')'
            if 'categorypagelink' not in a.attrs.get('class','').split() or not title.endswith(suffix):continue
            link=urljoin(BASE,a.attrs.get('href',''))
            if not urlparse(link).path.startswith('/wiki/'):continue
            rows.append({'title':title[:-len(suffix)],'url':safe(link)})
        next_links=[urljoin(BASE,a.attrs.get('href','')) for a in root.all('a') if re.fullmatch(r'\(?next\s+(?:\d+|page)\)?',a.text().lower().strip())]
        next_url=next((x for x in next_links if x not in seen),None)
        if not next_url:return rows,True
        if 'Category:'+person not in unquote(next_url).replace('_',' '):raise ValueError('作曲家目录分页地址已变化')
        url=safe(next_url)
    return rows,False


def api_slice(kind,sort,column,target,directory,refresh,cancel):
    """Sparse page index: server-confirmed parent ordering avoids downloading the whole catalogue."""
    memo={};requests=0
    def page(index):
        nonlocal requests
        if index in memo:return memo[index]
        if cancel():raise InterruptedError('已取消 IMSLP 目录匹配')
        requests+=1
        if requests>26:raise ValueError('目录匹配超出本次查询范围')
        url=BASE+'/imslpscripts/API.ISCR.php?account=worklist/disclaimer=accepted/sort='+sort+'/type='+str(kind)+'/start='+str(index*1000)+'/retformat=json'
        data=json.loads(cached(url,directory,refresh));meta=data.get('metadata',{})
        if meta.get('sortby')!=sort or meta.get('sortdirection')!='ASC' or meta.get('start')!=index*1000 or meta.get('limit')!=1000:raise ValueError('目录 API 排序方式已变化')
        rows=[v for k,v in data.items() if k!='metadata' and isinstance(v,dict) and str(v.get('type'))==str(kind)]
        keys=[r.get(column,'') for r in rows]
        if keys!=sorted(keys):raise ValueError('目录 API 排序无法校验')
        memo[index]=rows;return rows
    lo=-1;hi=0
    while True:
        rows=page(hi)
        if not rows or rows[-1][column]>=target:break
        lo=hi;hi=1 if hi==0 else hi*2
        if hi>1024:raise ValueError('目录过大，请使用作曲家页')
    while hi-lo>1:
        mid=(hi+lo)//2;rows=page(mid)
        if not rows or rows[-1][column]>=target:hi=mid
        else:lo=mid
    out=[]
    for index in range(hi,hi+8):
        rows=page(index)
        for row in rows:
            if row[column]==target:out.append(row)
        if not rows or rows[-1][column]>target:return out,True
    return out,False


def api_rows(person,directory,refresh,cancel):
    rows,complete=api_slice(2,'parent','parent','Category:'+person,directory,refresh,cancel)
    # intvals.worktitle can omit the catalogue number present in the canonical page ID.
    return [{'title':r['id'].rsplit(' (',1)[0],'url':safe(r['permlink'])} for r in rows],complete


def api_person(name,directory,refresh,cancel):
    if re.search(r'[\u3400-\u9fff]',name):return None
    parts=name.strip().split()
    guess=name.strip() if ',' in name else parts[-1]+', '+' '.join(parts[:-1]) if len(parts)>1 else ''
    if not guess:return None
    rows,complete=api_slice(1,'id','id','Category:'+guess,directory,refresh,cancel)
    if not complete or len(rows)!=1:return None
    safe(rows[0]['permlink'])
    return rows[0]['id'].removeprefix('Category:')


def resolve(w,directory,refresh=False,cancel=lambda:False,prefer_api=False,browser=None):
    candidate=fallback(w);person=PEOPLE.get(w['canonical_composer'])
    if not person:
        try:
            person=api_person(w['composer'],directory,refresh,cancel)
            if person:candidate.update(composer_url=page_url('Category:'+person),url=page_url('Category:'+person),link_kind='composer',title='IMSLP · '+w['composer']+'作品目录')
        except InterruptedError:raise
        except Exception as error:candidate['lookup_notes']=[str(error)]
    if not person:return {**candidate,'resolver_version':VERSION,'resolved_at':time.time()}
    errors=[]
    routes=[('api',api_rows),('composer',category_rows)] if prefer_api else [('composer',category_rows),('api',api_rows)]
    for name,lookup in routes:
        try:
            args=(person,directory,refresh,cancel)
            rows,complete=lookup(*args,browser) if name=='composer' and browser else lookup(*args)
            match=match_work(w,rows) if complete else None
            if match:
                candidate.update(url=match['url'],title=match['title'],link_kind='work',match=True,route=name,
                                 reason='已匹配作品页；在官网选择完整总谱及具体版本')
                break
        except (InterruptedError,VerificationRequired):raise
        except Exception as error:errors.append(str(error))
    candidate.update(resolver_version=VERSION,resolved_at=time.time())
    if errors:candidate['lookup_notes']=errors
    return candidate
