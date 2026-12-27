"""Listening aid for converted scores. All positions are estimates, independent of editorial data."""
from collections import Counter
from itertools import product
from pathlib import Path
import re
import statistics
import xml.etree.ElementTree as ET

from . import conversion, section_activity
from .score_library import key
from .storage import digest, read, within, write

VERSION = 1
STEP = .2
PITCH = dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)
ROMAN = 'I II III IV V VI VII VIII IX X XI XII XIII XIV XV XVI'.split()


def movement_number(meta):
    for field in ('movement', 'title'):
        value = str(meta.get(field, '')).strip()
        # Require a movement delimiter. "Symphony No. 4" is a work number.
        m = re.search(r'(?:^|[:：–—]\s*|\s-\s)(?:mov(?:ement)?\.?\s*)?'
                      r'([IVX]+|\d{1,2})(?=[.:：)\s-]|$)', value, re.I)
        if m:
            token = m[1].upper()
            if token in ROMAN:
                return ROMAN.index(token) + 1
            if token.isdigit() and int(token):
                return int(token)
        m = re.search(r'第\s*([一二三四五六七八九十]|\d+)\s*乐章', value)
        if m:
            return int(m[1]) if m[1].isdigit() else '一二三四五六七八九十'.index(m[1])+1
    return None


def select_movement(current, request):
    movements = current['movements']
    review = {'status':'ranges','message':'录音乐章与谱面范围不一致，请核对起始页'}
    if current.get('status')=='ranges':
        return review
    if not movements:
        return {'status':'pending','message':'请先在「识谱任务」中识别当前总谱'}
    number = request.get('number')
    if not number and not request.get('choose'):
        number = movement_number(request.get('meta', {}))
        if len(movements)==1 and len(current.get('ranges',[]))<=1:
            if number and (number!=movements[0]['number'] or current.get('method')=='uncertain'
                           or any('暂按单乐章' in issue.get('reason','') for issue in current.get('boundaries',[]))):
                return review
            if not number and current.get('method')=='finale':
                return review
            return movements[0]
        if number and number>len(current.get('ranges',[])) and all(m['number']!=number for m in movements):
            return review
    for m in movements:
        if m['number'] == number:
            return m
    return {'status': 'choose', 'choices': [{'number': m['number'], 'pages': m['range'][:2]}
                                             for m in movements]}


def part_notes(measure, divisions, transpose, activity=None):
    """Read a part in local quarter lengths. Merge voices, keeping chord onsets."""
    at = onset = end = 0.
    notes = []
    for e in measure:
        if e.tag == 'attributes':
            divisions = max(1., float(e.findtext('divisions', divisions)))
            transpose = int(e.findtext('transpose/chromatic', transpose))
        elif e.tag in ('backup', 'forward', 'note'):
            length = float(e.findtext('duration', '0')) / divisions
            if e.tag == 'backup':
                at = max(0., at-length)
                continue
            if e.tag == 'forward':
                at += length
                end = max(end, at)
                continue
            if e.find('grace') is not None or length <= 0:
                continue
            if e.find('chord') is None:
                onset, at = at, at+length
            end = max(end, onset+length)
            step = e.findtext('pitch/step')
            if (activity is not None and e.find('rest') is None and e.find('cue') is None
                    and (step in PITCH or e.find('unpitched') is not None)):
                activity.append((onset, onset+length))
            if step in PITCH:
                pitch = PITCH[step] + round(float(e.findtext('pitch/alter', '0'))) + transpose
                notes.append((onset, onset+length, pitch % 12))
    return divisions, transpose, end, notes


def read_bars(xml, count, xml_names=None):
    # A missing staff on one page must not move the clocks of the other parts.
    bars = [{'notes': [], 'lengths': [], 'votes': Counter()} for _ in range(count)]
    parts, names = 0, {}
    for _, part in ET.iterparse(xml, events=('end',)):
        if part.tag == 'score-part' and xml_names is not None:
            names[part.get('id')] = part.findtext('part-name') or part.findtext('score-instrument/instrument-name') or ''
        if part.tag != 'part':
            continue
        parts += 1
        if xml_names is not None:
            xml_names.append(names.get(part.get('id'), ''))
        divisions, transpose = 1., 0
        for bar, m in zip(bars, part.findall('measure')):
            activity = [] if xml_names is not None else None
            divisions, transpose, end, notes = part_notes(m, divisions, transpose, activity)
            if activity:
                bar.setdefault('activity', {})[parts] = (end, activity)
            if end > 0:
                bar['lengths'].append(end)
            bar['notes'].extend(notes)
            bar['votes'].update({r.get('direction') for r in m.iter('repeat')})
        part.clear()
    for bar in bars:
        bar['length'] = statistics.median(bar['lengths']) if bar['lengths'] else 0
        for direction in ('forward', 'backward'):
            bar[direction] = bar['votes'][direction] >= max(1, parts/2)
    return bars


