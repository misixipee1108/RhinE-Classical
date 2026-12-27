"""One WebView2 session for a batch, one isolated download destination per edition."""
import json
import os
from pathlib import Path
from queue import Queue, Empty
import re
import shutil
import subprocess
import tempfile
from threading import Thread
import time
import uuid
from urllib.parse import unquote, urlsplit

BASE=Path(__file__).resolve().parents[1]
RUNTIME=BASE.parent if BASE.name.startswith('score-reader-') else BASE/'runtime'
HELPER=RUNTIME/'score-browser'/'RhinE.ScoreBrowser.exe'
LIMIT=512*1024**2


def installed():
    return os.name=='nt' and all((HELPER.parent/name).is_file() for name in (
        HELPER.name,'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll'))


class VerificationRequired(Exception):
    """The website needs a visitor, while work from other sources may continue."""


def _read(stream, events):
    try:
        for line in stream:
            events.put(json.loads(line))
    finally:
        events.put(None)


class Session:
    def __init__(self,root,directory,allow_prompt=True):
        self.profile=Path(root).resolve()/'acquisition'/'imslp-browser'
        self.directory=Path(directory).resolve()/'.rhine-partial'
        self.prompt=allow_prompt
        self.prompted=False
        self.catalog_active=False
        self.cancel=lambda:False
        self.progress=lambda *_:None
        self.proc=None
        self.scratch=None

    def __enter__(self):
        return self

    def start(self):
        if not installed():
            raise ValueError('缺少 RhinE 专用窗口，请运行 setup-score-browser.ps1 或前往官网')
        self.directory.mkdir(parents=True,exist_ok=True)
        if not self.directory.resolve().is_relative_to(self.directory.parent):
            raise ValueError('临时下载目录无效')
        self.scratch=tempfile.TemporaryDirectory(prefix='imslp-',dir=self.directory,ignore_cleanup_errors=True)
        self.events=Queue()
        self.proc=subprocess.Popen([str(HELPER),str(self.profile),self.scratch.name],
            cwd=HELPER.parent,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
            text=True,encoding='utf-8',creationflags=subprocess.CREATE_NO_WINDOW)
        self.reader=Thread(target=_read,args=(self.proc.stdout,self.events),daemon=True)
        self.reader.start()

    def __exit__(self,*args):
        if self.proc:
            try:
                self.proc.stdin.close()
                self.proc.wait(timeout=4)
            except (OSError,subprocess.TimeoutExpired):
                if self.proc.poll() is None:
                    self.proc.terminate()
                    self.proc.wait(timeout=5)
            self.reader.join(timeout=2)
            self.proc.stdout.close()
            self.proc=None
        if self.scratch:
            self.scratch.cleanup()
            self.scratch=None

    def receive(self,candidate,progress,cancel):
        if cancel():raise InterruptedError()
        number=candidate['file_id']
        if not re.fullmatch('[1-9][0-9]{0,9}',number) or candidate['id']!='imslp:file:'+number:
            raise ValueError('IMSLP 文件编号无效')
        return self._request(dict(fileId=number,filename=candidate['filename'],title=candidate['title'][:170]),
                             progress,cancel,candidate['bytes'])

    def catalog(self,url):
        """The helper may read only public catalogue fields, never return site credentials."""
        from .imslp_catalog import safe
        page=urlsplit(safe(url))
        path=unquote(page.path)
        if not (path.startswith('/wiki/') or (path=='/index.php' and 'Category:' in unquote(page.query))):
            raise ValueError('仅支持 IMSLP 作品或作曲家目录')
        if re.match(r'^/wiki/(?:Special|File|User):',path,re.I):
            raise ValueError('仅支持 IMSLP 作品或作曲家目录')
        self.catalog_active=True
        return self._request(dict(catalogUrl=safe(url),title=path.split('/')[-1].replace('_',' ')[:170]),
                             self.progress,self.cancel,0)

    def _request(self,job,progress,cancel,size):
        if cancel():raise InterruptedError()
        if not self.proc:
            self.start()
        if self.proc.poll() is not None:
            raise ValueError('专用窗口已退出，请稍后继续下载')
        metadata='catalogUrl' in job
        if not metadata and shutil.disk_usage(self.directory).free < 500*1024**2+size:
            raise ValueError('总谱目录剩余空间不足')
        token=uuid.uuid4().hex
        dest=Path(self.scratch.name)/(token+'.pdf')
        job.update(token=token,interactive=self.prompt)
        self.proc.stdin.write(json.dumps(job)+'\n')
        self.proc.stdin.flush()
        progress('正在查找 IMSLP 作品目录' if metadata else '正在通过 IMSLP 官网获取总谱',0)
        deadline=time.monotonic()+1250
        interacted=False
        last_bytes=-1
        while True:
            if cancel():raise InterruptedError()
            if time.monotonic()>deadline:
                self.__exit__()
                raise ValueError('专用窗口响应超时，稍后可继续')
            try:event=self.events.get(timeout=.25)
            except Empty:continue
            if not event or event.get('state')=='unavailable':
                raise ValueError('专用窗口未就绪，请确认 Microsoft Edge WebView2 已安装')
            state=event['state']
            if state=='interactive':
                self.prompt=False
                self.prompted=True
                interacted=True
                progress('请在内置窗口完成 IMSLP 验证，完成后自动继续本批任务',0)
                continue
            if state=='downloading':
                received=event.get('received',0)
                if received>last_bytes:
                    deadline=time.monotonic()+1250
                    last_bytes=received
                    progress('正在下载 IMSLP 总谱',received)
                continue
            if event.get('token')!=token:
                raise ValueError('专用窗口返回的任务不匹配')
            if state=='blocked' and interacted and job['interactive']:
                # Never follow a third-party redirect. Reopen just the official file entry once
                # after an interactive visit, using the same profile and no further prompts.
                progress('正在返回 IMSLP 所选总谱',0)
                return self._request(job,progress,cancel,size)
            if state=='waiting':
                # A prompt may be specific to one edition. Keep visiting later files silently.
                self.prompt=False
                raise VerificationRequired()
            if metadata:
                if state!='catalog' or not isinstance(event.get('fields'),str) or not 0<len(event['fields'])<=4*1024**2:
                    raise ValueError('IMSLP 目录暂未返回作品信息')
                return event['fields']
            if state!='saved':
                raise ValueError({'mismatch':'官网文件与所选总谱不一致，未入库',
                                  'oversize':'单文件超过 512 MiB，请前往官网获取',
                                  'blocked':'来源已切换到其他站点，请前往官网确认'}.get(state,'IMSLP 暂未返回文件，已保留所选版本，可继续下载'))
            if (not dest.is_file() or dest.resolve()!=dest or not 0<dest.stat().st_size<=LIMIT):
                raise ValueError('专用窗口未返回有效文件')
            return dest
