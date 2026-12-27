"""Cross-field evidence for a score lookup. Never use artist as an unqualified composer."""
import re
import unicodedata
from . import acquisition_sources as sources, public_scores

# Recognition vocabulary is independent of the list of reviewed score editions.
_NAMES = {
    'shostakovich': ('Dmitri Shostakovich', 'schostakowitsch', '肖斯塔科维奇', '蕭士塔高維契'),
    'sibelius': ('Jean Sibelius', '西贝柳斯', '西貝流士'),
    'bruckner': ('Anton Bruckner', '布鲁克纳', '布魯克納'),
    'prokofiev': ('Sergei Prokofiev', 'prokofjew', '普罗科菲耶夫'),
    'rachmaninoff': ('Sergei Rachmaninoff', 'rachmaninov', '拉赫玛尼诺夫'),
    'mendelssohn': ('Felix Mendelssohn', '门德尔松', '孟德爾頌'),
    'berlioz': ('Hector Berlioz', '柏辽兹'),
    'saint saens': ('Camille Saint-Saëns', '圣桑'),
}
_WORDS = {alias: key for key, aliases in sources.ALIASES.items() for alias in aliases}
_WORDS.update({alias:key for key, names in _NAMES.items() for alias in (key,*names[1:])})
_WORDS.update({'莫札特':'mozart','柴柯夫斯基':'tchaikovsky'})
_COMPOSER = re.compile('|'.join(r'(?<![a-z])'+re.escape(a)+r'(?![a-z])' if a.isascii() else re.escape(a)
                               for a in sorted(_WORDS,key=len,reverse=True)))
_GENRE = re.compile(r'symphon(?:y|ie)\b|sinfon(?:ia|ie)\b|concerto|sonat[ae]|quartet|quintet|trio\b|'
                    r'交[响響]曲?|[协協]奏曲|奏[鸣鳴]曲|重奏',re.I)
_MOVEMENT = re.compile(r'(?:[:：]|\s+[-–—·])\s*(?=(?:[IVX]+|\d{1,2})[.、:)\s]|第.{1,4}[乐樂]章)',re.I)
_VARIANT = re.compile(r'arrang|\barr\b|transcri|piano|klavier|reduction|excerpt|highlights|改[编編]|[钢鋼]琴|[选選]段',re.I)
_JUNK = re.compile(r'^(?:\?|unknown(?: composer)?|various(?: artists| composers)?|va|n/?a|未知(?:作曲家)?|群星|佚名|[-_]+)$',re.I)


def clean(value):
    if isinstance(value, (tuple,list)):
        value=' / '.join(map(str,value))
    value=' '.join(unicodedata.normalize('NFKC',str(value or '')).split())
    return '' if _JUNK.fullmatch(value) else value


def composers(text):
    text=sources.norm(text)
    # A name printed in an orchestra's name is not an authorship claim.
    text=re.sub(r'\b[a-z]+(?: chamber| festival| symphony)? (?:orchestra|philharmonic|quartet|choir)\b','',text)
    found={_WORDS[m[0]] for m in _COMPOSER.finditer(text)}
    if len(found)==1:
        key=next(iter(found))
        if key in sources.ALIASES and sources.composer(text)!=key and any(n in text for n in sources.ALIASES[key]):
            return set()  # different member of a composer family
    return found


def display(key):
    if key in public_scores.AUTHORS:return public_scores.AUTHORS[key][0]
    return _NAMES[key][0] if key in _NAMES else key.title()


def work_phrase(value):
    """Extract only work text. Leave arrangement/version and contradictory number signals intact."""
    value=clean(value)
    if not value or '://' in value:return ''
    if not (_GENRE.search(value) or sources.catalogue(value)):return ''
    if re.search(r'\bsymphony\s+orchestra\b',value,re.I) and not sources.catalogue(value):
        value=re.sub(r'\bsymphony\s+orchestra\b','',value,flags=re.I)
        if not _GENRE.search(value):return ''
    if not _VARIANT.search(value):
        value=_MOVEMENT.split(value,1)[0]
        value=re.sub(r'\s*\([^()]*?(?:philharmonic|orchestra|dirigent|conductor|指挥|乐团)[^()]*\)\s*$','',value,flags=re.I)
    parts=re.split(r'[:：]|\s+[-–—|]\s+',value,maxsplit=1)
    if len(parts)==2 and composers(parts[0]) and not _GENRE.search(parts[0]) and _GENRE.search(parts[1]):
        value=parts[1]
    return value.strip(' -:·')


