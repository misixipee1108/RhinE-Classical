"""Checks on physical systems, written measures and sounding parts, independent of playback."""
from collections import Counter
from fractions import Fraction
import re
import xml.etree.ElementTree as ET

from .notelens import connector
from .storage import read


def pitches(bar):
    return tuple((n.findtext('pitch/step'), n.findtext('pitch/alter','0'),
                  n.findtext('pitch/octave'), n.findtext('unpitched/display-step'))
                 for n in bar.findall('note') if n.find('rest') is None)


def lengths(part):
    divisions = 1
    for bar in part.findall('measure'):
        tick = peak = Fraction(0)
        for item in bar:
            if item.tag == 'attributes':
                divisions = int(item.findtext('divisions',divisions))
            if item.tag not in ('note','backup','forward') or item.find('chord') is not None:
                continue
            duration = Fraction(int(item.findtext('duration',0)),divisions)
            tick += -duration if item.tag == 'backup' else duration
            peak = max(peak,tick)
        yield peak


def family(label):
    text = re.sub(r'[\W_]+','',label.lower())
    if not text or re.fullmatch(r'(?:part|staff|instrument)\d*',text):
        return ''
    # Keep a bare abbreviation distinct from a numbered player.
    for pattern, name in (
        ('floten|flöten|flute|flauto|fl','flute'), ('oboe[n]?|oboi|ob','oboe'),
        ('fagotte?|fagotti|fag|bassoon','bassoon'), ('klarinetten|clarinet|klar|cl','clarinet'),
        ('hrn|hörner|horner|horn','horn'), ('trumpet|trompeten|trp','trumpet'),
        ('trombone|posaunen|pos','trombone'), ('tuba|baßtuba|babtuba','tuba'),
        ('timpani|pauken|pk','timpani'), ('violin[e]?|violini|viol|vln','violin'),
        ('viola|vla|viole','viola'), ('violoncell[o]?|cello|vc','cello'),
        ('kontraba[ßb]|contrabass|doublebass|kb','bass')):
        if re.fullmatch('(?:'+pattern+r')\d*',text):
            return name
    return text


def parts_metadata(root):
    names = {p.get('id'):p.findtext('part-name') or '' for p in root.findall('part-list/score-part')}
    return [{'id':p.get('id'), 'name':names.get(p.get('id'),''),
             'clef':p.findtext('.//clef/sign','')+p.findtext('.//clef/line',''),
             'notes':len(p.findall('.//pitch'))+len(p.findall('.//unpitched'))}
            for p in root.findall('part')]


def check_xml(root, page):
    parts = root.findall('part')
    counts = [len(p.findall('measure')) for p in parts]
    if not counts or not min(counts):
        raise ValueError('整页未识别出完整小节')
    metadata = parts_metadata(root)
    if len({p['id'] for p in metadata}) != len(parts) or None in {p['id'] for p in metadata}:
        raise ValueError('声部标识缺失或重复')
    issues = []
    if min(counts)!=max(counts):
        issues.append({'code':'counts','reason':f'声部小节数不一致，范围 {min(counts)}–{max(counts)}'})
    else:
        for n, values in enumerate(zip(*(lengths(p) for p in parts)),1):
            mode = Counter(values).most_common(1)[0][0]
            wrong = [i+1 for i,v in enumerate(values) if v!=mode or v<=0]
            if wrong:
                issues.append({'code':'rhythm','bar':n,'parts':wrong,'reason':'小节时值为零或各声部拍数不同'})
    if not any(p['notes'] for p in metadata):
        issues.append({'code':'silent','reason':'全页没有发声音符，核对是否漏谱'})
    for issue in issues:
        issue['page'] = page
    return counts[0], metadata, issues


