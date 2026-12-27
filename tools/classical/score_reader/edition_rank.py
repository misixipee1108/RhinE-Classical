"""Deterministic selection among editions already approved by a source adapter."""
import re
import unicodedata


def hints(text):
    text=''.join(c for c in unicodedata.normalize('NFKD',text).lower() if not unicodedata.combining(c))
    tags=set()
    for tag,pattern in [
        ('初版',r'first edition|erstausgabe|初版'),
        ('原版',r'original (?:version|edition|orchestration)|urfassung|原版|原始版|原配器'),
        ('修订版',r'revis(?:ed|ion)|revidiert|neufassung|修[订訂]'),
        ('无删节',r'uncut|unabridged|[无無]刪[節节]|[无無]删[节節]'),
        ('删节',r'\b(?:abridged|cut version)\b|(?<![无無])[删刪][节節]版'),
        ('原典版',r'urte[xk]t|原典版'),
    ]:
        if re.search(pattern,text):tags.add(tag)
    for name in ('kalmus','breitkopf','dover','jurgenson','eulenburg','barenreiter','peters','schott','henle','nowak','haas'):
        if re.search(r'\b'+name+r'\b',text):tags.add(name.title())
    tags.update(re.findall(r'\b((?:17|18|19)\d\d)\b(?=\s*(?:version|edition|fassung|revision|年?版))',text))
    tags.update(re.findall(r'(?:version|edition|fassung|revision|rev\.?)\s*(?:of\s*)?((?:17|18|19)\d\d)\b',text))
    return sorted(tags)


def rank(work, choices):
    """Use no size or page-count proxies for scan quality. Preserve official manual routes."""
    requested=set(work.get('preferences',()))
    automatic=[]
    for c in choices:
        if not (c.get('recommended') and c.get('access')=='automatic' and c.get('match')
                and c.get('partial') is False and c.get('arrangement') is False):
            continue
        text=' '.join(str(c.get(k,'') or '') for k in ('edition','notes','title'))
        tags=set(hints(text))
        matches=requested & tags
        conflicts=sum(bool(requested & group and tags & group and not matches & group) for group in
                      ({'原版','修订版'},{'删节','无删节'},{s for s in requested|tags if s.isdecimal()}))
        checked=bool(c.get('sha256'))
        dpi=max([int(x) for x in re.findall(r'\b(\d{3,4})\s*dpi\b',text,re.I) if 100<=int(x)<=2400] or [0])
        direct=not c['id'].startswith('imslp:file:')
        priority=(-len(matches),conflicts,int(direct),-int(checked),-min(dpi,600),c['id'])
        details=['匹配 '+ '、'.join(sorted(matches))] if matches else []
        if checked:details.append('已核对文件指纹')
        if dpi:details.append('来源标注 '+str(dpi)+' dpi')
        if conflicts:details.append('版本可能与录音有差异')
        if requested and not matches and not conflicts:details.append('未确认录音所用版本')
        details.append('可直接下载' if direct else 'IMSLP 完整总谱')
        c['reason']=' · '.join(details)
        automatic.append((priority,c))
    ordered=[c for _,c in sorted(automatic,key=lambda row:row[0])]
    ids={c['id'] for c in ordered}
    choices[:]=ordered+[c for c in choices if c['id'] not in ids]
    if ordered:
        first=ordered[0]
        first['reason']=('自动首选（共 '+str(len(ordered))+' 版） · ' if len(ordered)>1 else '')+first['reason']
    return ordered
