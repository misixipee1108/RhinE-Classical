"""Reviewed orchestral editions. No URL supplied by a playlist, job or remote search is trusted."""
from dataclasses import dataclass
import re
import time
import unicodedata
from urllib.parse import unquote, urlsplit


@dataclass(frozen=True)
class Edition:
    composer: str
    number: int
    opus: int
    title: str
    imprint: str
    location: str
    pages: int
    size: int
    sha256: str

    @property
    def id(self):
        return f'public:{self.composer}-op{self.opus}'

    @property
    def commons(self):
        return '/' in self.location

    @property
    def pdf(self):
        if self.commons:
            return 'https://upload.wikimedia.org/wikipedia/commons/'+self.location
        return f'https://archive.org/download/{self.location}/{self.location}.pdf'

    @property
    def source_url(self):
        if self.commons:
            return 'https://commons.wikimedia.org/wiki/File:'+unquote(self.location.split('/')[-1])
        return 'https://archive.org/details/'+self.location

    def candidate(self):
        name,year=AUTHORS[self.composer]
        source='Wikimedia Commons' if self.commons else 'Internet Archive'
        basis=self.source_url if self.commons else 'https://archive.org/metadata/'+self.location
        license_label='Public domain' if self.commons else 'NOT_IN_COPYRIGHT'
        checked=time.time()
        return {'id':self.id,'source':source,'url':self.source_url,'pdf_url':self.pdf,
                'composer':name,'catalogue':f'op{self.opus}','title':self.title,
                'instrumentation':'Orchestra · 管弦乐总谱','edition':self.imprint,
                'maintainer':source,'pages':self.pages,'bytes':self.size,'sha256':self.sha256,
                'license':license_label,'license_url':basis,'checked_at':checked,
                'rights':{'region':'CN','policy':'reviewed-public-score-v1','original_reviewed':True,
                          'original_author':name,'death_year':year,'edition_permission':license_label,
                          'basis':basis,'checked_at':checked,'sha256':self.sha256},
                'access':'automatic','partial':False,'arrangement':False,'match':True,
                'recommended':True,'reason':'已核对管弦乐总谱，下载后校验页数与文件指纹'}


AUTHORS={'tchaikovsky':('Pyotr Ilyich Tchaikovsky',1893),
         'beethoven':('Ludwig van Beethoven',1827),'brahms':('Johannes Brahms',1897),
         'mozart':('Wolfgang Amadeus Mozart',1791),'haydn':('Joseph Haydn',1809),
         'dvorak':('Antonín Dvořák',1904),'schumann':('Robert Schumann',1856),
         'schubert':('Franz Schubert',1828),'mahler':('Gustav Mahler',1911)}

# Only add complete, inspected orchestral scans with an explicit rights statement.
EDITIONS=(
    Edition('tchaikovsky',4,36,'Symphony No. 4 in F minor, Op. 36','分乐章编页扫描本',
            '4/48/Tchaikovsky_4th_Symphony.pdf',141,11314698,
            'c3f32cb8098430050705707a07d98c4098ab6c27e1be28bdf11305d30d79f5f2'),
    Edition('tchaikovsky',5,64,'Symphony No. 5 in E minor, Op. 64','分乐章编页扫描本',
            '3/3e/Tchaikovsky_5th_Symphony.pdf',162,13429131,
            '94e04db3c48436464ee968f9352a4bccfdea120c3e6f72dec2092aa12c6eda39'),
    Edition('beethoven',9,125,'Symphony No. 9 in D minor, Op. 125','B. Schott’s Söhne · 含合唱',
            '1/1e/IMSLP46254-PMLP01607-Symphony_No.9%2C_Op.125%2C_Beethoven%2C_color.pdf',230,25262266,
            'c1cdf1ffba2151be409e534932895a8ec12785d3e0c7d86bf02d61ea5044f343'),
    Edition('brahms',2,73,'Symphony No. 2 in D major, Op. 73','E. F. Kalmus · Miniature Orchestra Scores No. 14',
            'symphonyno2op73i00brah',168,14254531,
            'a9baf1ef5f76ffc2c3ccfd5193216f0c8271d84369e87437f30ef7bc240dbade'),
)
BY_ID={e.id:e for e in EDITIONS}
BY_URL={e.pdf:e for e in EDITIONS}

