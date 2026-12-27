"""Versioned workspace schema shared with classical-score-model.js."""
import math


def finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def validate(data):
    if data.get('schema_version') != 1 or not isinstance(data.get('revision'), int) or data['revision'] < 0:
        raise ValueError('总谱数据版本无效')
    import re
    if not re.fullmatch('[0-9a-f]{64}', data.get('document_id', '')):
        raise ValueError('PDF 指纹无效')
    duration = data['recording']['duration']
    if not finite(duration) or duration <= 0 or not isinstance(data['recording']['identity'], str):
        raise ValueError('录音身份无效')
    for field in ('pages', 'measures', 'occurrences', 'annotations', 'issues'):
        if not isinstance(data.get(field), list):
            raise ValueError('总谱数据不完整')
    for page in data['pages']:
        if (type(page.get('number')) is not int or page['number'] < 1
                or not all(finite(page.get(k)) and page[k] > 0 for k in ('width', 'height'))):
            raise ValueError('页面尺寸无效')
    pages = {p['number'] for p in data['pages']}
    if len(pages) != len(data['pages']):
        raise ValueError('页码重复')
    ids, occurrences, annotations = set(), set(), set()
    def rect(value):
        return (isinstance(value, list) and len(value) == 4 and all(finite(x) for x in value)
                and min(value[:2]) >= 0 and min(value[2:]) > 0
                and value[0] + value[2] <= 1.000001 and value[1] + value[3] <= 1.000001)
    for m in data['measures']:
        if m['id'] in ids or m['page'] not in pages or not rect(m['rect']):
            raise ValueError('小节区域无效')
        ids.add(m['id'])
    end = -1
    for o in data['occurrences']:
        if o['id'] in occurrences or o['measure_id'] not in ids or o['status'] not in ('blocked', 'candidate', 'reviewed'):
            raise ValueError('演奏位置无效')
        if o['status'] != 'blocked':
            a, b = o['start'], o['end']
            if not all(finite(x) for x in (a, b)) or a < max(0, end - 1e-8) or not a < b <= duration + 1e-6:
                raise ValueError('录音时间无效')
            end = b
        occurrences.add(o['id'])
    for a in data['annotations']:
        if (a['id'] in annotations or a['page'] not in pages or not rect(a['rect'])
                or a['type'] not in ('point', 'range', 'text') or not isinstance(a['text'], str) or len(a['text']) > 10000):
            raise ValueError('标注无效')
        if a.get('occurrence_id') and a['occurrence_id'] not in occurrences:
            raise ValueError('标注关联失效')
        if 'time' in a and (not finite(a['time']) or not 0 <= a['time'] < duration):
            raise ValueError('标注时间无效')
        annotations.add(a['id'])
    return data
