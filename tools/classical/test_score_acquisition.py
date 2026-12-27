"""Acquisition regressions. Network coverage is a separate explicit probe."""
import copy
import json
from pathlib import Path
import tempfile
import unittest
import io
from unittest.mock import patch
from score_reader import acquisition_sources as sources
from score_reader import public_scores
from score_reader.score_library import Library, filename
from score_reader.storage import read, write
from score_reader.acquisition import download, pdf_info, install, execute, MAX_PDF


HTML='''<h2>Symphony No. 7 (1st Movement)</h2><h4>by L. V. Beethoven (1770–1827)</h4>
<table><tr><td><b>Instrument(s):</b> Orchestra</td><td><b>Opus:</b> Op. 92</td></tr>
<tr><td><b>Source:</b> Breitkopf (1862)</td><td><b>Copyright:</b> <a>Public Domain</a></td></tr>
<tr><td><b>Maintainer:</b> Test</td></tr></table><a href="/ftp/test-a4.pdf">A4 PDF files</a>'''


def recording(root,name='audio.flac',subsong=0):
    p=root/name;p.write_bytes(b'recording fixture');size=p.stat().st_size
    return {'path':str(p),'subsong':subsong,'size':size,'duration':100.,'identity':json.dumps([str(p),subsong,size,100.])}


