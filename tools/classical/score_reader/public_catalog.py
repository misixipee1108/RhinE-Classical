"""Public-domain score discovery for unlisted symphonies, with live edition revalidation."""
import hashlib
import html
import json
import re
import time
from urllib.parse import quote, urlencode
from urllib.request import Request, build_opener, HTTPRedirectHandler

from . import acquisition_sources as sources
from .public_scores import AUTHORS, symphony
from .storage import read, write

COMMONS = 'https://commons.wikimedia.org/w/api.php?'
ARCHIVE = 'https://archive.org/'
ARCHIVE_ID = r'[a-zA-Z0-9][a-zA-Z0-9_.-]{1,120}'
EXCLUDED = re.compile(r'arrang|transcri|reduction|piano|klavier|four hands|bearbeit|excerpt|selection|'
                      r'\bparts?\b|\bmovement\b|fragment|sketch|manuscript|vocal score|facsimile of autograph',re.I)
IMAGE = {'action':'query','format':'json','prop':'imageinfo','iiprop':'url|size|mime|sha1|extmetadata',
         'iiextmetadatafilter':'Artist|LicenseShortName|Copyrighted|ImageDescription'}


def public_pdf(url):
    return bool(re.fullmatch(r'https://upload\.wikimedia\.org/wikipedia/commons/[0-9a-f]/[0-9a-f]{2}/[^/?#\\\s]+\.pdf',url,re.I)
                or re.fullmatch(r'https://archive\.org/download/('+ARCHIVE_ID+r')/\1\.pdf',url))


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args):
        raise ValueError('公开目录地址发生变化')


def metadata(url,cache=None):
    # URLs are constructed below from a fixed composer vocabulary or validated source IDs.
    if cache:
        path = cache/(hashlib.sha256(url.encode()).hexdigest()+'.json')
        if path.is_file() and time.time()-path.stat().st_mtime<86400:
            return read(path)
    request = Request(url,headers={'User-Agent':'RhinE-ScoreReader/1.0 (public orchestral score lookup)'})
    with build_opener(NoRedirect()).open(request,timeout=15) as response:
        data = response.read(4*1024*1024+1)
    if len(data)>4*1024*1024:
        raise ValueError('公开目录响应过大')
    result = json.loads(data)
    if not isinstance(result,dict) or result.get('error'):
        raise ValueError('公开目录暂时不可用')
    if cache:
        write(path,result)
    return result


def clean(value):
    return ' '.join(html.unescape(re.sub('<[^>]+>',' ',str(value))).split())


def matches(work,title,author):
    who = work['canonical_composer']
    if (who not in AUTHORS or sources.composer(author)!=who
            or sources.composer_conflict(who,{'composer':author,'title':title})):
        return False
    n,_,conflict = symphony({'work':title.replace('_',' ')})
    if conflict or not n or n!=work.get('symphony') or EXCLUDED.search(title):
        return False
    cat = work.get('catalogue')
    other = sources.catalogue(title.replace('_',' '))
    if cat and cat!=other:
        return False
    # Numbering varies across editions of these composers.
    return bool(cat or who not in ('dvorak','schubert','haydn','mozart'))


def candidate(work,identifier,title,author,source,link,url,edition,license_label,sha,size,pages=None):
    if not matches(work,title,author) or not re.fullmatch('[a-f0-9]{40}',str(sha)):
        return None
    if not 0<int(size or 0)<=512*1024*1024:
        return None
    now = time.time()
    original,death = AUTHORS[work['canonical_composer']]
    return {'id':identifier,'source':source,'composer':author,'title':title,'edition':edition,
            'url':link,'pdf_url':url,'source_sha1':sha,'bytes':int(size),'pages':pages,
            'catalogue':sources.catalogue(title.replace('_',' ')),'instrumentation':'Orchestra · 管弦乐总谱',
            'maintainer':source,'checked_at':now,'license':license_label,'license_url':link,
            'rights':{'region':'CN','policy':'public-catalog-v1','basis':link,'checked_at':now,
                      'original_author':original,'original_reviewed':True,'death_year':death,
                      'edition_permission':license_label},
            'recommended':True,'access':'automatic','match':True,'arrangement':False,'partial':False,
            'reason':'公开目录标为管弦乐总谱，下载时复核版本和文件校验值'}


