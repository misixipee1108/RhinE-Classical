"""Measure addresses and recording projection; does not change the legacy DTW algorithm."""
from collections import Counter
from pathlib import Path
import sys
import json
import hashlib
import numpy as np
from music21 import stream
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from parse_score import load_score, convert_score
from align_score import score_seconds, score_chroma, audio_chroma, suggest_anchors, validate_anchors
from score_reader.storage import read, digest


def symbolic(path, repeats='written'):
    score = load_score(path)
    # A stable printed-measure identity survives music21 repeat expansion.
    printed = list(score.parts[0].getElementsByClass(stream.Measure))
    if not printed:
        raise ValueError('没有识别到小节')
    for part in score.parts:
        measures = list(part.getElementsByClass(stream.Measure))
        if len(measures) != len(printed):
            raise ValueError('各声部小节数量不一致，请校正识谱结果')
        for i, measure in enumerate(measures):
            measure.editorial['rhine_printed_index'] = i
    performed = score.expandRepeats() if repeats == 'expand' else score
    mapping = {f'part_{i+1}': f'part_{i+1}' for i in range(len(performed.parts))}
    data = convert_score(performed, mapping, set(mapping), 'written')
    occurrences, counts = [], Counter()
    for measure in performed.parts[0].getElementsByClass(stream.Measure):
        index = measure.editorial.get('rhine_printed_index')
        if index is None:
            raise ValueError('反复展开丢失小节身份')
        start = float(measure.offset)
        end = start + float(measure.duration.quarterLength)
        if end <= start:
            raise ValueError('小节时值无效')
        counts[index] += 1
        occurrences.append({'printed_index': index, 'pass': counts[index], 'label': str(measure.measureNumberWithSuffix()),
                            'score_start': score_seconds(start, data['tempo_map']),
                            'score_end': score_seconds(end, data['tempo_map'])})
    return data, occurrences, len(printed)


def content_key(data):
    notes = sorted((round(n['start_q'], 8), round(n['end_q'], 8), tuple(sorted(n['pitches_midi']))) for n in data['notes'])
    return hashlib.sha256(json.dumps([notes,data['tempo_map']],sort_keys=True).encode()).hexdigest()


def reference_anchors(reference, data, performed, recording, audio):
    """Reuse only exact musical content + performed order + verified recording, never title matching."""
    timeline = read(reference['timeline'])
    r = timeline['recording']
    if (not timeline['alignment'].get('reviewed') or r['subsong'] != recording['subsong']
            or r['file_size'] != recording['size'] or abs(r['duration_sec']-recording['duration']) > 1e-6
            or digest(audio) != r.get('sha256')):
        return None
    if digest(reference['musicxml']) != timeline['score_source']['sha256']:
        return None
    original, sequence, _ = symbolic(reference['musicxml'], reference.get('repeats','written'))
    if content_key(data) != content_key(original):
        return None
    if [(o['printed_index'],o['score_start'],o['score_end']) for o in performed] != [(o['printed_index'],o['score_start'],o['score_end']) for o in sequence]:
        return None
    return timeline['alignment']['anchors']


def align(musicxml, audio, geometry, recording, repeats='written', anchors=None, reference=None):
    data, performed, count = symbolic(musicxml, repeats)
    if len(geometry) != count or any(not m.get('recognized') for m in geometry):
        raise ValueError(f'小节区域与乐谱不一致：区域 {len(geometry)}，乐谱 {count}；请校正后匹配')
    for o in performed:
        geometry[o['printed_index']]['label'] = o['label']
    end = max(o['score_end'] for o in performed)
    if anchors is None and reference:
        anchors = reference_anchors(reference, data, performed, recording, audio)
    if anchors is None:
        # Existing alignment inputs contain only score seconds and recording seconds.
        audio_features, duration, _ = audio_chroma(audio)
        if abs(duration-recording['duration']) > .25:
            raise ValueError('解码时长与当前录音不一致，不支持未拆分的 SubSong')
        score_features, _ = score_chroma(data)
        anchors, report = suggest_anchors(score_features, audio_features, end, duration)
    else:
        anchors = validate_anchors(anchors, end, recording['duration'])
        report = {'method': 'reviewed-reference', 'reviewed': True}
    result = []
    for i, o in enumerate(performed):
        a, b = np.interp([o['score_start'],o['score_end']], np.asarray(anchors)[:,0], np.asarray(anchors)[:,1])
        if b-a <= 1e-6:
            raise ValueError('对齐后小节时值为零')
        weak = any(w['mean_similarity'] < .60 and w['start_sec'] < b and w['end_sec'] > a for w in report.get('windows',[]))
        implausible = b-a < .1 or (b-a)/(o['score_end']-o['score_start']) > 12
        blocked = not report.get('reviewed') and (weak or implausible)
        result.append({**o, 'id': f'occ-{i+1}', 'measure_id': geometry[o['printed_index']]['id'],
                       'start': float(a), 'end': float(b), 'status': 'blocked' if blocked else 'reviewed' if report.get('reviewed') else 'candidate',
                       **({'reason':'局部匹配较弱或时值异常，请听辨校正'} if blocked else {})})
    report['blocked_measures'] = sum(o['status']=='blocked' for o in result)
    report['timing_accuracy_measured'] = False
    return result, np.asarray(anchors).tolist(), report