def layout_boxes(layout, image, page, crop):
    """Use the same normalized top-left coordinates as the PDF reader, including shared-page crops."""
    import numpy as np
    height, width = image.shape
    issues, boxes, groups = [], [], []
    if (layout.get('width'),layout.get('height')) != (width,height):
        return [], [], [{'page':page,'code':'geometry','reason':'识谱图像与谱面坐标尺寸不符'}]
    previous = None
    for idx,system in enumerate(layout.get('systems',[]),1):
        staves = [s for p in system['parts'] for s in p['staves']]
        bars = system['measure_boxes']
        if not staves or not bars:
            issues.append({'page':page,'code':'geometry','reason':f'第 {idx} 行缺少谱表或小节位置'})
            continue
        y0,y1 = min(s['y0'] for s in staves),max(s['y1'] for s in staves)
        groups.append({'staves':len(staves),'bars':len(bars)})
        if previous and connector(image,previous,y0):
            issues.append({'page':page,'code':'split','bar':len(boxes)+1,
                           'reason':f'第 {idx-1}、{idx} 行由竖线相连，可能把同时演奏的小节重复计入'})
        if previous and y0 < previous:
            issues.append({'page':page,'code':'geometry','reason':'谱表系统重叠或顺序异常'})
        previous = y1
        last = 0
        for j,(left,right) in enumerate(bars):
            if not (0<=left<right<=width and 0<=y0<y1<=height and left>=last-2):
                issues.append({'page':page,'code':'geometry','reason':f'第 {idx} 行小节位置越界或重叠'})
                continue
            if j==0 and left > .19*width:
                # Some skewed pages start a detected bar halfway through the staff.
                # Find the printed left connector, never extrapolate it from another page.
                strip = image[int(y0):int(y1),:int(left)] < 170
                strong = np.flatnonzero(strip.mean(0)>.80)
                if strong.size and left-strong[0] > .04*width:
                    left = float(strong[0])
                    issues.append({'page':page,'code':'inset','bar':len(boxes)+1,
                                   'reason':'首小节起点偏右，已扩至可见左侧连线，核对开头音符'})
            top, scale = crop
            rect = [left/width,top+scale*y0/height,(right-left)/width,scale*(y1-y0)/height]
            boxes.append({'id':f'p{page}-s{idx}-m{j+1}','page':page,'system':str(idx),
                          'rect':[round(v,7) for v in rect],'recognized':False})
            last = right
    return boxes, groups, issues


def missing_notes(root,layout,detections,page):
    """Check high-confidence, distinct note heads against each written part of a full system."""
    parts = [p.findall('measure') for p in root.findall('part')]
    heads = []
    for item in detections:
        if item['cls'].startswith('note_') and item['conf']>=.93:
            x,y,u,v = item['xyxy']
            heads.append(((x+u)/2,(y+v)/2))
    issues = []
    offset = 0
    for system in layout.get('systems',[]):
        bars = system['measure_boxes']
        # In a reduced system the nth visible staff need not be XML part n.
        if len(system['parts'])==len(parts) and all(len(s['staves'])==1 for s in system['parts']):
            for i,p in enumerate(system['parts']):
                staff = p['staves'][0]
                sp = staff['sp']
                hits = [(x,y) for x,y in heads if staff['y0']-1.6*sp <= y <= staff['y1']+1.6*sp]
                for j,(left,right) in enumerate(bars):
                    if j+offset>=len(parts[i]):
                        break
                    seen = []
                    for x,y in hits:
                        if left<=x<right and not any(abs(x-u)<.5*sp and abs(y-v)<.4*sp for u,v in seen):
                            seen.append((x,y))
                    written = len(pitches(parts[i][j+offset]))
                    if len(seen)>=written+2:
                        issues.append({'page':page,'bar':j+offset+1,'parts':[i+1],'code':'missing_notes',
                            'reason':f'检测到 {len(seen)} 个高置信音头，XML 有 {written} 个音符，核对漏音或误休止'})
        offset += len(bars)
    return issues


def audit(path, page, image, crop, detections=()):
    root = ET.parse(path).getroot()
    count, parts, issues = check_xml(root,page)
    layout = path.with_suffix('.layout.json')
    data = read(layout) if layout.exists() else {}
    boxes, groups, problems = layout_boxes(data,image,page,crop)
    if detections and len(boxes)==count:
        issues.extend(missing_notes(root,data,detections,page))
    issues.extend(problems)
    if len(boxes)!=count:
        issues.append({'page':page,'code':'coverage','reason':f'识别到 {count} 小节，仅定位 {len(boxes)} 个区域'})
    if groups and max(g['staves'] for g in groups)!=len(parts):
        issues.append({'page':page,'code':'staves','reason':'最多谱表数与导出声部数不同'})
    return {'page':page,'bars':count,'parts':parts,'groups':groups,'boxes':boxes,'issues':issues}


def rank(result):
    weights = {'coverage':100,'geometry':100,'counts':100,'split':80,'silent':50,'staves':20,'inset':4,'missing_notes':3}
    return (sum(weights.get(i['code'],1) for i in result['issues']),
            -sum(bool(family(p['name'])) for p in result['parts']),-sum(p['notes'] for p in result['parts']))