def positions(report, bars):
    boxes = {g['printed_index']: g for g in report['geometry']}
    pages = report['pages']
    # Manuscripts with broken bar detection get a page clock, never a precise-looking cursor.
    if len(boxes) < .75*len(bars):
        return [], [page_position(p['page']) for p in pages]
    typical = statistics.median([b['length'] for b in bars if b['length']] or [4])
    order, measures = [], []
    for page in pages:
        first = page['first_bar'] - 1
        placed = len(order)
        for i in range(first, first+page['bars']):
            bar, g = bars[i], boxes.get(i)
            width = g['rect'][2] if g else 0
            if g and width < .025 and not bar['notes']:
                continue  # narrow blank fragment from a double barline
            length = bar['length'] or typical
            # Page-local time signatures sometimes pad every part with identical spurious rests.
            if length > typical and max((b for _, b, _ in bar['notes']), default=0) <= typical:
                length = typical
            bar['length'] = max(.25*typical, min(length, 3*typical))
            if not g or g['page'] != page['page'] or width > .8 or length > typical*3:
                m = page_position(page['page'])
            else:
                m = {'id': str(i), 'page': g['page'], 'rect': g['rect']}
            order.append(bar)
            measures.append({**m, 'id': str(i)})
        if len(order) == placed:
            measures.append(page_position(page['page']))
            order.append(dict(notes=[], length=typical, forward=False, backward=False))
    return order, measures


def page_position(n):
    return {'id': 'page-'+str(n), 'page': n, 'rect': [0, 0, 1, 1], 'page_only': True}


def play_orders(bars):
    """Compare written order with up to three supported, non-overlapping repeats."""
    start, sections = 0, []
    for i, bar in enumerate(bars):
        if bar['forward']:
            start = i
        if bar['backward'] and i-start >= 2:
            sections.append((start, i+1))
            start = i+1
            if len(sections) == 3:
                break
    for enabled in product((False, True), repeat=len(sections)):
        order = list(range(len(bars)))
        for (a, b), repeat in reversed(list(zip(sections, enabled))):
            if repeat:
                order[b:b] = range(a, b)
        yield order


def score_frames(bars, order, frames):
    import numpy as np
    from align_score import normalize
    edges = np.cumsum([0.] + [bars[i]['length'] for i in order])
    scale = (frames-1)/edges[-1]
    x = np.zeros((frames, 12), np.float32)
    for j, i in enumerate(order):
        for a, b, pitch in bars[i]['notes']:
            start = round((edges[j]+a)*scale)
            stop = round(min(edges[j]+b, edges[j+1])*scale)
            if start < edges[j+1]*scale:
                x[start:max(start+1, stop), pitch] += 1
    return normalize(np.sqrt(x)), edges*scale


def fit(score, audio, cancel):
    """Banded chroma DTW. Prefix minima evaluate all left steps in one vector operation."""
    import numpy as np
    n = len(audio)
    radius = min(900, max(24, round(n*.24)))
    previous = np.full(n+1, np.inf)
    previous[0] = 0
    trace = []
    penalty = .105
    for i, frame in enumerate(score):
        if i % 256 == 0 and cancel():
            raise InterruptedError('已取消跟随')
        lo, hi = max(0, i-radius), min(n, i+radius+1)
        cost = np.maximum(.03, .8-audio[lo:hi]@frame)
        diagonal, up = previous[lo:hi], previous[lo+1:hi+1]+penalty
        direct = np.minimum(diagonal, up) + cost
        total = np.cumsum(cost+penalty, dtype=float)
        base = direct-total
        best = np.minimum.accumulate(base)
        trace.append((lo, np.where(best < base, 2, (up < diagonal).astype(np.uint8))))
        previous.fill(np.inf)
        previous[lo+1:hi+1] = best+total
    i = j = n-1
    clock = np.zeros(n)
    while i >= 0:
        lo, row = trace[i]
        move = row[j-lo]
        if move != 2:
            clock[i] = j
            i -= 1
        if move != 1:
            j -= 1
    return previous[-1]/n, clock


def repeat_evidence(audio, clock, edges, order):
    """Confirm a candidate jump by comparing the two performed passages, allowing small tempo shifts."""
    import numpy as np
    reward = 0.
    for j in range(1, len(order)):
        if order[j] >= order[j-1]:
            continue
        count = order[j-1]-order[j]+1
        t = np.arange(edges[j+count]-edges[j])
        a, b = (np.interp(t+edges[k], np.arange(len(clock)), clock).astype(int) for k in (j-count, j))
        similarity = np.max([np.einsum('ij,ij->i', audio[a], audio[np.clip(b+lag, 0, len(audio)-1)])
                             for lag in range(-3, 4)], axis=0)
        reward += (similarity.mean()-.75)*len(t)/len(audio)
    return reward


