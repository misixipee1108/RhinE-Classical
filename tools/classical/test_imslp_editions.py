"""Synthetic IMSLP work pages and PDFs only. Exercises the local acquisition queue end to end."""
from contextlib import ExitStack
from io import StringIO
import json
from pathlib import Path
from queue import Queue
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from score_reader import acquisition_sources as sources, edition_rank, imslp_browser, imslp_catalog, imslp_editions
from score_reader.acquisition import execute
from score_reader.score_library import Library
from score_reader.storage import read
from test_score_acquisition import recording


TITLES={5:'Symphony No.5, Op.67',6:'Symphony No.6, Op.68',7:'Symphony No.7, Op.92'}


def block(number, publisher='Dover 300 dpi', label='Complete Score', license='Public Domain'):
    return f'''<div class="we"><div id="IMSLP{number}"><div class="we_file_download">
    <a href="/wiki/Special:ImagefromIndex/{number}">{label}</a>
    <a title="File:Symphony-{number}.pdf">#{number}</a> - 1.12 MB, 12 pp.</div></div>
    <table><tr><th>Publisher Info.</th><td>{publisher}</td></tr>
    <tr><th>Copyright</th><td>{license}</td></tr></table></div>'''


def page(title,entries):
    return f'''<h1 id="firstHeading">{title} (Beethoven, Ludwig van)</h1>
    <div id="tabScore1"><span class="mw-headline" id="Full_Scores">Full Scores</span>
    {entries}</div><div id="tabScore2"><span class="mw-headline" id="Parts">Parts</span>
    {block(901)}</div>'''


def meta(number):
    return dict(composer='Beethoven',work=TITLES[number])


class EditionTests(unittest.TestCase):
    def test_one_prompt_even_if_visitor_is_redirected(self):
        with tempfile.TemporaryDirectory() as tmp:
            session=imslp_browser.Session(tmp,tmp)
            session.directory.mkdir()
            session.scratch=SimpleNamespace(name=tmp)
            messages=StringIO()
            session.proc=SimpleNamespace(poll=lambda:None,stdin=messages)
            session.events=Queue()
            for state in ('interactive','blocked','waiting','waiting'):
                session.events.put(dict(state=state,token='a'*32))
            with patch('score_reader.imslp_browser.uuid.uuid4',return_value=SimpleNamespace(hex='a'*32)):
                for n in ('5','6'):
                    entry=dict(id='imslp:file:'+n,file_id=n,filename='fixture.pdf',title='test',bytes=512)
                    with self.assertRaises(imslp_browser.VerificationRequired):
                        session.receive(entry,lambda *_:None,lambda:False)
            self.assertTrue(session.prompted)
            self.assertEqual([(j['fileId'],j['interactive']) for j in map(json.loads,messages.getvalue().splitlines())],
                             [('5',True),('5',False),('6',False)])

    def test_scope_and_download_identity(self):
        w=sources.work(meta(5))
        body=page(w['title'],block(100)+block(101,'Piano reduction')+block(102,label='I. Allegro')
                  +block(103,license='Public Domain (EU only)')+block(104).replace('Index/104','Index/105'))
        picks=imslp_editions.candidates(w,w['title'],body)
        self.assertEqual([c['id'] for c in picks],['imslp:file:100'])
        self.assertNotIn('pdf_url',picks[0])
        self.assertFalse(imslp_editions.candidates(w,w['title'],body.replace('Beethoven','Mozart')))
        self.assertFalse(imslp_editions.candidates(dict(w,variant='arrangement'),w['title'],body))
        self.assertFalse(imslp_editions.supported(sources.work(dict(composer='Schubert',work='Symphony No.8'))))
        self.assertNotEqual(w['key'],sources.work(dict(composer='Beethoven',work='Symphony No.6, Op.67'))['key'])
        for title in (TITLES[6],'Symphony No.5, Op.68','Symphony No.8, Op.67'):
            with self.assertRaises(ValueError):imslp_editions.work_url(w,title)
        with patch.object(imslp_catalog,'fetch',return_value=body.replace('12 pp.','13 pp.')):
            with self.assertRaisesRegex(ValueError,'已改变'):imslp_editions.revalidate(w,picks[0])

    def test_preference_then_quality_then_stable_id(self):
        w=sources.work(meta(5))
        rows=imslp_editions.candidates(w,w['title'],page(w['title'],block(3,'Kalmus 300 dpi')+
                    block(2,'Dover 600 dpi')+block(1,'Schott 600 dpi')))
        self.assertEqual(edition_rank.rank(w,rows)[0]['file_id'],'1')
        self.assertEqual(edition_rank.rank(w,rows)[0]['file_id'],'1')
        other=sources.work(dict(meta(5),edition='Kalmus'))
        self.assertNotEqual(other['key'],w['key'])
        self.assertEqual(edition_rank.rank(other,rows)[0]['file_id'],'3')
        self.assertIn('Kalmus',rows[0]['reason'])
        self.assertIn('修订版',edition_rank.hints('revised version 1889'))
        rows.append(dict(rows[0],id='archive:item',edition='Kalmus 300 dpi'))
        self.assertEqual(edition_rank.rank(other,rows)[0]['id'],'imslp:file:3')


