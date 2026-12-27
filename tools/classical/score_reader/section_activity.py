"""Project sounding MusicXML parts onto the hall's section IDs in recording time."""
from collections import defaultdict
import re
import unicodedata

from .section_rosters import PAGE_ROWS, STRINGS, SYSTEM_ROWS

VERSION = 3

# Keep the audit's stricter identity checks separate. Several instruments share
# one lighting group, e.g. piccolo/flutes and bass clarinet/clarinets.
LABELS = {
    'flute': r'fl|flutes?|floten?|flaut[oi]|picc(?:olo)?|ottavino|长笛|短笛',
    'oboe': r'ob|oboe[sn]?|oboi|engl(?:isch(?:es)?)? hor[n]?|english horn|cor anglais|双簧管|英国管',
    'clarinet': r'cl|bcl|klar|clar|(?:bass ?)?[ck]larinet(?:t[ei]n?|s)?|单簧管|黑管',
    'bassoon': r'fag|fg|(?:contra)?bassoons?|(?:kontra|contra)?fagott[ieo]?|大管|巴松',
    'horn': r'hrn|horn[s]?|horner|corn[oi]|french horn|圆号',
    'trumpet': r'trp|tpt|trumpets?|trompeten?|tromb[ae]|小号',
    'trombone': r'tbn|trb|pos|trombon[ei]s?|posaunen?|长号',
    'tuba': r'tuba|basstuba|大号',
    'timpani': r'timp|timpani|pauken|pk|定音鼓',
    'percussion': r'percussion|perc|trgl|triang(?:le|el)|tam ?tam|cymbals?|piatti|(?:snare|bass) drum|打击乐|大鼓|钹',
    'harp': r'harp[s]?|harfe|arpa|竖琴',
    'piano': r'piano(?:forte)?|klavier|pf|钢琴',
    'violin': r'violins?|violino|violini|violinen?|violons?|vln|vl|vn|小提琴',
    'viola': r'vla|va|violas?|viole|bratschen?|中提琴',
    'cello': r'vc|vcl|(?:violon)?cell[oi]?s?|violoncelles?|大提琴',
    'bass': r'cb|kb|(?:contra|kontra|double ?)bass(?:i|o|es|e)?|e basso|低音提琴|贝斯',
}
PATTERNS = [(key, re.compile(r'^(?:'+expr+r')(?=$| |\d)')) for key, expr in LABELS.items()]


def section(label):
    text = unicodedata.normalize('NFKD', label.casefold())
    text = ''.join(c for c in text if not unicodedata.combining(c))
    text = re.sub(r'[\W_]+', ' ', text).strip()
    # Do not duplicate a shared trombone/tuba line onto two independent desks.
    if 'tuba' in text and re.search(r'\b(?:tr|trb|trombon\w*)\b', text):
        return ''
    name = re.sub(r'^(?:(?:\d+|i{1,3}|first|second) +)+|^第[一二]', '', text)
    for key, pattern in PATTERNS:
        if pattern.match(name):
            if key == 'violin':
                if re.search(r'\b(?:ii|2|second)\b|第二', text):
                    return 'violin_2'
                if re.search(r'\b(?:i|1|first)\b|第一', text):
                    return 'violin_1'
            return key
    return ''


def anchored_parts(names, clefs, common):
    """Recover omitted labels from a stable upper block or a string section."""
    def fill(at, values):
        for i, value in enumerate(values, at):
            if not names[i]:
                names[i] = value

    if common and re.match('GGGGGGFGGG[CF]FF', clefs):
        fill(0, common)
        if len(names) == 18 and clefs[13:15] == 'GG':
            fill(13, STRINGS)
        elif len(names) == 17 and clefs[13:15] == 'GG':
            fill(13, STRINGS[:2])
    elif clefs.startswith('GGGFGGF') and names[3:7] == ['bassoon', 'horn', 'trumpet', 'timpani']:
        fill(0, ('flute', 'oboe', 'clarinet'))

    # A pair of printed I/II labels is sometimes recognized as I/I.
    for i in range(len(names)-3):
        if (all(n.startswith('violin') for n in names[i:i+2]) and names[i+2] in ('', 'viola')
                and (clefs[i+2] == 'C' or names[i+2] == 'viola' or names[i+3] == 'cello')):
            if names[i:i+2] != ['violin_2', 'violin_1']:
                names[i:i+2] = STRINGS[:2]
            fill(i+2, ('viola',))
    if (len(names) >= 5 and clefs[-5:-3] == 'GG' and names[-1] == 'bass'
            and (names[-3] == 'viola' or names[-2] == 'cello' or clefs[-3] == 'C')):
        fill(len(names)-5, STRINGS)
    if common and clefs.endswith('GGCFF'):
        fill(len(names)-5, STRINGS)
    if names.count('violin') == 1 and 'violin_1' not in names:
        names[names.index('violin')] = 'violin_1'


