"""No recording, recognition model or download is needed for these tests."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET

import numpy as np

from score_reader import conversion, follow, section_activity, worker
from score_reader.storage import write, digest


class FollowTest(unittest.TestCase):
    def test_movement(self):
        for title, n in [('IV. Sehr behaglich', 4), ('Symphony No. 4: II. Scherzo', 2),
                         ('第一乐章', 1), ('Symphony No. 1', None)]:
            self.assertEqual(follow.movement_number({'title': title}), n)
        state = {'movements': [{'number': n, 'range': [n, n, 0, 100]} for n in (1, 4)]}
        self.assertEqual(follow.select_movement(state, {})['status'], 'choose')
        self.assertEqual(follow.select_movement(state, {'number': 4})['number'], 4)
        self.assertEqual(follow.select_movement({'movements': []}, {})['status'], 'pending')

    def test_never_treat_a_whole_score_as_the_fourth_movement(self):
        single = {'movements':[{'range':[5,123,0,100],'number':1}], 'ranges':[[5,123,0,100]]}
        self.assertEqual(follow.select_movement(single,{'meta':{'title':'IV. Finale'}})['status'],'ranges')
        single['method']='uncertain'
        self.assertEqual(follow.select_movement(single,{'meta':{'title':'I. Allegro'}})['status'],'ranges')
        single['method']='finale'
        single['movements'][0]['number']=4
        self.assertEqual(follow.select_movement(single,{'meta':{'title':'IV. Finale'}})['number'],4)
        self.assertEqual(follow.select_movement(single,{'meta':{'title':'II. Largo'}})['status'],'ranges')
        self.assertEqual(follow.select_movement(single,{})['status'],'ranges')
        self.assertEqual(follow.select_movement(single,{'number':4})['number'],4)

    def test_independent_part_clocks(self):
        measure = ET.fromstring('''<measure>
        <attributes><divisions>2</divisions><transpose><chromatic>-2</chromatic></transpose></attributes>
        <note><pitch><step>C</step></pitch><duration>4</duration></note>
        <note><chord/><pitch><step>E</step></pitch><duration>4</duration></note>
        <backup><duration>4</duration></backup><forward><duration>2</duration></forward>
        <note><rest/><duration>2</duration></note></measure>''')
        self.assertEqual(follow.part_notes(measure, 1, 0), (2, -2, 2, [(0, 2, 10), (0, 2, 2)]))

    def test_tempo_and_repeat(self):
        bars = [dict(notes=[(0, 1, i)], length=1, forward=i==1, backward=i==4) for i in range(9)]
        for order in follow.play_orders(bars):
            widths = [12 if i<=2 else 8 for i in order]
            features = np.repeat(np.eye(12)[order], widths, axis=0)
            chosen, times, _ = follow.align(bars, features, lambda: False)
            self.assertEqual(chosen, order)
            self.assertTrue(np.all(np.diff(times)>0))
            self.assertAlmostEqual(times[3]*len(features), 36, delta=3)
            self.assertAlmostEqual(times[-1], 1)
        with self.assertRaises(InterruptedError):
            follow.align(bars, features, lambda: True)

    def test_fixed_rows_and_local_slots(self):
        def row(name, clef='G2'):
            return {'name':name, 'clef':clef}
        first = [row('Flöte'), row('Oboi'), row('Fagotti.', 'F4'), row('Corni in F')]
        unnamed = [row('Part '+str(i)) for i in range(1,5)]
        pages = [dict(page=i, parts=p, slots=slots) for i,p,slots in [
            (1, first, [1,2,3,4]), (2, unnamed, [1,2,3,4])]]
        one, two = section_activity.assignments(pages, [])
        self.assertEqual(one, {1:'flute',2:'oboe',3:'bassoon',4:'horn'})
        self.assertEqual(two, one)
        shorter = dict(page=3, parts=[row('English Horn'),row('Bcl.')], slots=[2,4])
        self.assertEqual(list(section_activity.assignments(pages+[shorter], []))[-1],
                         {2:'oboe',4:'clarinet'})
        self.assertEqual(section_activity.section('Tr.basso e Tuba.'), '')
        self.assertEqual(section_activity.section('第一小提琴'), 'violin_1')
        self.assertEqual(section_activity.section('Violini II.'), 'violin_2')
        self.assertEqual(section_activity.section('Flauto piccolo.'), 'flute')
        self.assertEqual(section_activity.section('Part 7'), '')

    def test_activity_rests_divisi_percussion_and_repeat(self):
        xml = """<score-partwise><part-list>
          <score-part id="A"><part-name>Flute</part-name></score-part>
          <score-part id="B"><part-name>Piccolo</part-name></score-part>
          <score-part id="C"><part-name>Oboe</part-name></score-part>
          <score-part id="D"><part-name>Triangel</part-name></score-part></part-list>
          <part id="B"><measure>
            <note><rest/><duration>2</duration></note>
            <note><pitch><step>A</step></pitch><duration>1</duration></note>
            <note><rest/><duration>1</duration></note>
          </measure></part>
          <part id="A"><measure>
            <forward><duration>1</duration></forward>
            <note><pitch><step>B</step></pitch><duration>1</duration></note>
            <note><chord/><pitch><step>C</step></pitch><duration>1</duration></note>
            <note><rest/><duration>2</duration></note>
          </measure></part>
          <part id="C"><measure><note><rest/><duration>4</duration></note></measure></part>
          <part id="D"><measure>
            <note><grace/><pitch><step>D</step></pitch></note>
            <forward><duration>3</duration></forward>
            <note><unpitched><display-step>B</display-step></unpitched><duration>1</duration></note>
          </measure></part></score-partwise>"""
        from io import StringIO
        labels = []
        bars = follow.read_bars(StringIO(xml), 1, labels)
        self.assertEqual(labels[:2], ['Piccolo','Flute'])
        report = {'pages':[dict(page=1,first_bar=1,bars=1)]}
        occurrences = [dict(measure_id='0', start=0, end=4), dict(measure_id='0', start=4, end=12)]
        result = section_activity.project(report, bars, labels, occurrences,
                                          dict(path='track', duration=12, size=100))
        self.assertEqual([(e['section'],e['start_sec'],e['end_sec']) for e in result['events']],
                         [('flute',1,3),('percussion',3,4),('flute',6,10),('percussion',10,12)])
        self.assertFalse(result['alignment']['reviewed'])

    def test_repacked_system_is_edition_specific(self):
        from score_reader.section_rosters import SYSTEM_ROWS
        fingerprint = next(iter(SYSTEM_ROWS))
        page = dict(page=221, first_bar=1, bars=17, slots=[1,3,7,8,9,10,12,13,16,17,19],
                    parts=[{'name':'Part '+str(i)} for i in range(11)],
                    groups=[dict(staves=n, bars=b) for n,b in [(11,5),(5,5),(4,7)]])
        report = dict(pdf_sha256=fingerprint,pages=[page])
        assigned = section_activity.measure_sections(report, [])
        self.assertEqual(assigned['0'][1],'clarinet')
        self.assertEqual(assigned['5'][7],'bassoon')
        self.assertEqual(assigned['10'],{1:'cello',3:'cello',7:'bass',8:'bass'})
        report['pdf_sha256'] = 'different'
        self.assertEqual(section_activity.measure_sections(report, [])['10'],{})

    def test_cache_and_integrity(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source = root/'recording.wav'
            source.write_bytes(b'placeholder')
            h = 'e'*64
            base = conversion.location(root, h)
            base.mkdir(parents=True)
            xml = base/'test.xml'
            xml.write_text('<score-partwise><part><measure><note><pitch><step>C</step></pitch>'
                           '<duration>1</duration></note></measure></part></score-partwise>')
            report = dict(pdf_sha256=h, pages=[dict(first_bar=1, bars=1, page=7)], geometry=[
                dict(printed_index=0, page=7, rect=[.1,.2,.5,.6], recognized=False)])
            m = dict(xml=xml.name, sha256=digest(xml), number=1, bars=1, report='report.json',
                     report_hash=write(base/'report.json', report))
            write(base/'state.json', {'movements':[m]})
            path, size = str(source), source.stat().st_size
            req = dict(action='follow', document_id=h, recording=dict(path=path, size=size, duration=20,
                       identity=json.dumps([path, 0, size, 20])))
            def run():
                return worker.execute(root, req, lambda *args: None, lambda: False)
            with patch('align_score.audio_chroma', return_value=(np.eye(12), 20, None)) as audio:
                result = run()
                self.assertEqual(result['mode'], 'audio')
                self.assertEqual(result['occurrences'][0]['end'], 20)
                self.assertEqual(result['occurrences'][0]['status'], 'candidate')
                self.assertTrue(run()['cached'])
                # Upgrade the first reader's existing cache without realigning the recording.
                cache = next((root/'follow').glob('*.json'))
                original = json.loads(cache.read_text())
                del original['activity']
                write(cache, original)
                upgraded = run()
                self.assertTrue(upgraded['cached'])
                self.assertEqual(upgraded['occurrences'], result['occurrences'])
                self.assertEqual(upgraded['activity'], result['activity'])
                audio.assert_called_once()
                report['geometry'] = []
                m['report_hash'] = write(base/'report.json', report)
                write(base/'state.json', {'movements':[m]})
                self.assertEqual(run()['mode'], 'page')
                self.assertEqual(run()['measures'][0]['page'], 7)
                xml.write_text('different')
                with self.assertRaises(ValueError):
                    run()
                self.assertFalse((root/'workspaces').exists())


if __name__ == '__main__':
    unittest.main()