class BatchTests(unittest.TestCase):
    def setUp(self):
        stack=ExitStack()
        self.addCleanup(stack.close)
        self.root=Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.lib=Library(self.root)
        self.folder=self.root/'scores'
        self.folder.mkdir()
        self.lib.mutate(lambda s:s.update(settings={'directory':str(self.folder),'region':'CN'}))
        self.rows=[]
        pages={}
        directory=[]
        for n,title in TITLES.items():
            for movement in range(4):
                self.rows.append(dict(recording=recording(self.root,f'{n}-{movement}.flac'),
                                      meta=dict(meta(n),movement=str(movement+1))))
            w=sources.work(meta(n))
            url=imslp_editions.work_url(w,title)
            directory.append(dict(title=title,url=url))
            pages[url]=page(title,block(n*10)+block(n*10+1,'Kalmus 600 dpi')+block(n*10+2,'Piano'))
        stack.enter_context(patch.object(imslp_catalog,'category_rows',return_value=(directory,True)))
        stack.enter_context(patch.object(imslp_catalog,'fetch',side_effect=pages.__getitem__))
        stack.enter_context(patch('score_reader.public_catalog.discover',return_value=[]))
        stack.enter_context(patch.object(sources,'search',return_value=[]))
        stack.enter_context(patch.object(imslp_browser,'installed',return_value=True))
        self.received=[]
        self.gate=set()
        self.pages=12
        def receive(browser,candidate,progress,cancel):
            import pypdfium2 as pdfium
            number=candidate['file_id']
            self.received.append((number,browser))
            if number in self.gate:
                raise imslp_browser.VerificationRequired()
            progress('下载中',100)
            path=self.root/(number+'.pdf')
            with pdfium.PdfDocument.new() as pdf:
                for _ in range(self.pages):pdf.new_page(100+int(number),200).close()
                pdf.save(path)
            return path
        stack.enter_context(patch.object(imslp_browser.Session,'receive',new=receive))

    def job(self,action,**kwargs):
        return execute(self.root,dict(action='acquire-'+action,**kwargs),lambda *_:None,lambda:False)

    def test_legacy_region_and_builtin_pdf_do_not_override_imslp(self):
        self.lib.mutate(lambda s:s['settings'].update(region='OTHER'))
        row=dict(self.rows[0],meta={'composer':'Beethoven','work':'Symphony No.9, Op.125'})
        work=sources.work(row['meta'])
        self.assertEqual(work['public_id'],'public:beethoven-op125')
        title='Symphony No.9, Op.125'
        directory=[dict(title=title,url=imslp_editions.work_url(work,title))]
        with patch.object(imslp_catalog,'category_rows',return_value=(directory,True)), \
             patch.object(imslp_catalog,'fetch',return_value=page(title,block(96))), \
             patch('score_reader.public_catalog.discover',side_effect=AssertionError('secondary source')):
            task=self.job('search',records=[row])['tasks'][0]
            self.assertEqual(task['selected'],'imslp:file:96')
            self.assertEqual(self.job('run',ids=[task['id']])['tasks'][0]['status'],'ready')
            self.assertNotIn('region',self.job('state')['settings'])

    def test_catalogue_challenge_keeps_one_webview_through_batch(self):
        sessions=[]
        def metadata(browser,url):
            sessions.append(browser)
            if not browser.catalog_active:
                self.assertTrue(browser.prompt)
                browser.prompt=False
                browser.prompted=True
                browser.catalog_active=True
            n=next(n for n,title in TITLES.items() if url==imslp_editions.work_url(sources.work(meta(n)),title))
            return page(TITLES[n],block(n*10))
        with patch.object(imslp_catalog,'fetch',return_value='<title>Just a moment...</title>') as plain, \
             patch.object(imslp_browser.Session,'catalog',new=metadata):
            result=self.job('search',records=self.rows,auto_download=True)
            self.assertTrue(result['prompted'])
            self.assertEqual(plain.call_count,1)
            self.assertEqual([t['status'] for t in result['tasks']],['ready']*3)
            self.assertEqual(len(result['transferred']),3)
            self.assertEqual(len(set(sessions+[s for _,s in self.received])),1)

    def test_deferred_catalogue_verification_resumes_without_file_id(self):
        with patch.object(imslp_catalog,'fetch',return_value='<title>Just a moment...</title>'), \
             patch.object(imslp_browser.Session,'catalog',side_effect=imslp_browser.VerificationRequired):
            task=self.job('search',records=self.rows[:4],allow_prompt=False)['tasks'][0]
            self.assertTrue(task['lookup_pending'])
            self.assertEqual(task['status'],'verification')
            self.assertFalse(task['selected'])
        task=self.job('run',ids=[task['id']])['tasks'][0]
        self.assertEqual(task['status'],'ready')
        self.assertFalse(task.get('lookup_pending'))
        self.assertEqual(len(task['records']),4)
        self.assertEqual([n for n,_ in self.received],['51'])

    def test_three_works_persist_resume_and_change_one_recording(self):
        quick=self.job('search',records=self.rows,quick=True)['tasks']
        self.assertTrue(all(t['quick'] for t in quick))
        tasks=self.job('search',records=self.rows,defer_handoff=True)['tasks']
        self.assertEqual([t['selected'] for t in tasks],['imslp:file:51','imslp:file:61','imslp:file:71'])
        self.gate.add('61')
        ids=[t['id'] for t in tasks]
        results=self.job('run',ids=ids+[ids[0]])['tasks']
        self.assertEqual([t['status'] for t in results],['ready','verification','ready'])
        self.assertEqual(len({s for _,s in self.received}),1)
        self.assertEqual(len(self.lib.load()['recordings']),8)
        self.assertEqual(len(list(self.folder.rglob('*.pdf'))),2)
        restored=self.job('state')['tasks']
        pending=[t for t in restored if t['status']=='verification']
        self.assertEqual([t['selected'] for t in pending],['imslp:file:61'])
        self.gate.clear()
        self.job('run',ids=[t['id'] for t in pending])
        self.assertEqual([n for n,_ in self.received],['51','61','71','61'])
        self.assertEqual(len(list(self.folder.rglob('*.pdf'))),3)
        self.assertEqual(len(read(self.root/'bindings.json')),12)
        old=self.lib.load()['recordings']
        first=self.job('search',records=self.rows[:1],quick=True)['tasks'][0]
        versions=self.job('search',records=self.rows[:1],refresh=True,versions_for=first['id'])['tasks'][0]
        self.assertEqual(versions['asset']['hash'],first['asset']['hash'])
        self.assertEqual(len(versions['candidates']),3)
        preview=self.job('select',id=first['id'],candidate='imslp:search',preview=True)
        self.assertEqual(preview['selected'],'imslp:file:51')
        self.job('select',id=first['id'],candidate='imslp:file:50')
        self.job('run',ids=[first['id']])
        self.job('search',records=self.rows,quick=True)
        current=self.lib.load()['recordings']
        self.assertEqual([k for k in old if old[k]!=current[k]],[self.rows[0]['recording']['identity']])
        self.assertEqual(len(self.received),5)
        self.assertEqual(len(list(self.folder.rglob('*.pdf'))),4)

    def test_wrong_page_count_and_missing_browser(self):
        tasks=self.job('search',records=self.rows[:1],defer_handoff=True)['tasks']
        self.pages=11
        failed=self.job('run',ids=[tasks[0]['id']])['tasks'][0]
        self.assertEqual(failed['status'],'failed')
        self.assertIn('页数',failed['message'])
        self.assertFalse(self.lib.load()['assets'])
        with patch.object(imslp_browser,'installed',return_value=False):
            task=self.job('search',records=self.rows[:1],refresh=True)['tasks'][0]
            self.assertFalse(any(c['access']=='automatic' for c in task['candidates']))


if __name__=='__main__':unittest.main()
