"""Both metadata routes, conservative work matching, legacy tasks, and offline caches."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from score_reader import imslp_catalog as imslp
from score_reader.acquisition_sources import work
from score_reader.score_library import Library


W=work({'composer':'柴可夫斯基','work':'第六交响曲 Op.74'})
PERSON='Tchaikovsky, Pyotr'
URL='https://imslp.org/wiki/Symphony_No.6,_Op.74_(Tchaikovsky,_Pyotr)'
HTML='''<a class="categorypagelink" title="Symphony No.6, Op.74 (Tchaikovsky, Pyotr)" href="/wiki/Symphony_No.6,_Op.74_(Tchaikovsky,_Pyotr)">Sixth</a>
<a class="categorypagelink" title="Symphony No.5, Op.64 (Tchaikovsky, Pyotr)" href="/wiki/Symphony_No.5,_Op.64_(Tchaikovsky,_Pyotr)">Fifth</a>
<a class="categorypagelink" title="Symphony No.6, Op.74 (Other, Composer)" href="/wiki/Other">Wrong author</a>'''


class IMSLPTests(unittest.TestCase):
    def test_category_extracts_real_link_and_chinese_number(self):
        with patch.object(imslp,'cached',return_value=HTML):
            c=imslp.resolve(W,Path('unused'))
            self.assertEqual(c['url'],URL);self.assertEqual(c['route'],'composer')
            no_op=work({'composer':'柴可夫斯基','work':'第六交响曲'})
            self.assertEqual(imslp.resolve(no_op,Path('unused'))['url'],URL)
            self.assertEqual(c['access'],'website');self.assertFalse(c['recommended']);self.assertIn('Category:',c['composer_url'])

    def test_conflicting_number_or_ambiguous_opus_never_guesses(self):
        rows=[{'title':'Symphony No.6, Op.74','url':URL}]
        self.assertIsNone(imslp.match_work(work({'composer':'柴可夫斯基','work':'第五交响曲 Op.74'}),rows))
        rows.append({'title':'Songs, Op.74','url':'https://imslp.org/wiki/other'})
        self.assertIsNone(imslp.match_work(work({'composer':'柴可夫斯基','work':'Op.74'}),rows))

    def test_sparse_api_keeps_catalogue_from_id(self):
        calls=[]
        def response(url,*args):
            calls.append(url);start=int(url.split('/start=')[1].split('/')[0])
            records=[{'id':'Early (A, A)','parent':'Category:A, A','type':'2','permlink':'https://imslp.org/wiki/Early'}] if start==0 else [
                {'id':'Symphony No.6, Op.74 (Tchaikovsky, Pyotr)','parent':'Category:'+PERSON,'type':'2','permlink':URL,'intvals':{'worktitle':'Symphony No.6'}},
                {'id':'Late (Z, Z)','parent':'Category:Z, Z','type':'2','permlink':'https://imslp.org/wiki/Late'}]
            return json.dumps({**{str(i):r for i,r in enumerate(records)},'metadata':{'start':start,'limit':1000,'sortby':'parent','sortdirection':'ASC'}})
        with patch.object(imslp,'cached',side_effect=response):
            c=imslp.resolve(W,Path('unused'),prefer_api=True)
        self.assertEqual(c['route'],'api');self.assertEqual(c['url'],URL);self.assertEqual(len(calls),2)
        self.assertTrue(all('/type=2/' in u and '/sort=parent/' in u for u in calls))

    def test_route_failure_and_both_failures_have_fallbacks(self):
        with patch.object(imslp,'category_rows',side_effect=OSError('blocked')),patch.object(imslp,'api_rows',return_value=([{'title':'Symphony No.6, Op.74','url':URL}],True)):
            self.assertEqual(imslp.resolve(W,'unused')['route'],'api')
        with patch.object(imslp,'category_rows',side_effect=OSError('blocked')),patch.object(imslp,'api_rows',side_effect=OSError('offline')):
            c=imslp.resolve(W,'unused');self.assertEqual(c['link_kind'],'composer');self.assertIn('Special%3ASearch',c['search_url'])

    def test_legacy_task_upgrades_without_changing_recordings(self):
        with tempfile.TemporaryDirectory() as tmp:
            lib=Library(Path(tmp));task={'work':W,'candidates':[{'id':'imslp:search','source':'IMSLP','url':'https://imslp.org/index.php?search=old'}],'status':'website','records':[{'recording':{'identity':'original'}}]}
            with patch.object(imslp,'cached',return_value=HTML):lib.resolve_handoffs(task)
            self.assertEqual(task['candidates'][0]['url'],URL);self.assertEqual(task['records'][0]['recording']['identity'],'original')
            with patch.object(imslp,'fetch',side_effect=AssertionError('No repeated network')):lib.resolve_handoffs(task)

    def test_cache_and_redirect_host_guard(self):
        with tempfile.TemporaryDirectory() as tmp:
            with patch.object(imslp,'fetch',return_value=HTML) as fetch:
                imslp.cached(imslp.page_url('Category:'+PERSON),tmp);imslp.cached(imslp.page_url('Category:'+PERSON),tmp)
                self.assertEqual(fetch.call_count,1)
        for url in ['http://imslp.org/a','https://evil.test/a','https://imslp.org@evil.test/a']:
            with self.assertRaises(ValueError):imslp.safe(url)
        self.assertNotIn('"',imslp.safe('https://imslp.org/wiki/"Music"_(Fauré,_Gabriel)'))

    def test_people_api_confirms_unmapped_composer(self):
        row={'id':'Category:Sibelius, Jean','type':'1','permlink':'https://imslp.org/wiki/Category:Sibelius,_Jean'}
        with patch.object(imslp,'api_slice',return_value=([row],True)) as lookup:
            self.assertEqual(imslp.api_person('Jean Sibelius','unused',False,lambda:False),'Sibelius, Jean')
            self.assertEqual(lookup.call_args.args[:4],(1,'id','id','Category:Sibelius, Jean'))

    def test_api_sort_changes_fail_closed(self):
        wrong=json.dumps({'metadata':{'start':0,'limit':1000,'sortby':'id','sortdirection':'ASC'}})
        with patch.object(imslp,'cached',return_value=wrong):
            with self.assertRaisesRegex(ValueError,'排序'):imslp.api_rows(PERSON,'unused',False,lambda:False)


if __name__=='__main__':unittest.main()