def assignments(pages, xml_names, fingerprint=''):
    """Resolve physical rows first, then apply the merge's 1-based destination slots."""
    profiles = []
    common = None
    references = PAGE_ROWS.get(fingerprint, {})
    for page in pages:
        parts = page.get('parts') or []
        slots = page.get('slots') or list(range(1, len(parts)+1))
        names = [section(p.get('name') or '') for p in parts]
        clefs = ''.join((p.get('clef') or '?')[0] for p in parts)
        ref = references.get(page['page'])
        if ref and len(ref) == len(parts):
            names = list(ref)
            if re.match('GGGGGGFGGG[CF]FF', clefs):
                common = ref[:13]
        profiles.append((slots, names, clefs))

    # Fixed systems inherit the labels on their first named page. On variable
    # layouts, require compatible clefs before inheriting a sparse page label.
    rows, by_clef = defaultdict(set), defaultdict(set)
    for slots, names, clefs in profiles:
        anchored_parts(names, clefs, common)
        for i, name in enumerate(names):
            if name and name != 'violin':
                rows[len(names), i].add(name)
                by_clef[len(names), i, clefs[i]].add(name)

    fixed = len({len(names) for _, names, _ in profiles}) == 1
    known_sizes = {len(ref) for ref in references.values()}
    fallback = [section(name) for name in xml_names]
    for slots, names, clefs in profiles:
        if not slots:
            yield {i: n for i, n in enumerate(fallback, 1) if n and n != 'violin'}
            continue
        mapped = {}
        for i, (slot, name) in enumerate(zip(slots, names)):
            options = rows[len(names), i]
            if len(options) > 1 or not (fixed or len(names) in known_sizes):
                options = by_clef[len(names), i, clefs[i]]
            if not name and len(options) == 1:
                name = next(iter(options))
            if not name and not options and len(slots) == len(fallback):
                name = fallback[slot-1]
            if name and name != 'violin':
                mapped[slot] = name
        yield mapped


def measure_sections(report, xml_names):
    pages, fingerprint = report['pages'], report.get('pdf_sha256', '')
    systems = SYSTEM_ROWS.get(fingerprint, {})
    desks = {}
    for page, mapping in zip(pages, assignments(pages, xml_names, fingerprint)):
        first = page['first_bar']-1
        refs, groups, slots = systems.get(page['page']), page.get('groups', []), page.get('slots', [])
        if (refs and [len(names) for _, names in refs] == [g['staves'] for g in groups]
                and len(slots) == len(refs[0][0]) and sum(g['bars'] for g in groups) == page['bars']):
            for group, (rows, names) in zip(groups, refs):
                local = {slots[i-1]: n for i, n in zip(rows, names) if n}
                for i in range(first, first+group['bars']):
                    desks[str(i)] = local
                first += group['bars']
        else:
            for i in range(first, first+page['bars']):
                desks[str(i)] = mapping
    return desks


def merge_intervals(items):
    merged = []
    for start, end in sorted(items):
        if merged and start <= merged[-1][1] + 1e-8:
            merged[-1][1] = max(end, merged[-1][1])
        else:
            merged.append([start, end])
    return merged


def project(report, bars, xml_names, occurrences, recording):
    """Map the same written measure once for every occurrence, including repeats."""
    desks = measure_sections(report, xml_names)
    groups = defaultdict(list)
    mapped = sounding = 0
    for occurrence in occurrences:
        key = occurrence['measure_id']
        if key not in desks:
            continue
        bar = bars[int(key)]
        start, end = occurrence['start'], occurrence['end']
        for slot, (length, notes) in bar.get('activity', {}).items():
            sounding += 1
            name = desks[key].get(slot)
            if not name:
                continue
            mapped += 1
            unit = (end-start)/max(length, bar['length'])
            for a, b in notes:
                groups[name].append((start+a*unit, min(end, start+b*unit)))
    events = [{'section': name, 'start_sec': a, 'end_sec': b}
              for name, spans in groups.items() for a, b in merge_intervals(spans)]
    events.sort(key=lambda e: (e['start_sec'], e['section']))
    # Use the same recording-time contract as align_score.align_events. There
    # are no synthetic score-time anchors and no implicit human review.
    return dict(version=VERSION, schema_version=1, mode='score_aligned', layout='symphony',
                time_domain='recording', duration_sec=recording['duration'], events=events,
                recording=dict(path=recording['path'], subsong=recording.get('subsong', 0),
                               file_size=recording['size'], duration_sec=recording['duration']),
                alignment=dict(reviewed=False, method='follow', mapped=mapped, sounding=sounding))
