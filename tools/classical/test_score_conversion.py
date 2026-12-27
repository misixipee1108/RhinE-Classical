"""Offline queue and conversion regression tests. No vendor install, network or player needed."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET

import numpy as np
import pypdfium2
from score_reader import conversion as conv, movements, score_audit as qa
from score_reader.score_library import Library
from score_reader.storage import digest, read, write
from score_reader.worker import execute

NOTE = '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note>'
REST = '<note><rest measure="yes"/><duration>4</duration></note>'


def score(names=('Flute',), measures=1, rest=False):
    root = ET.Element('score-partwise',version='4.0')
    roster = ET.SubElement(root,'part-list')
    for n,name in enumerate(names):
        pid = 'P'+str(n+1)
        ET.SubElement(ET.SubElement(roster,'score-part',id=pid),'part-name').text = name
        part = ET.SubElement(root,'part',id=pid)
        for j in range(measures):
            bar = ET.SubElement(part,'measure',number=str(j+1))
            bar.append(ET.fromstring('<attributes><divisions>1</divisions><time><beats>4</beats>'
                                     '<beat-type>4</beat-type></time></attributes>'))
            bar.append(ET.fromstring(REST if rest else NOTE))
    return ET.ElementTree(root)


def system(y, x=10):
    return {'parts':[{'staves':[{'y0':y,'y1':y+10,'sp':2.5}]}],'measure_boxes':[[x,90]]}


def layout():
    return {'width':100,'height':100,'systems':[system(10)]}


class Stub:
    calls = []
    startup = .5

    def __init__(self,log):
        pass

    def __enter__(self):
        return self

    def __exit__(self,*args):
        pass

    def request(self,output,**kw):
        if 'image' in kw:
            self.calls.append(str(kw['image']))
            if 'p2-' in str(kw['image']):
                raise ValueError('模拟漏页')
            score().write(output/'page_001.musicxml')
            data = layout()
            if not kw.get('join') and 'p3-' in str(kw['image']):
                data['systems'].append(system(50))
            write(output/'page_001.layout.json',data)
        else:
            score(measures=len(kw['pages'])).write(output)
        return {'seconds':1,'peak_mb':10}


class ConversionTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.lib = Library(self.root)
        Stub.calls.clear()
        image = np.full((100,100),255,dtype=np.uint8)
        image[10:60,12]=0
        for p in (patch.object(conv.notelens,'Engine',Stub),patch.object(conv.notelens,'installed',return_value=True),
                  patch.object(conv,'render',return_value=(image,(0,1)))):
            p.start()
            self.addCleanup(p.stop)

    def add(self,name,pages=1):
        path = self.root/(name+'.pdf')
        with pypdfium2.PdfDocument.new() as pdf:
            for i in range(pages):
                pdf.new_page(100+i,200).close()
            pdf.save(path)
        h = digest(path)
        def register(s):
            s['assets'][h] = {'hash':h,'path':str(path),'pages':pages}
            s['recordings'].update({name+'-a':h,name+'-b':h})
        self.lib.mutate(register)
        return h

    def job(self,action,**values):
        return execute(self.root,dict(values,action='convert-'+action,job_id='test'),lambda *a:None,lambda:False)

    def test_manual_start_snapshot_reuse_and_stale_source(self):
        h = self.add('first')
        rows = self.job('state')['items']
        self.assertEqual((len(rows),rows[0]['recordings'],rows[0]['status']),(1,2,'pending'))
        self.job('ranges',id=h,ranges='1-1')
        self.assertFalse(Stub.calls)
        other = self.add('later',2)
        self.job('run',ids=[h,h])
        base = conv.location(self.root,h)
        self.assertEqual(conv.state(base)['status'],'ready')
        self.assertEqual(conv.state(conv.location(self.root,other))['status'],'pending')
        self.job('run',ids=[h])
        self.assertEqual(len(Stub.calls),1)
        self.assertTrue(conv.state(base)['movements'][0]['reused'])
        self.assertEqual(digest(self.root/'first.pdf'),h)
        self.assertFalse((self.root/'workspaces').exists())
        (self.root/'first.pdf').write_bytes(b'changed')
        self.job('run',ids=[h])
        self.assertEqual(conv.state(base)['status'],'failed')
        self.assertEqual(len(Stub.calls),1)
        with self.assertRaises(ValueError):
            self.job('run',ids=['..'])

    def test_missing_page_never_compressed_next_movement_and_document_continue(self):
        h,other = self.add('book',3),self.add('next')
        self.job('ranges',id=h,ranges='1-2,3-3')
        self.job('ranges',id=other,ranges='1-1')
        self.job('run',ids=[h,other])
        current = conv.state(conv.location(self.root,h))
        self.assertEqual(current['status'],'failed')
        self.assertEqual(current['failures'][0]['page'],2)
        self.assertEqual([m['number'] for m in current['movements']],[2])
        self.assertEqual(current['movements'][0]['retry_selected'],1)
        self.assertEqual(len(set(Stub.calls)),6)
        self.assertEqual(conv.state(conv.location(self.root,other))['status'],'ready')
        detail = self.job('detail',id=h)
        self.assertTrue(Path(detail['preview']).is_file())
        self.assertTrue(self.job('mark',id=h,index=0,token=detail['token'])['checked'])
        with self.assertRaises(ValueError):
            self.job('mark',id=h,index=0,token='stale')

    def test_pause_and_resume_reuses_completed_page(self):
        h = self.add('paused',3)
        self.job('ranges',id=h,ranges='1-1,3-3')
        flag = self.root/'jobs/test.pause'
        flag.parent.mkdir()
        def pause(*args):
            if '合并' in args[0]:
                flag.touch()
        execute(self.root,{'action':'convert-run','job_id':'test','ids':[h]},pause,lambda:False)
        self.assertEqual(conv.state(conv.location(self.root,h))['status'],'paused')
        execute(self.root,{'action':'convert-run','job_id':'continue','ids':[h]},lambda *a:None,lambda:False)
        state = conv.state(conv.location(self.root,h))
        self.assertEqual(state['reused_pages'],1)
        self.assertEqual(len(state['movements']),2)

    def test_boundaries_and_shared_page_geometry(self):
        ranges = movements.parse_ranges('2-5@42, 5@42-7',7)
        self.assertEqual(movements.ranges_text(ranges),'2-5@42, 5@42-7')
        for bad in ('0-2','1-8','1-2,2-4','1-2@60,2@30-5','4-3','1-1@0'):
            with self.assertRaises(ValueError):
                movements.parse_ranges(bad,7)
        self.assertEqual(movements.heading('IV Finale'),4)
        self.assertEqual(movements.heading('第二乐章'),2)
        self.assertIsNone(movements.heading('Allegro non troppo'))
        self.assertIsNone(movements.heading('3FA0001 5'))
        boxes,_,issues = qa.layout_boxes(layout(),np.full((100,100),255),5,(.42,.58))
        self.assertFalse(issues)
        self.assertEqual(boxes[0]['rect'],[.1,.478,.8,.058])
        self.assertFalse(qa.layout_boxes(layout(),np.zeros((100,90)),1,(0,1))[0])

    def test_swap_false_rest_and_unknown_staff(self):
        def page(names,n):
            return {'page':n,'bars':1,'parts':qa.parts_metadata(score(names)),'boxes':[]}
        a,b = page(['Flute','Oboe'],1),page(['Oboe','Flute'],2)
        _,slots,issues = qa.assignments([a,b])
        self.assertIn('conflict',{i['code'] for i in issues})
        c = page(['Part 1'],3)
        self.assertEqual({i['code'] for i in qa.assignments([a,c])[2]},{'rests','unknown'})
        path = self.root/'in.musicxml'
        out = self.root/'out.musicxml'
        score(['Flute','Oboe']).write(path)
        score(['Flute','Oboe'],rest=True).write(out)
        _,issues = qa.verify_merge([a],[path],slots,out)
        self.assertEqual([i['code'] for i in issues],['notes','notes'])
        score(['Flute','Oboe'],measures=2).write(out)
        with self.assertRaises(ValueError):
            qa.verify_merge([a],[path],slots,out)

    def test_movement_mismatch_waits_before_recognition(self):
        h = self.add('ambiguous',5)
        with patch.object(conv,'movement_hints',return_value={h:{'highest':4}}):
            task = self.job('run',ids=[h])['items'][0]
        self.assertEqual(task['status'],'ranges')
        self.assertEqual(Stub.calls,[])
        self.job('ranges',id=h,ranges='4-5',start=4)
        task = self.job('run',ids=[h])['items'][0]
        self.assertEqual(task['numbers'],[4])
        self.assertEqual(task['ranges'],'4-5')

    def test_header_request_is_bounded_and_does_not_invent_missing_movements(self):
        from score_reader import vision,vision_assist
        h = self.add('handwritten',32)
        base = conv.location(self.root,h)
        local = {'method':'uncertain','ranges':[[1,32,0,100]],'candidates':[1],'issues':[]}
        marks = {'marks':[{'page':21,'number':0,'kind':'menuet'},{'page':25,'number':0,'kind':'finale'}]}
        session = vision_assist.Session(vision.DEEPSEEK,vision.FLASH,'fixture',1)
        with pypdfium2.PdfDocument(self.root/'handwritten.pdf') as pdf, patch.object(
                vision,'request',return_value=(marks,{})) as request:
            def ask(data,hints):
                return movements.assist(base,pdf,data,session,hints,lambda *a:None,lambda:False)
            self.assertIs(ask(local,{'highest':4}),local)
            result = ask(local,{'highest':4,'finale':4})
            self.assertEqual((result['numbers'],result['ranges']),([4],[[25,32,0,100]]))
            self.assertEqual(request.call_count,1)
            self.assertEqual(session.reused,1)
            self.assertNotIn(str(self.root),request.call_args.args[3])
            self.assertEqual(len(request.call_args.args[4]),1)
        for bad in [[{'page':33,'number':0,'kind':'finale'}],marks['marks'][::-1],marks['marks']*2]:
            with self.assertRaises(vision.VisionError):
                movements.validate_marks({'marks':bad},list(range(1,33)))

    def test_single_page_metadata_cannot_change_the_number_of_a_manual_range(self):
        h = self.add('manual',4)
        self.job('ranges',id=h,ranges='4-4',start=4)
        with patch.object(conv.movements,'assist') as ask:
            self.job('run',ids=[h])
            ask.assert_not_called()
        self.assertEqual(conv.state(conv.location(self.root,h))['movements'][0]['number'],4)

    def test_tacet_player_does_not_mask_a_second_voice(self):
        from types import SimpleNamespace as Event
        events = [Event(kind='note',voice=1),Event(kind='mrest',voice=1),Event(kind='rest',voice=2)]
        conv.notelens.separate_rests(events)
        self.assertEqual([e.voice for e in events],[1,3,2])
        conv.notelens.separate_rests(events)
        self.assertEqual([e.voice for e in events],[1,3,2])
        events = [Event(kind='note',voice=i) for i in range(1,5)]+[Event(kind='mrest',voice=1)]
        conv.notelens.separate_rests(events)
        self.assertEqual(events[-1].voice,1)

    def test_real_note_heads_over_xml_rest(self):
        heads = [{'cls':'note_eighth','conf':.98,'xyxy':[x,12,x+2,15]} for x in (20,20,50)]
        issues = qa.missing_notes(score(rest=True),layout(),heads,7)
        self.assertEqual([(i['page'],i['bar'],i['parts']) for i in issues],[(7,1,[1])])
        self.assertFalse(qa.missing_notes(score(rest=True),layout(),heads[:2],7))


if __name__=='__main__':
    unittest.main()
