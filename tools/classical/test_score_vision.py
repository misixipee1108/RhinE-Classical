"""Offline safety and functional checks for explicitly requested visual assistance."""
from pathlib import Path
from unittest.mock import patch
import json
import os
import tempfile
import unittest
import xml.etree.ElementTree as ET
import numpy as np

from score_reader import vision as v,vision_assist as va,vision_keys,conversion,vision_dialog as panel
from test_score_conversion import layout,score


class VisionTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def test_endpoints_and_provider_binding(self):
        self.assertEqual(v.endpoint('https://api.deepseek.com/'),v.DEEPSEEK)
        self.assertEqual(v.endpoint('http://127.0.0.1:8080/v1'),'http://127.0.0.1:8080/v1/chat/completions')
        for url in ('http://elsewhere.example','https://token@example.com','https://e.example?token=123',
                    'http://localhost.example','https://a.com#fragment','https://a.com/sk-test','file:///tmp/a'):
            with self.assertRaises(v.VisionError):
                v.endpoint(url)
        self.assertNotEqual(vision_keys.credential_path(v.DEEPSEEK),vision_keys.credential_path('https://a.example'))

    def test_standalone_setup_does_not_start_conversion(self):
        from score_reader.acquisition import execute
        flags=dict(saved=True,open_tasks=True,enabled=False)
        with patch.object(panel,'configure',return_value=flags) as show,patch.object(v,'request') as api:
            result=execute(self.root,dict(action='acquire-setup',api=True,light=True),lambda *_:None,lambda:False)
            show.assert_called_once_with(light=True,matching=False)
            self.assertEqual(result,flags)
            api.assert_not_called()

    def test_validate_profiles_before_saving(self):
        with patch.object(panel,'SCORE',self.root/'score.json'),patch.object(panel,'MATCHING',self.root/'match.json'), \
             patch.object(vision_keys,'RUNTIME',self.root):
            data=panel.profiles()
            self.assertFalse(data['matching']['enabled'])
            self.assertFalse(data['score']['chapters'])
            self.assertIsNone(panel.chapter_session())
            with self.assertRaises(v.VisionError):panel.save_profiles({'score':data['score']})
            data['score'].update(url='http://localhost:1234/v1',model='local-vision')
            data['matching'].update(limit=0)
            with self.assertRaises(v.VisionError):panel.save_profiles(data)
            self.assertFalse(panel.SCORE.exists())
            panel.save_profiles({'score':data['score']})
            self.assertEqual(panel.profiles()['score']['url'],'http://localhost:1234/v1/chat/completions')
            self.assertEqual(panel.start_batch(panel.profiles()['score'],False).model,'local-vision')
            self.assertIsNone(panel.chapter_session())
            panel.save_profiles({'score':dict(data['score'],chapters=True)})
            self.assertEqual(panel.chapter_session().model,'local-vision')
            panel.start_batch(dict(data['score'],model='another-model'),False)
            self.assertIsNone(panel.chapter_session())

    @unittest.skipUnless(os.name=='nt','Windows native settings form')
    def test_hidden_form_saves_and_reopens_both_tabs(self):
        import tkinter as tk
        from score_reader import match_assist
        with patch.object(panel,'SCORE',self.root/'score.json'),patch.object(panel,'MATCHING',self.root/'match.json'), \
             patch.object(vision_keys,'RUNTIME',self.root),patch.object(v,'request') as request, \
             patch('tkinter.messagebox.showerror') as error:
            def form(**options):
                win=tk.Tk()
                win.withdraw()
                dialog=panel.ApiPanel(win,**options)
                win.update_idletasks()
                return dialog
            ui=form()
            self.assertEqual(ui.tabs.index('current'),0)
            fields=ui.forms['score']
            fields['url'].set('https://vision.example/v1')
            fields['key'].set('regression-fixture')
            fields['model'].set('score-model')
            fields['limit'].set('7')
            ui.tabs.select(1)
            ui.copy.invoke()
            ui.forms['matching']['model'].set('metadata-model')
            ui.forms['matching']['enabled'].set(True)
            ui.tasks.invoke()
            error.assert_not_called()
            self.assertEqual(ui.result,dict(saved=True,open_tasks=True,enabled=True))
            self.assertNotIn('regression-fixture',panel.SCORE.read_text()+panel.MATCHING.read_text())
            self.assertEqual(match_assist.open_session().model,'metadata-model')
            saved=form(light=True)
            self.assertEqual(saved.values('score')['key'],'')
            self.assertEqual(saved.values('score')['model'],'score-model')
            self.assertFalse(saved.values('matching')['images'])
            saved.forms['score']['key'].set('fixture')
            saved.forms['score']['url'].set('https://different.example/')
            self.assertEqual(saved.values('score')['key'],'')
            saved.win.destroy()
            manual=form(number=3)
            manual.save.invoke()
            error.assert_not_called()
            self.assertEqual(manual.result.model,'score-model')
            self.assertEqual(manual.result.limit,7)
            self.assertEqual(manual.result._secret,'regression-fixture')
            request.assert_not_called()

    @unittest.skipUnless(os.name=='nt','Windows account protection')
    def test_credential_encryption_and_different_endpoint(self):
        with patch.object(vision_keys,'RUNTIME',self.root):
            fake = 'only-a-regression-fixture'
            vision_keys.save(v.DEEPSEEK,fake)
            data = vision_keys.credential_path(v.DEEPSEEK).read_bytes()
            self.assertNotIn(fake.encode(),data)
            self.assertEqual(vision_keys.load(v.DEEPSEEK),fake)
            with self.assertRaises(v.VisionError):
                vision_keys.protect(data,'https://example.com',True)

    def test_bounded_deduplicated_requests_and_no_secrets_on_disk(self):
        fake = 'fixture-credential-only'
        session = va.Session(v.DEEPSEEK,v.FLASH,fake,1)
        with patch.object(v,'request',return_value=({'counts':[3],'uncertain':[],'extra':fake},{'total_tokens':45})) as api:
            for _ in range(2):
                answer = session.check(self.root,b'pixels','same',1,v.counts_result)
                self.assertEqual(answer,{'counts':[3],'uncertain':[]})
            self.assertIsNone(session.check(self.root,b'new','different',1,v.counts_result))
            api.assert_called_once()
        self.assertEqual(session.stats()['requests'],1)
        self.assertEqual(session.stats()['reused'],1)
        self.assertEqual(session.stats()['tokens'],45)
        for f in self.root.rglob('*'):
            if f.is_file():
                self.assertNotIn(fake.encode(),f.read_bytes())

    def test_redirect_and_incomplete_responses_have_no_retries(self):
        with patch('http.client.HTTPSConnection') as connect:
            conn = connect.return_value
            response = conn.getresponse.return_value
            response.status = 307
            with self.assertRaisesRegex(v.VisionError,'HTTP 307'):
                v.request(v.DEEPSEEK,v.FLASH,'test-token','count',[b'abc'])
            conn.request.assert_called_once()
            response.status = 200
            response.read.return_value = b'{"choices":[{"finish_reason":"length"}]}'
            with self.assertRaisesRegex(v.VisionError,'上限'):
                v.request(v.DEEPSEEK,v.FLASH,'test-token','count',[b'abc'])
            response.read.return_value = json.dumps({'choices':[{'finish_reason':'stop','message':{
                'content':'{"counts":[1],"uncertain":[]}'}}]}).encode()
            answer,_ = v.request(v.DEEPSEEK,v.FLASH,'test-token','count',[b'abc'])
            self.assertEqual(answer['counts'],[1])
            body = json.loads(conn.request.call_args.args[2])
            self.assertEqual(body['thinking']['type'],'disabled')
            self.assertNotIn('test-token',str(body))
            self.assertTrue(body['messages'][0]['content'][1]['image_url']['url'].startswith('data:image/png;'))

    def test_bad_model_output_stops_paid_calls(self):
        for answer in ({'counts':[True],'uncertain':[]},{'counts':[0,2],'uncertain':[]},{'counts':[0],'uncertain':[2]}):
            with self.assertRaises(v.VisionError):
                v.counts_result(answer,1)
        session = va.Session(v.DEEPSEEK,v.FLASH,'test',2)
        with patch.object(v,'request',return_value=({'labels':['<script>']},{})) as api:
            self.assertIsNone(session.check(self.root,b'one','labels',1,va.labels_result))
            self.assertIsNone(session.check(self.root,b'two','labels',1,va.labels_result))
            self.assertTrue(session.error)
            api.assert_called_once()

    def test_anonymous_part_suggestion_cannot_override_local_instrument(self):
        session = va.Session(v.DEEPSEEK,v.FLASH,'test',3)
        pixels = np.zeros((1000,100),np.uint8)
        data = dict(layout(),height=1000)
        for name,clef,proposed,expected,issue in [('Part 1','G2','flute','Flute','visual_label'),
                ('Oboe','G2','flute','Oboe','visual_conflict'),('Part 1','F4','flute','Part 1','visual_conflict')]:
            page = dict(page=1,parts=[dict(name=name,clef=clef)],issues=[])
            with patch.object(session,'check',return_value={'labels':[proposed]}):
                session._labels(page,pixels,data,0,self.root)
            self.assertEqual(page['parts'][0]['name'],expected)
            self.assertEqual(page['issues'][0]['code'],issue)
            path = self.root/'test.musicxml'
            score([name]).write(path)
            va.apply_labels(path,page)
            self.assertEqual(ET.parse(path).findtext('part-list/score-part/part-name'),expected)

    def test_crop_is_one_row_and_disagreement_points_to_bar(self):
        from PIL import Image
        import io
        pixels = np.zeros((1000,100),np.uint8)
        data = dict(layout(),height=1000)
        crop = Image.open(io.BytesIO(v.staff_crop(pixels,data,0,0)))
        self.assertLess(crop.height,50)
        page = dict(page=2,bars=1,parts=[dict(name='Flute')],attempts=[],issues=[])
        session = va.Session(v.DEEPSEEK,v.FLASH,'test',1)
        path = self.root/'test.musicxml'
        score().write(path)
        before = path.read_bytes()
        with patch.object(session,'check',return_value={'counts':[2],'uncertain':[]}):
            session._notes(page,pixels,data,[0],self.root,{(1,1)},path,lambda:False)
        self.assertEqual(page['issues'][0]['bar'],1)
        self.assertEqual(page['issues'][0]['parts'],[1])
        self.assertEqual(path.read_bytes(),before)

    def test_local_default_and_cancelled_approval_do_not_send_anything(self):
        from score_reader.score_library import Library
        h = 'b'*64
        Library(self.root).mutate(lambda data:data['assets'].update({h:dict(path='no.pdf',hash=h)}))
        def run(**options):
            return conversion.execute(self.root,dict(action='convert-run',ids=[h],job_id='j',**options),
                                      lambda *a:None,lambda:False)
        with patch.object(conversion.notelens,'installed',return_value=True),patch.object(v,'request') as api, \
             patch('score_reader.vision_dialog.authorize',return_value=None) as authorize:
            self.assertIsNone(run()['vision'])
            authorize.assert_not_called()
            self.assertTrue(run(assist=True)['cancelled'])
            authorize.assert_called_once()
            api.assert_not_called()

    def test_outlier_response_is_one_warning_not_eight_corrections(self):
        data = dict(layout(),height=1000)
        data['systems'][0]['measure_boxes'] = [[10*i,10*i+10] for i in range(9)]
        path = self.root/'test.musicxml'
        score(measures=9).write(path)
        page = dict(page=1,bars=9,parts=[dict(name='Flute')],issues=[],
                    attempts=[{'xml':path.name,'bars':9,'parts':1}])
        session = va.Session(v.DEEPSEEK,v.FLASH,'test',1)
        with patch.object(session,'check',return_value={'counts':[1]+[6]*8,'uncertain':[]}):
            session._notes(page,np.zeros((1000,100),np.uint8),data,[0],self.root,{(1,1)},path,lambda:False)
        self.assertEqual([i['code'] for i in page['issues']],['visual_unstable'])

    def test_visual_assignment_requires_more_instrument_matches(self):
        from score_reader.score_audit import assignments
        def part(name):
            return {'name':name,'clef':'G2','notes':1}
        template = {'page':1,'parts':[part('Flute'),part('Oboe'),part('Clarinet')]}
        page = {'page':2,'parts':[dict(part('Clarinet'),local_name='Part 1')]}
        self.assertEqual(assignments([template,page])[1][2],[2])
        self.assertEqual(page['local_slots'],[2])
        with patch('score_reader.score_audit.match',side_effect=[[0,1,2],[0],[2]]):
            page['parts'][0]['name']='Violin'
            self.assertEqual(assignments([template,page])[1][2],[2])


if __name__=='__main__':
    unittest.main()