class AcquisitionTests(unittest.TestCase):
    def pdf(self,root):
        import pypdfium2 as pdfium
        path=root/'test.pdf'
        with pdfium.PdfDocument.new() as pdf:
            page=pdf.new_page(100,200);page.close();pdf.save(path)
        return path

    def test_direct_import_for_background_recognition(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            record={'recording':recording(root),'meta':{'title':'Local'}}
            pdf=self.pdf(root)
            task=execute(root,{'action':'acquire-import','pdf':str(pdf),'record':record},lambda *args:None,lambda:False)
            self.assertEqual(task['status'],'ready')
            self.assertEqual(task['opened'][0]['identity'],record['recording']['identity'])
            asset=Library(root).load()['assets'][task['asset']['hash']]
            self.assertEqual(Path(asset['path']),pdf)
            self.assertFalse(asset['managed'])

    def test_download_validation_and_resume(self):
        class Response(io.BytesIO):
            def __init__(self,data,status=200,headers=None):
                super().__init__(data);self.status=status;self.headers=headers or {'Content-Type':'application/pdf','Content-Length':str(len(data)),'ETag':'"one"'}
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);raw=self.pdf(root).read_bytes();candidate={'pdf_url':'https://www.mutopiaproject.org/test.pdf'}
            task={'id':'a'*64}
            with patch('score_reader.acquisition.sources.connect',return_value=Response(b'<html>no pdf</html>')):
                with self.assertRaisesRegex(ValueError,'不是 PDF'):download(candidate,root,task,lambda t:None,lambda *a:None,lambda:False)
            partial=root/'.rhine-partial';part=partial/(task['id']+'.part');part.write_bytes(raw[:100])
            write(part.with_suffix('.json'),{'url':candidate['pdf_url'],'validator':'"one"'})
            response=Response(raw[100:],206,{'Content-Type':'application/pdf','Content-Range':f'bytes 100-{len(raw)-1}/{len(raw)}','ETag':'"one"'})
            with patch('score_reader.acquisition.sources.connect',return_value=response) as connect:
                dest,info=download(candidate,root,task,lambda t:None,lambda *a:None,lambda:False)
                self.assertEqual(connect.call_args.args[1]['Range'],'bytes=100-');self.assertEqual(dest.read_bytes(),raw);self.assertEqual(info['pages'],1)
            with patch('score_reader.acquisition.sources.connect',return_value=Response(raw,200,{'Content-Length':str(MAX_PDF+1)})):
                with self.assertRaisesRegex(ValueError,'512 MiB'):download(candidate,root,task,lambda t:None,lambda *a:None,lambda:False)

    def test_download_space_cancel_and_install_dedup(self):
        from score_reader.acquisition import space
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);lib=Library(root);lib.mutate(lambda s:s.update(settings={'directory':str(root),'region':'CN'}))
            with patch('score_reader.acquisition.shutil.disk_usage') as usage:
                usage.return_value.free=10
                with self.assertRaisesRegex(ValueError,'空间不足'):space(root)
            with self.assertRaises(InterruptedError):download({},root,{'id':'a'*64},lambda t:None,lambda *a:None,lambda:True)
            pdf=self.pdf(root);info=pdf_info(pdf);r=recording(root)
            task={**lib.groups([{'recording':r,'meta':{'composer':'Bach','work':'Piano Prelude BWV 846'}}])[0],'id':'a'*64}
            a=install(lib,task,pdf,info,{'id':'local','title':'Example'},True)
            other=copy.deepcopy(task);other['id']='b'*64
            b=install(lib,other,pdf,info,{'id':'other','title':'Other'},True)
            self.assertEqual(a['path'],b['path']);self.assertEqual(len(lib.load()['assets']),1);self.assertTrue(pdf.exists())

    def test_version_scope_and_instrumentation(self):
        w=sources.work({'composer':'贝多芬','work':'Symphony No. 7 Op. 92'})
        c=sources.detail('mutopia:891',HTML)
        self.assertEqual(c['access'],'automatic')
        self.assertTrue(c['partial']);self.assertFalse(sources.assess(w,c)['recommended'])
        c['partial']=False;c['title']='Symphony No. 7'
        self.assertTrue(sources.assess(w,c)['recommended'])
        c['instrumentation']='Piano';self.assertFalse(sources.assess(w,c)['recommended'])
        c['instrumentation']='Orchestra';c['arrangement']=True
        self.assertFalse(sources.assess(w,c)['recommended'])

    def test_numbered_symphonies_and_conflicting_tags(self):
        base=sources.work({'composer':'柴科夫斯基','work':'第四交响曲'})
        self.assertEqual(base['public_id'],'public:tchaikovsky-op36')
        for title in ['Symphony No. 4 in F minor, Op. 36: I. Andante','4. Sinfonie','Symphonie Nr. IV','第4號交響曲','Symphony Op. 36']:
            w=sources.work({'composer':'P. I. Tchaikovsky','title':title})
            self.assertEqual((w['public_id'],w['key']),(base['public_id'],base['key']),title)
        for text in ['Symphony No. 4, Op. 64','Symphony No. 4 & 5','Symphony No.4, No.5',
                     '第四交响曲（钢琴改编版）','Symphony No.4 for Piano','Symphony No.4 - excerpt',
                     'Symphony No. 4, Op. 36a','Symphony No. 5 / Symphony No. 4']:
            w=sources.work({'composer':'柴可夫斯基','work':text})
            self.assertFalse(w['certain'],text)
            self.assertNotEqual(w['key'],base['key'])
        for meta in [{'composer':'Boris Tchaikovsky','work':'Symphony No.4'},
                     {'composer':'Beethoven / Brahms','work':'Symphony No.9'},
                     {'composer':'Beethoven','work':'Symphony No. 9','title':'Brahms - Symphony No. 9'},
                     {'composer':'Beethoven','work':'Symphony No. 9','title':'IV. Arr. for four hands'},
                     {'composer':'Beethoven','title':'London Symphony Orchestra Op. 125'},
                     {'composer':'Beethoven','work':'String Quartet Op. 125'},
                     {'composer':'Beethoven','title':'Adagio'}]:
            self.assertIsNone(sources.work(meta)['public_id'],meta)

    def test_quick_lookup_stays_offline_and_ignores_legacy_region(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);lib=Library(root)
            lib.mutate(lambda s:s.update(settings={'directory':str(root),'region':'CN'}))
            rows=[{'recording':recording(root,f'{i}.flac'),'meta':{'composer':'Beethoven','title':title}}
                  for i,title in enumerate(['Symphony No. 9: I','第九交响曲','Symphony No.9, Op.125 for piano','Symphony No. 5, Op. 67'])]
            def run():
                return execute(root,{'action':'acquire-search','records':rows,'quick':True},lambda *a:None,lambda:False)['tasks']
            with patch.object(sources,'search',side_effect=AssertionError('external lookup')) as search, \
                 patch.object(lib.__class__,'resolve_handoffs',side_effect=AssertionError('IMSLP lookup')):
                tasks=run()
                self.assertEqual([t['status'] for t in tasks],['website','confirm','website'])
                self.assertEqual(len(tasks[0]['records']),2)
                self.assertTrue(tasks[0]['quick'])
                self.assertIsNone(tasks[0]['selected'])
                self.assertTrue(tasks[2]['quick'])
                lib.save_task(dict(tasks[0],status='website',candidates=[],selected=None))
                self.assertTrue(run()[0]['quick'])
                lib.mutate(lambda s:s['settings'].update(region='OTHER'))
                self.assertEqual([t['status'] for t in tasks],[t['status'] for t in run()])
                self.assertNotIn('region',lib.load()['settings'])
                search.assert_not_called()
            with patch('score_reader.public_catalog.discover',return_value=[]), \
                 patch('score_reader.imslp_catalog.resolve',return_value=sources.handoff(tasks[2]['work'])), \
                 patch.object(sources,'search',return_value=[sources.handoff(tasks[2]['work'])]) as search, \
                 patch.object(lib.__class__,'resolve_handoffs',side_effect=AssertionError('IMSLP lookup')):
                result=execute(root,{'action':'acquire-search','defer_handoff':True,'records':rows[-1:]},lambda *a:None,lambda:False)
                search.assert_called_once()
                self.assertFalse(result['tasks'][0].get('quick'))
            with patch('score_reader.imslp_catalog.resolve',return_value=sources.handoff(tasks[0]['work'])) as primary:
                result=execute(root,{'action':'acquire-search','records':rows[:2]},lambda *a:None,lambda:False)
                primary.assert_called_once()
                self.assertEqual(result['tasks'][0]['selected'],'public:beethoven-op125')

    def test_public_source_validation_fails_closed(self):
        self.assertEqual(len(public_scores.EDITIONS),len(public_scores.BY_ID))
        e=public_scores.BY_ID['public:brahms-op73']
        public_scores.validate_redirect(e.pdf,'https://ia801001.us.archive.org/3/items/'+e.location+'/'+e.location+'.pdf')
        for url in [e.pdf.replace('https:','http:'),e.pdf.replace('archive.org','archive.org.evil.test'),
                    e.pdf.replace('archive.org','user@archive.org'),e.pdf.replace('.pdf','-other.pdf')]:
            with self.assertRaises(ValueError):public_scores.validate_redirect(e.pdf,url)
        with self.assertRaises(ValueError):sources.detail('public:unknown')
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);raw=self.pdf(root).read_bytes()
            info=pdf_info(root/'test.pdf')
            for sha,pages,reason in [('0'*64,1,'来源文件'),(info['hash'],2,'页数')]:
                response=io.BytesIO(raw);response.status=200;response.headers={'ETag':'"same"'}
                candidate=dict(e.candidate(),bytes=len(raw),pages=pages,sha256=sha)
                with patch.object(sources,'connect',return_value=response):
                    with self.assertRaisesRegex(ValueError,reason):
                        download(candidate,root,{'id':'e'*64},lambda t:None,lambda *a:None,lambda:False)
                self.assertEqual(list((root/'.rhine-partial').glob('*.json')),[])

    def test_catalogue_does_not_imply_whole_collection(self):
        w=sources.work({'composer':'Bach','work':'Piano Prelude and Fugue BWV 846'})
        c=sources.detail('mutopia:5',HTML.replace('Symphony No. 7 (1st Movement)','Praeludium I').replace('L. V. Beethoven','J. S. Bach').replace('Op. 92','BWV 846').replace('Orchestra','Piano'))
        self.assertFalse(sources.assess(w,c)['recommended'])
        self.assertNotEqual(sources.composer('Carl Philipp Emanuel Bach'),sources.composer('J. S. Bach'))

    def test_source_links_and_license_fail_closed(self):
        for url in ['http://www.mutopiaproject.org/a.pdf','https://evil.test/a.pdf','https://www.mutopiaproject.org@evil.test/a.pdf']:
            with self.assertRaises(ValueError):sources.safe_url(url)
        self.assertEqual(sources.detail('mutopia:1',HTML.replace('Public Domain','Unknown'))['access'],'website')
        self.assertEqual(sources.detail('mutopia:1',HTML.replace('L. V. Beethoven','Unreviewed Author'))['access'],'website')

    def test_snapshot_grouping_and_aliases(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);lib=Library(root);rows=[]
            for i in range(8):rows.append({'recording':recording(root,str(i)+'.flac'),'meta':{'composer':'Tchaikovsky','work':'Symphony No. 6 Op. 74','movement':str(i%4)}})
            self.assertEqual(len(lib.groups(rows)),1)
            rows[0]['meta']['work']='Piano arrangement Op. 74'
            self.assertEqual(len(lib.groups(rows)),2)
            for r in rows:r['meta']={'title':'Adagio'}
            self.assertEqual(len(lib.groups(rows)),8)
            a=lib.groups(rows)[0];rows[0]['recording']['path']='changed'
            self.assertNotEqual(a['records'][0]['recording']['path'],'changed')

    def test_local_shared_pdf_and_corrupt_index(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);lib=Library(root);r=recording(root);pdf=root/'original.pdf';pdf.write_bytes(b'fixture')
            group=lib.groups([{'recording':r,'meta':{'composer':'Beethoven','work':'Symphony Op. 92'}}])[0]
            asset={'hash':'a'*64,'path':str(pdf),'managed':False}
            task={**group,'id':'b'*64};lib.register(task,asset)
            self.assertEqual(lib.local(group)['path'],str(pdf))
            self.assertTrue(pdf.exists())
            (lib.base/'library.json').write_text('{broken')
            with self.assertRaises(ValueError):lib.mutate(lambda x:None)
            self.assertEqual((lib.base/'library.json').read_text(),'{broken')

    def test_windows_filename(self):
        self.assertEqual(filename('CON'),'_CON')
        self.assertNotIn('/',filename('../name:opus?'))

    def test_batch_reuses_one_pdf_and_keeps_recording_snapshot(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);lib=Library(root);lib.mutate(lambda s:s.update(settings={'directory':str(root/'scores'),'region':'CN'}));(root/'scores').mkdir()
            rows=[{'recording':recording(root,str(i)+'.flac'),'meta':{'composer':'Tchaikovsky','work':'Symphony No. 6 Op. 74','movement':str(i%4)}} for i in range(8)]
            group=lib.groups(rows)[0];pdf=self.pdf(root)
            task={**group,'id':'d'*64,'candidates':[]};install(lib,task,pdf,pdf_info(pdf),{'id':'local','title':'Full score'},True)
            with patch('score_reader.acquisition.sources.search',side_effect=AssertionError('local reuse must be offline')):
                result=execute(root,{'action':'acquire-search','records':rows},lambda *a:None,lambda:False)
            self.assertEqual(len(result['tasks']),1);self.assertEqual(result['tasks'][0]['status'],'existing')
            self.assertEqual(len(read(root/'bindings.json')),8)
            self.assertEqual(len(list((root/'scores').rglob('*.pdf'))),1)
            task=result['tasks'][0];row=rows.pop();self.assertEqual(len(task['records']),8)
            self.assertIn(row['recording']['identity'],[b['identity'] for b in read(root/'bindings.json')])
            self.assertEqual(len(Library(root).tasks()),2)
            more={'recording':recording(root,'new.flac'),'meta':rows[0]['meta']}
            execute(root,{'action':'acquire-search','records':[more],'quick':True},lambda *a:None,lambda:False)
            self.assertEqual(lib.load()['recordings'][more['recording']['identity']],task['asset']['hash'])

    def test_restart_never_starts_network_or_overwrites_edition_choices(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);lib=Library(root);r1=recording(root,'a.flac');r2=recording(root,'b.flac')
            meta={'composer':'Beethoven','work':'Symphony Op. 92'}
            lib.mutate(lambda s:s['recordings'].update({r1['identity']:'one',r2['identity']:'two'}))
            self.assertEqual(len(lib.groups([{'recording':r1,'meta':meta},{'recording':r2,'meta':meta}])),2)
            lib.save_task({'id':'a'*64,'status':'downloading','records':[]})
            with patch('score_reader.acquisition.sources.connect',side_effect=AssertionError('startup network')):
                result=execute(root,{'action':'acquire-state'},lambda *a:None,lambda:False)
            self.assertEqual(len(result['tasks']),1)

    def test_lazy_thumbnails_and_cache_never_delete_pdf(self):
        from score_reader.document import prepare,render,prune_cache
        import pypdfium2 as pdfium
        import os
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);pdf=root/'many.pdf'
            with pdfium.PdfDocument.new() as d:
                for i in range(12):p=d.new_page(100,200);p.close()
                d.save(pdf)
            doc=prepare(pdf,root);folder=root/'documents'/doc['fingerprint']
            self.assertEqual(len(doc['pages']),12);self.assertEqual(len(list(folder.glob('thumb-*.png'))),1)
            render(doc,root,[8],320);self.assertTrue((folder/'thumb-8.png').exists())
            for p in folder.glob('*.png'):os.utime(p,(0,0))
            prune_cache(root,doc['fingerprint'],0);self.assertEqual(len(list(folder.glob('*.png'))),2)
            prune_cache(root,None,0);self.assertEqual(len(list(folder.glob('*.png'))),0)
            self.assertTrue(pdf.exists());self.assertTrue((folder/'document.json').exists())


if __name__=='__main__':unittest.main()