def align(bars, audio, cancel):
    import numpy as np
    from align_score import normalize
    # Subtract the recording's sustained spectrum before comparing the pitch classes.
    audio = normalize(np.maximum(0, audio-np.median(audio, axis=0)))
    best = None
    for order in play_orders(bars):
        score, edges = score_frames(bars, order, len(audio))
        cost, clock = fit(score, audio, cancel)
        cost -= .35*repeat_evidence(audio, clock, edges, order)
        if best is None or cost < best[0]:
            best = cost, order, edges, clock
    cost, order, edges, clock = best
    # Separate collapsed boundaries locally without pulling a tempo change back to a linear clock.
    clock[0], clock[-1] = 0, len(audio)-1
    times = np.interp(edges, np.arange(len(audio)), clock)
    # Spread extreme warps over neighbours to avoid a burst of flashes at a missed bar.
    for _ in range(2):
        delta = np.diff(times)
        times[1:-1] += .18*np.diff(delta)
    gap = np.arange(len(times))*min(.28/STEP, .5*times[-1]/len(order))
    times = np.minimum(times, times[-1]-gap[-1]+gap)
    times = np.maximum.accumulate(times-gap)+gap
    return order, times/times[-1], float(cost)


def timeline(measures, order, fractions, duration):
    occurrences = []
    for j, i in enumerate(order):
        occurrences.append({'id': str(j), 'measure_id': measures[i]['id'], 'status': 'candidate',
                            'start': float(fractions[j])*duration, 'end': float(fractions[j+1])*duration})
    return {'measures': measures, 'occurrences': occurrences}


def execute(root, request, notify, cancel):
    recording, fingerprint = request['recording'], request['document_id']
    base = conversion.location(root, fingerprint)
    m = select_movement(conversion.state(base), request)
    if 'status' in m:
        return m
    xml = conversion.artifact(base, m)
    path = within(base, m['report'])
    if digest(path) != m['report_hash']:
        raise ValueError('谱面位置已改变，请重新识谱')
    audio = Path(recording['path'])
    stamp = key([VERSION, recording['identity'], audio.stat().st_mtime_ns,
                 fingerprint, m['number'], m['sha256'], m['report_hash']])
    cache = within(root, 'follow/'+stamp+'.json')
    previous = read(cache) if cache.exists() else None
    if previous and (previous['mode'] == 'page' or
                     previous.get('activity', {}).get('version') == section_activity.VERSION):
        return dict(previous, cached=True)
    report = read(path)
    if report['pdf_sha256'] != fingerprint or not report['pages']:
        raise ValueError('总谱与定位信息不一致，请重新识谱')
    notify('整理谱面位置', 0, 1)
    labels = []
    written = read_bars(xml, m['bars'], labels)
    bars, measures = positions(report, written)
    # Existing listeners keep the exact same alignment. Only project new activity.
    if previous:
        previous['activity'] = section_activity.project(report, written, labels, previous['occurrences'], recording)
        if cancel():
            raise InterruptedError('已取消跟随')
        write(cache, previous)
        return dict(previous, cached=True)
    duration = recording['duration']
    if recording.get('subsong'):
        raise ValueError('分轨录音请使用独立音轨文件进行跟随')
    if bars and any(b['notes'] for b in bars):
        from align_score import audio_chroma
        notify('正在对齐录音与总谱', 0, 1)
        try:
            features, seconds, _ = audio_chroma(audio, STEP)
        except (RuntimeError, ValueError) as e:
            raise ValueError('请使用可读取的独立音轨文件进行跟随') from e
        if abs(seconds-duration) > max(1., .002*duration):
            raise ValueError('录音长度与当前曲目不符，请使用独立音轨文件')
        order, fractions, _ = align(bars, features, cancel)
        mode = 'audio'
    else:
        measures = [page_position(p['page']) for p in report['pages']]
        order = list(range(len(measures)))
        fractions = [i/len(order) for i in range(len(order)+1)]
        mode = 'page'
    result = dict(timeline(measures, order, fractions, duration), status='ready', mode=mode,
                  number=m['number'], document_id=fingerprint, identity=recording['identity'])
    if mode == 'audio':
        result['activity'] = section_activity.project(report, written, labels, result['occurrences'], recording)
    if cancel():
        raise InterruptedError('已取消跟随')
    write(cache, result)
    return result
