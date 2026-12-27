"""Opt-in isolated WebView2 test. Build the production helper first, then run this file directly."""
import os
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import subprocess
import tempfile
from threading import Thread
from unittest.mock import patch

from score_reader import imslp_browser as browser
from score_reader.acquisition import pdf_info


class Sample(BaseHTTPRequestHandler):
    def do_GET(self):
        n=self.path.rsplit('/',1)[-1]
        self.send_response(200)
        if self.path.startswith('/files/'):
            data=self.server.pdf
            self.send_header('Content-Type','application/pdf')
            kind='inline' if n.startswith('IMSLP5-') else 'attachment'
            self.send_header('Content-Disposition',kind+'; filename="score.pdf"')
        else:
            link=f'<a href="/files/IMSLP{"99" if n=="4" else n}-score.pdf">Click here to download</a>'
            if n=='3':link=link.replace('Click here to download','按这里继续下载')
            if n=='Category:Example':
                page='<h1 id="firstHeading">Example</h1><a class="categorypagelink" href="/wiki/Symphony?secret=no" title="Symphony (Example)">Symphony</a>'
            elif n=='Symphony':
                from test_imslp_editions import page as work_page, block, TITLES
                page=work_page(TITLES[5],block(50)+block(51,license='Public Domain (EU only)'))
            elif n=='Verify':
                page='<body>Verify you are human</body>'
            elif n=='1':
                page='<body>Please wait 1 second<script>localStorage.fixture=1;setTimeout(()=>document.body.innerHTML=\''+link+'\',1700)</script>'
            elif n=='2':
                page='<button>I understand</button>'+link
            elif n in ('3','4','5'):
                page='<body>'+link+'<script>if(!localStorage.fixture)document.body.innerHTML="Verify you are human";</script>'
            else:page=''
            data=page.encode()
            self.send_header('Content-Type','text/html; charset=utf-8')
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Length',str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self,*args):
        pass


@contextmanager
def local_server(pdf):
    with ThreadingHTTPServer(('127.0.0.1',0),Sample) as server:
        server.pdf=pdf.read_bytes()
        worker=Thread(target=server.serve_forever,daemon=True)
        worker.start()
        try:yield server.server_port
        finally:server.shutdown();worker.join()


def fixture(folder,port):
    source=Path(__file__).parent/'score-browser'
    exe=folder/'BrowserFixture.exe'
    compiler=Path(os.environ['SystemRoot'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    for name in ('Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll'):
        shutil.copyfile(browser.HELPER.parent/name,folder/name)
    # Use real HTTP download events. Only the temporary test build points to loopback.
    origin='http://127.0.0.1:'+str(port)
    cs=(source/'ScoreBrowser.cs').read_text('utf8')
    cs=cs.replace('https://imslp.org/wiki/',origin+'/wiki/')
    cs=cs.replace('var job = json.Deserialize<Job>(input);',
                  'var job = json.Deserialize<Job>(input); if (job.catalogUrl!=null) job.catalogUrl=job.catalogUrl.Replace("https://imslp.org","'+origin+'");')
    start=cs.index('        Uri u;',cs.index('static bool Official('))
    end=cs.index('\n    }',start)
    cs=cs[:start]+'        return url.StartsWith("'+origin+'/");'+cs[end:]
    (folder/'Test.cs').write_text(cs,'utf8')
    js=(source/'landing.js').read_text('utf8')
    start=js.index('a.protocol!==');end=js.index('a.username',start)
    (folder/'test.js').write_text(js[:start]+'a.origin!=="'+origin+'" || '+js[end:],'utf8')
    subprocess.run([str(compiler),'/nologo','/platform:x64','/codepage:65001','/out:'+str(exe),
                    '/reference:'+str(folder/'Microsoft.Web.WebView2.Core.dll'),
                    '/reference:'+str(folder/'Microsoft.Web.WebView2.WinForms.dll'),
                    '/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll',
                    '/reference:System.Web.Extensions.dll','/resource:'+str(folder/'test.js')+',landing.js',
                    '/resource:'+str(source/'catalog.js')+',catalog.js',
                    str(folder/'Test.cs')],check=True)
    return exe


def check(root):
    import pypdfium2 as pdfium
    original=root/'fixture.pdf'
    with pdfium.PdfDocument.new() as pdf:
        pdf.new_page(200,300).close()
        pdf.save(original)
    def receive(n):
        job=dict(id='imslp:file:'+n,file_id=n,title='WebView fixture',filename='part-'+n+'.pdf',bytes=4096)
        path=session.receive(job,lambda *_:None,lambda:False)
        assert pdf_info(path)==pdf_info(original)
        print('OK file',n,flush=True)
    with local_server(original) as port,patch.object(browser,'HELPER',fixture(root,port)):
        with browser.Session(root,root,allow_prompt=False) as session:
            from test_imslp_editions import imslp_editions, sources, meta, TITLES
            fields=session.catalog('https://imslp.org/wiki/Category:Example')
            assert 'categorypagelink' in fields and 'secret' not in fields
            fields=session.catalog('https://imslp.org/wiki/Symphony')
            rows=imslp_editions.candidates(sources.work(meta(5)),TITLES[5],fields)
            assert [r['file_id'] for r in rows]==['50'],fields[:500]
            try:session.catalog('https://imslp.org/wiki/Verify')
            except browser.VerificationRequired:print('OK catalogue, editions, pending verification',flush=True)
            else:raise AssertionError('verification page passed as metadata')
            receive('1')
            try:receive('2')
            except browser.VerificationRequired:print('OK pending without opening a window',flush=True)
            else:raise AssertionError('confirmation page was downloaded')
            receive('3')
        with browser.Session(root,root,allow_prompt=False) as session:
            receive('3')
            try:receive('4')
            except ValueError as error:assert '不一致' in str(error),str(error)
            else:raise AssertionError('incorrect file ID accepted')
            print('OK rejected unrelated download',flush=True)
            receive('5')
    assert not list((root/'.rhine-partial').iterdir())
    print('PASS: WebView2 countdown, pending, next job, profile restart, attachment + inline PDF')


if __name__=='__main__':
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        check(Path(folder).resolve())
