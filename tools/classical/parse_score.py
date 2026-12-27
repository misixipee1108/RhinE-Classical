"""Offline MusicXML/MXL/MIDI -> unaligned score events. Never writes the input."""
import argparse
import copy
import hashlib
import json
import math
from pathlib import Path
import sys
import zipfile

from music21 import converter, stream, tempo, bar, repeat, midi
from score_reader.section_activity import merge_intervals


def load_midi_channels(path):
    # A type-0 track may contain the entire orchestra. Preserve channel identity even
    # when several channels share a GM program (e.g. violin I/II/viola as Strings).
    mf = midi.MidiFile()
    mf.open(str(path))
    try:
        mf.read()
    finally:
        mf.close()
    if mf.format == 2:
        raise ValueError('MIDI type 2 contains independent sequences; export one movement as type 0/1')
    tracks = []
    for original in mf.tracks:
        clock = 0
        absolute = []
        for event in original.events:
            if isinstance(event, midi.DeltaTime):
                clock += event.time
            else:
                absolute.append((clock,event))
        channels = sorted({e.channel for _,e in absolute if e.isNoteOn()})
        if len(channels) <= 1:
            tracks.append(original)
            continue
        for channel in channels:
            track = midi.MidiTrack(len(tracks))
            last = 0
            for tick,event in absolute:
                voice = isinstance(event.type, (midi.ChannelVoiceMessages, midi.ChannelModeMessages))
                if voice and event.channel != channel:
                    continue
                event = copy.copy(event)  # MIDI event payloads are scalars/bytes; never clone the owning track
                if event.type == midi.MetaEvents.SEQUENCE_TRACK_NAME:
                    event.data = event.data + f' [channel {channel}]'.encode('ascii')
                delta = midi.DeltaTime(track)
                delta.time = tick-last
                event.track = track
                track.events.extend([delta,event])
                last = tick
            tracks.append(track)
    mf.tracks = tracks
    mf.format = 1
    return midi.translate.midiFileToStream(mf, quantizePost=False)


def load_score(path):
    path = Path(path)
    if path.suffix.lower() not in {'.xml', '.musicxml', '.mxl', '.mid', '.midi'}:
        raise ValueError('Expected MusicXML, MXL or MIDI')
    if not path.is_file() or path.stat().st_size > 32 * 1024 * 1024:
        raise ValueError('Missing or oversized score (32 MB limit)')
    if path.suffix.lower() == '.mxl':
        with zipfile.ZipFile(path) as archive:
            if sum(i.file_size for i in archive.infolist()) > 64 * 1024 * 1024:
                raise ValueError('Expanded MXL exceeds 64 MB')
            for i in archive.infolist():
                if i.filename.lower().endswith(('.xml', '.musicxml')):
                    check_xml(archive.read(i))
    elif path.suffix.lower() in {'.xml', '.musicxml'}:
        check_xml(path.read_bytes())
    score = load_midi_channels(path) if path.suffix.lower() in {".mid", ".midi"} else converter.parse(str(path), forceSource=True)
    if not isinstance(score, (stream.Score, stream.Part)):
        raise ValueError('Expected one score, not an opus')
    if isinstance(score, stream.Part):
        container = stream.Score()
        container.insert(0, score)
        score = container
    return score


def check_xml(data):
    # Standard MusicXML uses a public DOCTYPE; reject entity declarations (not the standard DOCTYPE).
    if b'<!ENTITY' in data.upper().replace(b'\x00', b''):
        raise ValueError('XML entity declarations are not supported')


def inventory(score):
    return [{'part': f'part_{i+1}', 'source_id': str(p.id), 'name': p.partName or '',
             'instrument': p.getInstrument(returnDefault=True).instrumentName or ''}
            for i, p in enumerate(score.parts)]