def match(template, parts):
    """Order-preserving assignment. Do not drop a part, even if names conflict."""
    n,m = len(template), len(parts)
    if m>n:
        raise ValueError('声部数超出模板')
    scores = [(0,[])]*(n+1)
    for i,p in enumerate(parts):
        row = [(float('-inf'),[])]
        for j,q in enumerate(template):
            a,b = family(p['name']),family(q['name'])
            reward = (14 if a==b else -12) if a and b else 0
            if p['clef'] and q['clef']:
                reward += 5 if p['clef']==q['clef'] else -5
            if a and p['name']==q['name']:
                reward += 3
            reward -= abs((i+.5)/m-(j+.5)/n)*4
            score, slots = scores[j]
            row.append(max(row[-1], (score+reward,slots+[j]), key=lambda pair:pair[0]))
        scores = row
    return scores[-1][1]


def assignments(pages):
    template = max(range(len(pages)), key=lambda i: (len(pages[i]['parts']),
                   sum(bool(family(p['name'])) for p in pages[i]['parts'])))
    roster = pages[template]['parts']
    slots, issues = {}, []
    for i,page in enumerate(pages,1):
        parts, n = page['parts'], page['page']
        mapped = match(roster,parts)
        if any('local_name' in p for p in roster+parts):
            def original(rows):
                return [dict(p,name=p.get('local_name',p['name'])) for p in rows]

            def agreement(indices):
                hits = mistakes = 0
                for part,index in zip(parts,indices):
                    a,b = family(part['name']),family(roster[index]['name'])
                    if a and b:
                        hits += int(a==b)
                        mistakes += int(a!=b)
                return hits,mistakes

            baseline = match(original(roster),original(parts))
            old_hits,old_mistakes = agreement(baseline)
            hits,mistakes = agreement(mapped)
            # Keep the local placement on a tie, or if an extra named instrument would conflict.
            if hits<=old_hits or mistakes>old_mistakes:
                mapped = baseline
            page['local_slots'] = [s+1 for s in baseline]
        slots[i] = mapped
        missing = [j+1 for j in range(len(roster)) if j not in mapped]
        uncertain, conflict = [], []
        for k,slot in enumerate(mapped):
            p,q = parts[k],roster[slot]
            a,b = family(p['name']), family(q['name'])
            if a and b and a!=b:
                conflict.append(k+1)
            elif p['notes'] and (not a or not b):
                uncertain.append(k+1)
        def flag(code,reason,indices):
            issues.append({'page':n,'code':code,'reason':reason,'parts':indices})
        if conflict:
            flag('conflict','乐器名与模板冲突，疑似声部互换',conflict)
        if uncertain:
            flag('unknown','发声谱表缺少可靠乐器名，按谱号和顺序暂配',uncertain)
        if missing:
            flag('rests','模板中的这些声部补了整页休止，请核对是否原谱省略',missing)
        groups = page.get('groups',[])
        if len({g['staves'] for g in groups})>1:
            flag('change','同页各行编制不同，核对换行处乐器归属',[])
            issues[-1]['bar'] = groups[0]['bars']+1
    return template+1,slots,issues


def verify_merge(pages, paths, slots, output):
    """Compare each source part to the assembled result, including notes replaced by rests."""
    merged = ET.parse(output).getroot().findall('part')
    expected = sum(page['bars'] for page in pages)
    if len(merged)!=max(len(p['parts']) for p in pages) or any(len(p.findall('measure'))!=expected for p in merged):
        raise ValueError('合并时丢失或重复了页面、小节或声部，已隔离本次输出')
    bars = [p.findall('measure') for p in merged]
    offset, issues, geometry = 0, [], []
    for i,(page,path) in enumerate(zip(pages,paths),1):
        n = page['page']
        for k in range(page['bars']):
            tempos = {v.get('tempo') for part in bars for v in part[offset+k].findall('.//sound[@tempo]')}
            if len(tempos)>1:
                issues.append({'page':n,'code':'tempo','bar':k+1,
                               'reason':'同小节有多个速度标记，请核对 '+', '.join(sorted(tempos))})
        for j,part in enumerate(ET.parse(path).findall('part')):
            dest = slots[i][j]
            for k,bar in enumerate(part.findall('measure')):
                if pitches(bar)!=pitches(bars[dest][offset+k]):
                    issues.append({'page':n,'code':'notes','bar':k+1,'parts':[j+1],
                                   'reason':f'合并后音符改变或变成休止，目标声部 {dest+1}'})
        if len(page['boxes'])==page['bars']:
            for j,b in enumerate(page['boxes']):
                geometry.append(dict(b,label=str(offset+j+1),printed_index=offset+j))
        page['first_bar'] = offset+1
        page['slots'] = [s+1 for s in slots[i]]
        offset += page['bars']
    return geometry,issues
