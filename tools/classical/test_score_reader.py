"""Score pipeline regression tests, isolated from user PDFs and player profile."""
import copy
import json
import tempfile
import unittest
import zipfile
import os
import subprocess
import sys
from pathlib import Path
from score_reader.storage import read, write, digest, within
from score_reader.model import validate
from score_reader.omr import geometry
from score_reader.sync import symbolic, reference_anchors
from score_reader.worker import execute, verify_recording
from inspect_score_omr import structure
from score_reader.omr import xml


def workspace():
    return {'schema_version':1,'revision':0,'document_id':'a'*64,'recording':{'identity':'recording-a','duration':20},
            'pages':[{'number':1,'width':600,'height':800}],
            'measures':[{'id':'m1','page':1,'rect':[.1,.1,.4,.3]}],
            'occurrences':[{'id':'o1','measure_id':'m1','status':'candidate','start':0,'end':10}],
            'annotations':[],'issues':[]}


class ScoreReaderTests(unittest.TestCase):
    def test_diagnostic_preserves_duplicate_labels_and_empty_run_tables(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'diagnostic.omr'
            with zipfile.ZipFile(path, 'w') as archive:
                archive.writestr('sheet#1/sheet#1.xml', '''<sheet>
                  <picture width="3000" height="3900"/>
                  <scale><interline main="15"/></scale>
                  <system id="1"><part><staff/></part>
                    <stack id="11" special="MULTI_REST" left="10" right="20"/>
                    <stack id="11" left="20" right="30"/>
                  </system><run-table width="0" height="21"/>
                  <run-table width="1" height="1"><runs>1</runs></run-table>
                </sheet>''')
            before = digest(path)
            with zipfile.ZipFile(path) as archive:
                result = structure(archive, xml(b'<book><sheet number="1"/><sheet number="2"/><score><logical-part/></score></book>'))
            self.assertEqual(digest(path), before)
            self.assertEqual(result['logical_part_counts'], [1])
            self.assertEqual(len(result['pages']), 1)
            page = result['pages'][0]
            self.assertEqual(page['interline']['main'], '15')
            self.assertEqual(page['systems'][0]['duplicate_stack_labels'], ['11'])
            self.assertEqual(page['systems'][0]['regions'], 2)
            self.assertEqual(page['systems'][0]['stacks'][0]['special'], 'MULTI_REST')
            self.assertEqual(page['empty_run_tables'], [{'width':'0','height':'21'}])

    def test_lock_released_after_worker_exit(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'score.json';write(p,workspace())
            lock=str(p)+'.lock'
            if os.name=='nt':
                code="import msvcrt,sys,time;f=open(sys.argv[1],'r+b');msvcrt.locking(f.fileno(),msvcrt.LK_NBLCK,1);print('locked',flush=True);time.sleep(20)"
            else:
                code="import fcntl,sys,time;f=open(sys.argv[1],'r+b');fcntl.flock(f,fcntl.LOCK_EX);print('locked',flush=True);time.sleep(20)"
            # Terminate the actual lock owner. The Windows venv launcher spawns a second process.
            interpreter=sys._base_executable if os.name=='nt' else sys.executable
            child=subprocess.Popen([interpreter,'-c',code,lock],stdout=subprocess.PIPE,text=True)
            try:
                self.assertEqual(child.stdout.readline().strip(),'locked')
                with self.assertRaises(ValueError):write(p,workspace())
            finally:
                child.terminate();child.wait(timeout=5);child.stdout.close()
            write(p,workspace())

    def test_worker_roundtrip_and_identity_guard(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);p=root/'workspaces'/'one.json';d=workspace();key=write(p,d)
            n=copy.deepcopy(d);n['revision']=1
            request={'action':'save','workspace':str(p),'expected':key,'previous':d,'data':n}
            execute(root,request,lambda *a:None,lambda:False)
            with self.assertRaises(ValueError):execute(root,request,lambda *a:None,lambda:False)
            result=execute(root,{'action':'load','workspace':str(p)},lambda *a:None,lambda:False)
            self.assertEqual(result['data']['revision'],1)
            audio=root/'audio.flac';audio.write_bytes(b'test fixture')
            r={'path':str(audio),'size':12,'duration':20,'subsong':0,'identity':json.dumps([str(audio),0,12,20])}
            verify_recording(r);r['size']=13
            with self.assertRaises(ValueError):verify_recording(r)

    def test_atomic_backup_and_stale_writer(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'score.json';key=write(p,workspace())
            data=workspace();data['revision']=1;write(p,data,key)
            self.assertEqual(read(str(p)+'.bak')['revision'],0)
            with self.assertRaises(ValueError):write(p,workspace(),key)
            p.write_text('{broken')
            with self.assertRaises(json.JSONDecodeError):write(p,workspace())
            self.assertEqual(p.read_text(),'{broken')

    def test_path_boundary(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):within(tmp,'../elsewhere.json')

    def test_geometry_failure_is_not_success(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'sample.omr'
            with zipfile.ZipFile(p,'w') as z:
                z.writestr('book.xml','<book><sheet number="1"><steps>GRID MEASURES</steps></sheet></book>')
                z.writestr('sheet#1/sheet#1.xml','<sheet><picture width="1000" height="2000"/><page><system id="1"><part><staff><lines><line><point x="100" y="200"/><point x="900" y="600"/></line></lines></staff></part><stack id="1" left="100" right="300"/></system></page></sheet>')
            result,issues=geometry(p,[3])
            self.assertEqual(result[0]['rect'],[.1,.1,.2,.2]);self.assertEqual(result[0]['page'],3)
            self.assertFalse(result[0]['recognized']);self.assertEqual(len(issues),1)

    def test_invalid_coordinates_time_identity(self):
        d=workspace();validate(d)
        for mutation in [lambda n:n['measures'][0].update(rect=[.9,0,.2,.2]),lambda n:n['occurrences'][0].update(end=21),lambda n:n['occurrences'][0].update(start=float('nan'))]:
            n=copy.deepcopy(d);mutation(n)
            with self.assertRaises(ValueError):validate(n)
        n=copy.deepcopy(d);n['occurrences'][0].update(status='blocked',start=None,end=None);validate(n)

    def test_musicxml_repeat_preserves_printed_identity(self):
        from music21 import stream,note,meter,bar
        s=stream.Score();p=stream.Part();s.insert(0,p)
        for i in range(2):
            m=stream.Measure(number=i+1);m.append(meter.TimeSignature('4/4'));m.append(note.Note('C4',quarterLength=4));p.append(m)
        p.measure(1).leftBarline=bar.Repeat(direction='start');p.measure(2).rightBarline=bar.Repeat(direction='end')
        with tempfile.TemporaryDirectory() as tmp:
            path=s.write('musicxml',fp=str(Path(tmp)/'repeat.musicxml'))
            _,performed,count=symbolic(path,'expand')
            self.assertEqual(count,2);self.assertEqual([o['printed_index'] for o in performed],[0,1,0,1])
            self.assertEqual([o['pass'] for o in performed],[1,1,2,2])
            data, sequence, _ = symbolic(path,'written')
            audio=Path(tmp)/'audio.flac';audio.write_bytes(b'recording fixture')
            recording={'size':audio.stat().st_size,'duration':20,'subsong':0}
            timeline={'recording':{'file_size':recording['size'],'duration_sec':20,'subsong':0,'sha256':digest(audio)},
                      'score_source':{'sha256':digest(path)},'alignment':{'reviewed':True,'anchors':[[0,0],[sequence[-1]['score_end'],20]]}}
            timeline_path=Path(tmp)/'timeline.json';write(timeline_path,timeline)
            reference={'timeline':str(timeline_path),'musicxml':str(path)}
            self.assertEqual(reference_anchors(reference,data,sequence,recording,audio),timeline['alignment']['anchors'])
            wrong=copy.deepcopy(data);wrong['notes'][0]['pitches_midi']=[99]
            self.assertIsNone(reference_anchors(reference,wrong,sequence,recording,audio))
            audio.write_bytes(b'changed recording')
            self.assertIsNone(reference_anchors(reference,data,sequence,recording,audio))


if __name__=='__main__':unittest.main()