def convert_score(score, mapping, valid_ids, repeat_policy='reject', default_bpm=120):
    if not math.isfinite(default_bpm) or default_bpm <= 0:
        raise ValueError('Default BPM must be positive')
    parts = inventory(score)
    if not parts:
        raise ValueError('No parts')
    repeats = any(isinstance(x, (bar.Repeat, repeat.RepeatExpression)) for x in score.recurse())
    if repeats and repeat_policy == 'reject':
        raise ValueError('Repeats/jumps found: explicitly choose --repeats expand or written')
    if repeats and repeat_policy == 'expand':
        score = score.expandRepeats()  # fail rather than silently ignore unexpandable endings/jumps
    score = score.toSoundingPitch(inPlace=False)
    if len(score.parts) != len(parts):
        raise ValueError('Expansion changed part count; review mapping')
    unknown = set(mapping) - {p['part'] for p in parts}
    if unknown:
        raise ValueError(f'Unknown mapped parts: {sorted(unknown)}')
    marks = {}
    for mark in score.recurse().getElementsByClass(tempo.MetronomeMark):
        bpm = mark.getQuarterBPM()
        if bpm is None:
            continue
        offset = float(mark.getOffsetInHierarchy(score))
        bpm = float(bpm)
        if not math.isfinite(bpm) or bpm <= 0:
            raise ValueError('Invalid tempo')
        if offset in marks and abs(marks[offset] - bpm) > 1e-6:
            raise ValueError('Conflicting simultaneous tempo marks')
        marks[offset] = bpm
    assumed = 0 not in marks
    marks.setdefault(0., default_bpm)
    tempos = sorted(marks.items())

    def seconds(q):
        total = 0.
        for i, (start, bpm) in enumerate(tempos):
            end = tempos[i+1][0] if i+1 < len(tempos) else q
            if q > start:
                total += max(0., min(q, end)-start)*60/bpm
        return total

    intervals, notes = {}, []
    for i, part in enumerate(score.parts):
        key = f'part_{i+1}'
        sounding = list(part.flatten().notes)
        section = mapping.get(key)
        if sounding and section not in valid_ids:
            raise ValueError(f'{key}: supply a valid explicit section mapping (no instrument guessing)')
        for n in sounding:
            start, length = float(n.offset), float(n.duration.quarterLength)
            if length == 0:  # grace notes have no notated duration; explicit diagnostic below
                continue
            end = start + length
            if not all(math.isfinite(v) for v in (start, end)) or start < 0 or end <= start:
                raise ValueError('Invalid note interval')
            intervals.setdefault(section, []).append((start, end))
            pitches = [float(p.midi) for p in getattr(n, 'pitches', [])]
            notes.append({'part': key, 'section': section, 'start_q': start, 'end_q': end, 'pitches_midi': pitches})
    events = []
    for section, values in intervals.items():
        for start, end in merge_intervals(values):
            events.append({'section': section, 'start_q': start, 'end_q': end,
                           'start_score_sec': seconds(start), 'end_score_sec': seconds(end)})
    if not events:
        raise ValueError('Score has no sounding duration')
    return {'schema_version': 1, 'mode': 'score_unaligned', 'time_domain': 'score',
            'parts': parts, 'mapping': mapping, 'repeat_policy': repeat_policy,
            'tempo_map': [{'quarter': q, 'bpm': bpm} for q, bpm in tempos],
            'events': sorted(events, key=lambda e: (e['start_q'], e['section'])), 'notes': notes,
            'diagnostics': ['NOT recording time; alignment required.',
                            'Grace notes omitted; fermatas/rubato not inferred; pitches converted to sounding pitch.',
                            f'Initial tempo assumed: {assumed}; fallback BPM: {default_bpm}.',
                            f'Repeats detected: {repeats}; policy: {repeat_policy}.']}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('score', type=Path)
    parser.add_argument('--inventory', action='store_true')
    parser.add_argument('--mapping', type=Path)
    parser.add_argument('--layout', type=Path, default=Path(__file__).resolve().parents[2] / 'theme/assets/classical/layouts/symphony.json')
    parser.add_argument('--repeats', choices=['reject', 'expand', 'written'], default='reject')
    parser.add_argument('--default-bpm', type=float, default=120)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    try:
        score = load_score(args.score)
        if args.inventory:
            print(json.dumps(inventory(score), ensure_ascii=False, indent=2))
            return
        if not args.mapping or not args.output:
            raise ValueError('--mapping and --output are required; first use --inventory')
        if args.output.exists() or args.output.resolve() == args.score.resolve():
            raise ValueError('Output must be a new file')
        layout = json.loads(args.layout.read_text(encoding='utf-8-sig'))
        ids = [s['id'] for s in layout['sections']]
        if layout['schema_version'] != 1 or len(set(ids)) != len(ids):
            raise ValueError('Invalid layout IDs')
        mapping = json.loads(args.mapping.read_text(encoding='utf-8-sig'))
        if not isinstance(mapping, dict):
            raise ValueError('Mapping must be an object')
        result = convert_score(score, mapping, set(ids), args.repeats, args.default_bpm)
        result['source'] = {'file': args.score.name, 'sha256': hashlib.sha256(args.score.read_bytes()).hexdigest()}
        with args.output.open('x', encoding='utf-8') as out:
            json.dump(result, out, ensure_ascii=False, indent=2, allow_nan=False)
        print(f"Wrote {len(result['events'])} score-time intervals; not aligned to recording.")
    except Exception as exc:
        parser.exit(2, f'Score error: {exc}\n')


if __name__ == '__main__':
    main()
