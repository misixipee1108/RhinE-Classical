"""Local acquisition checks. These tests never send API requests or play music."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image
from score_reader import acquisition_sources as sources, disc_notes, match_assist, vision, vision_dialog
from score_reader.acquisition import execute, attach
from score_reader.score_library import Library, record_ref
from score_reader.storage import digest, write
from test_score_acquisition import recording

ALBUM='MAHLER, G.: Symphony No. 4 (E. Watts, Netherlands Philharmonic, M. Albrecht)'
MOVEMENTS=['I. Bedachtig, nicht eilen','II. In gemachlicher Bewegung, ohne Hast',
           'III. Ruhevoll, poco adagio','IV. Sehr behaglich']
NOTES='Gustav Mahler: Symphony No. 4\n'+'\n'.join(f'{n:02}. {s}' for n,s in enumerate(MOVEMENTS,1))+'''
Johannes Brahms: Symphony No. 2, Op. 73
05. I. Allegro
06. II. Adagio'''
CUE='''FILE "CD1.wav" WAVE
  TRACK 01 AUDIO
    TITLE "Mahler: Symphony No. 4: I. Bedachtig"
    INDEX 01 00:00:00
  TRACK 02 AUDIO
    TITLE "II. In gemachlicher Bewegung"
    INDEX 01 07:30:00
  TRACK 03 AUDIO
    TITLE "Brahms: Symphony No. 2: I. Allegro"
    INDEX 01 14:00:00
'''


class MatchTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.lib=Library(self.root)
        self.lib.mutate(lambda s:s.update(settings={'directory':str(self.root),'region':'CN'}))

    def rec(self,filename='CD1.flac',sub=0,**meta):
        return {'recording':recording(self.root,filename,sub),'meta':meta}

    def query(self,rows,assist=False):
        return execute(self.root,{'action':'acquire-search','quick':True,'records':rows,'assist':assist},
                       lambda *a:None,lambda:False)['tasks']

    def test_four_movements_resolve_from_album_and_supersede_old_prompts(self):
        rows=[self.rec(str(i)+'.flac',title='Symphony No. 4 in G Major: '+t) for i,t in enumerate(MOVEMENTS)]
        self.assertEqual(len(self.query(rows)),4)
        for row in rows:row['meta'].update(album=ALBUM,artist='Marc Albrecht')
        with patch.object(vision,'request',side_effect=AssertionError('offline')) as api:
            result=self.query(rows)
            api.assert_not_called()
        self.assertEqual(len(result),1)
        task=result[0]
        self.assertEqual(len(task['records']),4)
        self.assertEqual(task['work']['query'],'mahler Symphony No. 4')
        self.assertEqual(task['work']['composer'],'Gustav Mahler')
        self.assertEqual(task['work']['evidence'],['专辑'])
        self.assertNotIn('composer',task['records'][0]['meta'])
        self.assertNotEqual(task['status'],'confirm')
        self.assertEqual(len(self.lib.tasks()),1)

    def test_fields_are_clues_not_a_required_album_template(self):
        for tags in [
            dict(artist='Gustav Mahler',title='Symphony No. 4'),
            dict(albumartist='Mahler, Gustav',work='Symphonie Nr. IV'),
            dict(composersort='MAHLER, G.',subtitle='Sinfonie Nr.4'),
            dict(title='I. Mäßig',hints=['馬勒 第四號交響曲']),
            dict(title='Symphony No. 4',local_names=['G. Mahler']),
            dict(title='马勒：第四交响曲 第一乐章'),
            dict(title='MAHLER - Symphony No. 4',album='Brahms, Mozart & Mahler'),
            dict(composer=ALBUM,title='II. Andante'),
            dict(title='III. Ruhevoll',work='Classical',album=ALBUM)]:
            w=sources.work(tags)
            self.assertEqual((w['canonical_composer'],w['symphony'],w['certain']),('mahler',4,True),tags)
        self.assertEqual(sources.work({'title':'I. Adagio','album':'Tchaikovsky: Symphony No. 6 “Pathétique”'})['symphony'],6)

    def test_conflicting_and_missing_evidence(self):
        for tags in [
            dict(title='Symphony No. 4',artist='Mahler Chamber Orchestra'),
            dict(title='Symphony No. 4',artist='Marc Albrecht'),
            dict(title='I. Adagio',album='Mahler: Symphonies 1 & 4'),
            dict(title='Symphony No. 5',album=ALBUM),
            dict(title='Symphony No. 2',album='Brahms: Symphony No. 2 (Piano arrangement)'),
            dict(title='Symphony No. 4',album='Brahms & Mahler'),
            dict(composer='Mahler',title='Brahms: Symphony No. 2')]:
            w=sources.work(tags)
            self.assertFalse(w['certain'],tags)
            self.assertIsNone(w['public_id'])
            self.assertTrue(w['problem'])

    def test_cue_tracks_scope_work_and_aliases_to_their_own_section(self):
        (self.root/'CD1.cue').write_text(CUE,encoding='utf-8-sig')
        item=self.rec()
        tasks=self.query([item])
        self.assertEqual([r['work']['canonical_composer'] for r in tasks],['mahler','brahms'])
        self.assertEqual([len(r['records'][0]['disc_tracks']) for r in tasks],[2,1])
        a,b=[t['records'][0] for t in tasks]
        self.assertNotEqual(record_ref(a),record_ref(b))
        self.assertEqual(a['recording'],b['recording'])
        self.assertEqual([r['id'] for r in self.query([a,b])],[r['id'] for r in tasks])
        self.lib.mutate(lambda s:s['aliases'].update({record_ref(a):{'composer':'Mahler','work':'Symphony No. 3'}}))
        self.assertEqual([r['work']['symphony'] for r in self.query([item])],[3,2])
        self.assertEqual(self.query([self.rec(sub=3)])[0]['work']['canonical_composer'],'brahms')

    def test_whole_cd_does_not_replace_playback_binding(self):
        a,b=self.query([self.rec(cuesheet=CUE)])
        audio=a['records'][0]['recording']
        original=[{'identity':audio['identity'],'workspace':'prior'}]
        write(self.root/'bindings.json',original)
        for i,task in enumerate([a,b]):
            file=self.root/f'{i}.pdf'
            file.write_bytes(b'placeholder'+bytes([i]))
            self.lib.register(task,{'path':str(file),'hash':digest(file),'managed':False})
            with patch('score_reader.document.prepare',return_value={'fingerprint':digest(file)}), \
                 patch('score_reader.worker.execute',return_value={'workspace':str(file)}) as worker:
                result=attach(self.lib,task,lambda *a:None,lambda:False)
                self.assertTrue(result['opened'][0]['preview'])
                worker.assert_called_once()
                self.assertEqual(worker.call_args.args[1]['action'],'open')
            self.assertEqual(self.lib.local(task)['hash'],digest(file))
        self.assertEqual(len(self.lib.load()['recordings']),2)
        self.assertEqual(json.loads((self.root/'bindings.json').read_text()),original)

    def test_split_cd_and_booklet_only_match_the_requested_track(self):
        (self.root/'曲目说明.txt').write_bytes(NOTES.encode('gb18030'))
        one=self.rec('01.flac',tracknumber='01/06')
        five=self.rec('05.flac',tracknumber='05/06')
        for item,name in [(one,'mahler'),(five,'brahms')]:
            tasks=self.query([item])
            self.assertEqual(len(tasks),1)
            self.assertEqual(tasks[0]['work']['canonical_composer'],name)
            self.assertNotIn('section',tasks[0]['records'][0])

    def test_api_opt_in_budget_cache_and_no_unrelated_files(self):
        row=self.rec(title='CD 1',artist=r'C:\users\private',album='Collection')
        Image.new('RGB',(120,80),'white').save(self.root/'back.png')
        Image.new('RGB',(120,80),'red').save(self.root/'unrelated.jpg')
        response={'tracks':[{'track':n,'title':f'Movement {n}','composer':c,'work':w,'certain':True}
                            for n,c,w in [(1,'Gustav Mahler','Symphony No. 4'),(2,'Johannes Brahms','Symphony No. 2')]]}
        api=match_assist.Session(vision.DEEPSEEK,vision.FLASH,'credential-fixture',1)
        api.allow_images=True
        with patch.object(vision,'request',return_value=(response,{'total_tokens':45})) as request, \
             patch.object(disc_notes,'local_ocr',return_value=''), \
             patch.object(match_assist,'open_session',return_value=api) as start:
            self.query([row])
            start.assert_not_called()
            request.assert_not_called()
            for _ in range(2):
                tasks=self.query([row],True)
                self.assertEqual(len(tasks),2)
                self.assertEqual(tasks[0]['work']['evidence'],['API 曲目单'])
            request.assert_called_once()
            self.assertEqual(api.reused,1)
            self.assertEqual(len(request.call_args.args[4]),1)
            self.assertNotIn('private',request.call_args.args[3])
            self.assertNotIn(str(self.root),request.call_args.args[3])
            self.assertNotIn('credential-fixture',json.dumps(tasks))
            self.assertFalse(match_assist.ask(api,self.root,{'title':'something else'}))

    def test_text_only_and_api_failure_fallback(self):
        with patch.object(vision_dialog,'MATCHING',self.root/'missing.json'):
            self.assertIsNone(match_assist.open_session())
        session=match_assist.Session(vision.DEEPSEEK,vision.FLASH,'fixture',2)
        with patch.object(vision,'request',side_effect=vision.VisionError('offline')) as request:
            self.assertFalse(match_assist.ask(session,self.root,{'title':'Unknown'},images=[b'pixels']))
            self.assertEqual(request.call_args.args[4],[])
            self.assertFalse(match_assist.ask(session,self.root,{'title':'Next'}))
            request.assert_called_once()
        with self.assertRaises(vision.VisionError):
            match_assist.validate({'tracks':[{'track':1,'composer':'unknown','work':'https://example.org','certain':True}]},False)

    def test_cue_api_keeps_paths_local_and_does_not_replace_tracks_with_a_partial_result(self):
        session=match_assist.Session(vision.DEEPSEEK,vision.FLASH,'fixture',1)
        cue=CUE.replace('CD1.wav',r'C:\Users\Private\CD1.wav').replace('Mahler: Symphony No. 4: I. Bedachtig','I. Adagio')
        suggestion={'tracks':[{'track':1,'composer':'Mahler','work':'Symphony No. 4','certain':True}]}
        with patch.object(vision,'request',return_value=(suggestion,{})) as api:
            tracks,origin=disc_notes.Reader(self.root,session).cue(cue,Path('CD1.flac'),{},0,True)
        self.assertEqual((len(tracks),origin),(3,'CUE'))
        self.assertNotIn('Private',api.call_args.args[3])
        self.assertNotIn('CD1.wav',api.call_args.args[3])
        self.assertEqual(api.call_args.args[4],[])


if __name__=='__main__':unittest.main()