_GENRE=r'(?:\b(?:symphony|symphonie|sinfonie|sinfonia)\b|交[响響]曲?)'
_NUMBER=r'\s*(?:no\.?|nr\.?|n[°º.]|#|第)?\s*0*(\d{1,3}|[一二三四五六七八九十]|[ivx]+)(?![a-z0-9])'
_NUMBERS=dict(zip('一二三四五六七八九十',range(1,11)))
_NUMBERS.update(dict(zip('i ii iii iv v vi vii viii ix x'.split(),range(1,11))))
_ARRANGED=r'arrang|\barr\b|transcri|bearbeit|piano|klavier|four hands|4 hands|reduction|[钢鋼]琴|改[编編]|[缩縮][编編谱譜]|四手|双琴|雙琴'
_OTHER=r'concerto|sonata|quartet|trio\b|symphonic poem|symphonies\b|concertante|[协協]奏|奏[鸣鳴]|重奏|交[响響][诗詩]|[选選]段|excerpt|medley|highlights|potpourri'


def symphony(meta):
    """Parse the work number separately from the opus and movement numbers."""
    text=' | '.join(str(meta.get(k) or '') for k in ('work','title','movement'))
    text=unicodedata.normalize('NFKC',text).casefold()
    text=re.sub(r'\bsymphony\s+orchestra\b','',text)
    # In “第四交响曲 第一乐章” only the number before 交响曲 identifies the work.
    text=re.sub(r'第\s*[\d一二三四五六七八九十ivx]+\s*[乐樂]章',' ',text)
    if not re.search(_GENRE,text):
        return None,None,False
    if re.search(_ARRANGED+'|'+_OTHER,text):
        return None,None,True

    raw=re.findall(_GENRE+_NUMBER,text)
    if re.search(_GENRE+r'\s*(?:no\.?|nr\.?|#)\s*\d+\s*,\s*(?:no\.?|nr\.?|#)\s*\d+',text):
        return None,None,True
    raw+=re.findall(r'第\s*(\d{1,3}|[一二三四五六七八九十]+)\s*[号號]?\s*交[响響]',text)
    raw+=re.findall(r'\b(\d{1,3})(?:st|nd|rd|th|\.)\s*'+_GENRE,text)
    numbers={int(s) if s.isdecimal() else _NUMBERS.get(s) for s in raw}
    opus={int(s) for s in re.findall(r'(?<![a-z])(?:op(?:us)?\.?|作品)\s*(\d{1,5})(?!\d)',text)}
    if (len(numbers)>1 or len(opus)>1 or None in numbers
            or re.search(r'\d\s*(?:&|/|、|与|和|and|[-–])\s*(?:no\.?\s*)?\d',text)
            or re.search(r'(?:op(?:us)?\.?|作品)\s*\d+(?:[a-z]\b|\s*[,/]\s*(?:no\.?\s*)?\d)',text)):
        return None,None,True
    return next(iter(numbers),None),next(iter(opus),None),False


def identify(who, meta):
    """Contradictions must also block reuse by opus number."""
    number,opus,conflict=symphony(meta)
    if conflict or who not in AUTHORS:
        return None,conflict,None
    same=[e for e in EDITIONS if e.composer==who and (e.number==number or e.opus==opus)]
    exact=[e for e in same if (number is None or e.number==number) and (opus is None or e.opus==opus)]
    if len(exact)==1:
        return exact[0],False,exact[0].number
    return None,bool(same),number


def validate_redirect(original, url):
    """Archive.org serves a public item through its own storage subdomains."""
    origin=urlsplit(original)
    p=urlsplit(url)
    if p.scheme!='https' or p.username is not None or p.port not in (None,443):
        raise ValueError('总谱来源重定向无效')
    host=p.hostname or ''
    allowed=False
    if origin.hostname=='upload.wikimedia.org':
        allowed=host==origin.hostname and unquote(p.path)==unquote(origin.path)
    elif origin.hostname=='archive.org' and origin.path.startswith('/download/'):
        allowed=(host=='archive.org' or host.endswith('.archive.org')) and p.path.endswith(origin.path[len('/download'):])
    if not allowed:
        raise ValueError('重定向离开已审核的总谱来源')