def commons_score(work,page):
    info = (page.get('imageinfo') or [{}])[0]
    ext = info.get('extmetadata',{})
    def field(key):
        return clean(ext.get(key,{}).get('value',''))
    if field('LicenseShortName')!='Public domain' or field('Copyrighted')!='False':
        return None
    title = page.get('title','').removeprefix('File:')
    description = field('ImageDescription')
    # A generic "For orchestra" subject may describe the original work of a piano arrangement.
    if (not re.search(r'\b(?:complete orchestral score|full orchestral score|full score|orchestral full score|orchestra score|orchesterpartitur)\b',description,re.I)
            or EXCLUDED.search(description) or info.get('mime')!='application/pdf'):
        return None
    url = info.get('url','').split('?')[0]
    if not url.startswith('https://upload.wikimedia.org/') or not public_pdf(url):
        return None
    count = int(info.get('pagecount') or 0)
    if not 12<=count<=2000 or not str(page.get('pageid','')).isdigit():
        return None
    link = 'https://commons.wikimedia.org/wiki/File:'+quote(title.replace(' ','_'),safe=',()_-')
    return candidate(work,'commons:'+str(page['pageid']),title.removesuffix('.pdf'),field('Artist'),
                     'Wikimedia Commons',link,url,description[:240],'Public domain',info.get('sha1'),info.get('size'),count)


def archive_score(work,ident,data):
    meta = data.get('metadata',{})
    if (meta.get('identifier')!=ident or meta.get('mediatype')!='texts' or meta.get('access-restricted-item')
            or meta.get('private') or data.get('is_dark') or meta.get('collection')=='inlibrary'):
        return None
    label = meta.get('possible-copyright-status','')
    if label!='NOT_IN_COPYRIGHT':
        label = meta.get('licenseurl','')
        if not re.fullmatch(r'https?://creativecommons\.org/publicdomain/(?:zero|mark)/1\.0/?',str(label)):
            return None
    title,author = clean(meta.get('title','')),clean(meta.get('creator',''))
    subject = clean(meta.get('subject',''))
    if (not re.search(r'\bsymphonies\s*--\s*scores\b',subject,re.I)
            or EXCLUDED.search(subject+' '+clean(meta.get('description','')))
            or int(meta.get('imagecount') or 0)<12):
        return None
    files = [f for f in data.get('files',[]) if not f.get('private') and f.get('name')==ident+'.pdf']
    if len(files)!=1:
        return None
    f = files[0]
    edition = clean(meta.get('publisher',''))+' '+clean(meta.get('date',''))
    return candidate(work,'archive:'+ident,title,author,'Internet Archive',ARCHIVE+'details/'+ident,
                     ARCHIVE+'download/'+ident+'/'+ident+'.pdf',edition.strip() or title,label,f.get('sha1'),f.get('size'))


def commons(work,cache,cancel):
    who = work['canonical_composer']
    query = 'filetype:pdf '+who+' (intitle:symphony OR intitle:symphonie OR intitle:sinfonie OR intitle:sinfonia)'
    data = metadata(COMMONS+urlencode({**IMAGE,'generator':'search','gsrnamespace':6,'gsrlimit':40,'gsrsearch':query}),cache)
    for page in data.get('query',{}).get('pages',{}).values():
        if cancel():raise InterruptedError('已取消查找')
        result = commons_score(work,page)
        if result:
            yield result


def archive(work,cache,cancel):
    query = ('mediatype:texts AND creator:'+work['canonical_composer']+' AND (title:symphon* OR title:sinfon*) '
             'AND (possible-copyright-status:"NOT_IN_COPYRIGHT" OR licenseurl:*publicdomain*) AND NOT access-restricted-item:true')
    url = ARCHIVE+'advancedsearch.php?'+urlencode({'q':query,'fl[]':'identifier,title,creator','rows':100,'output':'json'})
    data = metadata(url,cache)
    for row in data.get('response',{}).get('docs',[]):
        if cancel():raise InterruptedError('已取消查找')
        ident = row.get('identifier','')
        if re.fullmatch(ARCHIVE_ID,ident) and matches(work,clean(row.get('title','')),clean(row.get('creator',''))):
            result = archive_score(work,ident,metadata(ARCHIVE+'metadata/'+ident,cache))
            if result:
                yield result


def discover(work,cache,cancel):
    if not work.get('symphony') or not work['certain'] or work['canonical_composer'] not in AUTHORS:
        return []
    results = {}
    for provider in (commons,archive):
        if cancel():raise InterruptedError('已取消查找')
        try:
            for item in provider(work,cache,cancel):
                results.setdefault(item['source_sha1'],item)
        except InterruptedError:raise
        except (OSError,ValueError,KeyError,TypeError,AttributeError):
            continue  # A metadata outage cannot prevent discovery from another provider.
    return list(results.values())


def revalidate(work,identifier):
    result = None
    if re.fullmatch(r'commons:[0-9]{1,15}',identifier):
        pageid = identifier.split(':')[1]
        data = metadata(COMMONS+urlencode({**IMAGE,'pageids':pageid}))
        result = commons_score(work,data['query']['pages'][pageid])
    elif re.fullmatch('archive:'+ARCHIVE_ID,identifier):
        ident = identifier.split(':')[1]
        result = archive_score(work,ident,metadata(ARCHIVE+'metadata/'+ident))
    if not result or result['id']!=identifier:
        raise ValueError('来源文件、作品信息或许可已变化，请重新查找')
    return result