def resolve(raw):
    m={k:clean(v) for k,v in raw.items() if k not in ('hints','cuesheet','local_names')}
    extras=raw.get('hints') or []
    extras=[clean(v) for v in (extras if isinstance(extras,list) else [extras])[:8]]
    evidence=[]
    title=m.get('title','')
    if re.fullmatch(r'(?:classical|symphon(?:y|ies)|orchest(?:ra|ral)|古典(?:音乐)?|交响乐|(?:cd|disc|track)\s*\d+)',m.get('work',''),re.I):
        m['work']=''
    strong=[('作品',m.get('work','')),('曲名',title),('副标题',m.get('subtitle','')),('乐章',m.get('movement',''))]
    weak=[('专辑',m.get('album','')),('分组',m.get('grouping','')),('专辑艺术家',m.get('albumartist','')),
          ('艺术家',m.get('artist','')),('作曲家',m.get('composer',''))]+[('其他标签',v) for v in extras]
    # Short unclassified tag values are only checked against the local name index.
    weak.extend(('其他标签',clean(v)) for v in raw.get('local_names',[])[:6])
    credit=m.get('composer','')
    if not credit and m.get('composersort'):
        credit=m['composersort']
        evidence.append('作曲家排序名')
    tagged=composers(credit)
    named=set().union(*(composers(v) for _,v in strong))
    if len(tagged|named)>1:
        return m,evidence,'作曲家信息有冲突，请核对这首录音'
    if credit:
        # Even the composer field can be a complete release title.
        m['composer']=display(next(iter(tagged))) if tagged and work_phrase(credit) else credit
    else:
        for fields in (strong,weak):
            clues=[(label,composers(value)) for label,value in fields if value]
            names=set().union(*(names for _,names in clues))
            if len(names)>1:return m,evidence,'找到多位作曲家，请核对这首录音'
            if names:
                m['composer']=display(next(iter(names)))
                evidence.append(next(label for label,keys in clues if keys))
                break

    if m.get('opus','').isdigit():m['opus']='Op. '+m['opus']
    if not m.get('work'):
        m['work']=''
        # Prefer a track-specific work over a compilation title. Never combine
        # the number from one symphony with the opus of a different one.
        for label,value in strong[1:]+weak:
            phrase=work_phrase(value)
            if not phrase:continue
            number,opus,conflict=public_scores.symphony({'work':phrase})
            if conflict:
                if label=='曲名':break
                if label=='专辑' and _VARIANT.search(phrase) and not m.get('work'):
                    return m,evidence,'专辑标有改编或节选，请核对版本'
                continue
            if label!='曲名' and _GENRE.search(title) and not (number or opus or sources.catalogue(phrase)):
                continue
            if not (number or opus or sources.catalogue(phrase) or re.search(r'\b(?:no|nr)\.?\s*\d+|第.{1,4}[号號]',phrase,re.I)):
                continue
            if label!='曲名':
                if len(composers(value))>1:continue
                evidence.append(label)
            m['work']=phrase
            break
    album=m.get('album','')
    if album and '专辑' in evidence and not named and not credit:
        track_number=public_scores.symphony({'work':title})[0]
        album_number=public_scores.symphony({'work':album})[0]
        if track_number and album_number and track_number!=album_number:
            return m,evidence,'专辑与曲目的交响曲编号有冲突，请核对作品'
    if _VARIANT.search(album) and _GENRE.search(album) and _GENRE.search(m.get('work','')):
        if re.search(r'symphon|sinfon|交[响響]',album,re.I) and public_scores.symphony({'work':album})[2]:
            return m,evidence,'专辑标有改编或节选，请核对版本'
    if m.get('work') and m.get('opus') and not sources.catalogue(m['work']) and sources.catalogue(m['opus']):
        m['work']+=' '+m['opus']
    return m,list(dict.fromkeys(evidence)),''
