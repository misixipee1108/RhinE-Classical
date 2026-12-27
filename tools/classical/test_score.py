import tempfile
from pathlib import Path
import unittest
import subprocess
import sys
import json
from music21 import stream, note, chord, tempo, meter, bar, instrument
from parse_score import convert_score, load_score, merge_intervals


class ScoreTests(unittest.TestCase):
    def score(self):
        s=stream.Score(); p=stream.Part(id='P1'); p.partName='Violin I'
        p.insert(0, instrument.Violin()); p.insert(0, tempo.MetronomeMark(number=60))
        p.append(note.Note('C4',quarterLength=1)); p.append(chord.Chord(['E4','G4'],quarterLength=1))
        p.append(note.Rest(quarterLength=1)); p.insert(3,tempo.MetronomeMark(number=120))
        p.insert(3,note.Note('D4',quarterLength=2)); s.insert(0,p); return s

    def test_rest_chord_tempo_and_merge(self):
        d=convert_score(self.score(),{'part_1':'violin_1'},{'violin_1'})
        self.assertEqual([(e['start_q'],e['end_q']) for e in d['events']],[(0,2),(3,5)])
        self.assertEqual(d['events'][1]['end_score_sec'],4)
        self.assertEqual(d['mode'],'score_unaligned')
        self.assertEqual(merge_intervals([(1,3),(0,2),(4,5)]),[[0,3],[4,5]])

    def test_mapping_required(self):
        with self.assertRaises(ValueError):convert_score(self.score(),{}, {'violin_1'})

    def test_many_parts_one_section_and_transposition(self):
        s=stream.Score()
        for offset in [0,1]:
            p=stream.Part();p.atSoundingPitch=False;p.insert(0,instrument.Clarinet())
            p.insert(offset,note.Note('C4',quarterLength=2));s.insert(0,p)
        d=convert_score(s,{'part_1':'clarinet','part_2':'clarinet'},{'clarinet'})
        self.assertEqual([(e['start_q'],e['end_q']) for e in d['events']],[(0,3)])
        self.assertEqual(d['notes'][0]['pitches_midi'],[58])

    def test_xml_mxl_midi_roundtrip(self):
        with tempfile.TemporaryDirectory() as folder:
            for fmt,suffix in [('musicxml','.musicxml'),('mxl','.mxl'),('midi','.mid')]:
                path=Path(folder)/('test'+suffix)
                self.score().write(fmt,fp=path)
                loaded=load_score(path)
                d=convert_score(loaded,{f'part_{i+1}':'violin_1' for i,_ in enumerate(loaded.parts)},{'violin_1'})
                self.assertEqual(len(d['events']),2)
                self.assertAlmostEqual(d['events'][-1]['end_q'],5,places=3)

    def test_repeats(self):
        s=stream.Score();p=stream.Part();m=stream.Measure(number=1)
        m.insert(0,meter.TimeSignature('4/4'));m.append(note.Note('C4',quarterLength=4))
        m.leftBarline=bar.Repeat(direction='start');m.rightBarline=bar.Repeat(direction='end',times=2)
        p.append(m);s.insert(0,p)
        with self.assertRaises(ValueError):convert_score(s,{'part_1':'violin_1'},{'violin_1'})
        d=convert_score(s,{'part_1':'violin_1'},{'violin_1'},'expand')
        self.assertEqual(d['events'][-1]['end_q'],8)

    def test_invalid_and_empty(self):
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder)/'broken.musicxml';p.write_text('<broken>')
            with self.assertRaises(Exception):load_score(p)
        with self.assertRaises(ValueError):convert_score(stream.Score(),{},set())

    def test_cli(self):
        with tempfile.TemporaryDirectory() as folder:
            base=Path(folder); src=base/'score.musicxml';self.score().write('musicxml',fp=src)
            mapping=base/'mapping.json';mapping.write_text(json.dumps({'part_1':'violin_1'}))
            command=[sys.executable,str(Path(__file__).with_name('parse_score.py')),str(src)]
            inv=subprocess.run(command+['--inventory'],capture_output=True,text=True)
            self.assertEqual(inv.returncode,0,inv.stderr);self.assertEqual(json.loads(inv.stdout)[0]['part'],'part_1')
            args=command+['--mapping',str(mapping),'--output',str(base/'out.json')]
            result=subprocess.run(args,capture_output=True,text=True)
            self.assertEqual(result.returncode,0,result.stderr)
            self.assertEqual(json.loads((base/'out.json').read_text())['time_domain'],'score')
            self.assertNotEqual(subprocess.run(args,capture_output=True).returncode,0)


if __name__=='__main__':unittest.main()
