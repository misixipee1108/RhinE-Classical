"""Process boundary between the score worker and the pinned, offline Copista runtime."""
import contextlib
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import traceback

VERSION = 'NoteLens-v1.0.4'
BASE = Path(__file__).resolve().parents[1]
RUNTIME = BASE.parent if BASE.name.startswith('score-reader-') else BASE / 'runtime'
HOME = RUNTIME / VERSION
PYTHON = RUNTIME / 'notelens-py312' / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
MODELS = HOME / 'vendor/copisteria/models'
WEIGHTS = {
    'evidence-2m.pt': '7a3eb0362b44016e941680c5df1e133239576592ab134057c3dbac8e9f3b8838',
    'small/v7_obj-recall-30m_best.pt': '9f1db282271fb1064461387da4a2e15de14b099c49b619c21429cdc45be85cfe',
}


def packaged():
    return (BASE/'python/python.exe').is_file() and (BASE/'install-recognition.cmd').is_file()


def installed():
    if packaged() and not (RUNTIME/'notelens-py312'/'reader-ready').is_file():
        return False
    return all(p.is_file() for p in (PYTHON, HOME / 'app/copista_adapter.py',
                                      MODELS / 'yolo_v7_taxonomy.json', *(MODELS / f for f in WEIGHTS)))


class Engine:
    """One child per batch, initialized only for an uncached page or a new merge."""
    child = None

    def __init__(self, log):
        self.log = log
        self.startup = 0

    def __enter__(self):
        return self

    def _receive(self):
        line = self.child.stdout.readline()
        if not line:
            raise RuntimeError(f'NoteLens 意外退出，请查看 {self.log}')
        result = json.loads(line)
        if 'error' in result:
            raise RuntimeError(result['error'])
        return result

    def request(self, **kwargs):
        if not self.child or self.child.poll() is not None:
            if not installed():
                raise RuntimeError('缺少 NoteLens 本地环境，请运行 setup_notelens.py')
            started = time.monotonic()
            flags = subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS if os.name == 'nt' else 0
            with self.log.open('a', encoding='utf-8') as err:
                self.child = subprocess.Popen([str(PYTHON), '-I', '-u', '-X', 'utf8', str(Path(__file__).resolve())],
                    cwd=RUNTIME, creationflags=flags, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                    stderr=err, text=True, encoding='utf-8')
            self._receive()
            self.startup = round(time.monotonic() - started, 3)
        self.child.stdin.write(json.dumps(kwargs, default=str) + '\n')
        self.child.stdin.flush()
        return self._receive()

    def __exit__(self, *exc):
        if self.child:
            with contextlib.suppress(OSError):
                self.child.stdin.close()
            try:
                self.child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.child.kill()
                self.child.wait()
            self.child.stdout.close()


def block_network(event, args):
    if event in ('socket.connect', 'socket.getaddrinfo', 'socket.sendto', 'socket.bind'):
        raise PermissionError('NoteLens 本地转换禁止联网')


def connector(gray, top, bottom):
    """Continuous system line through the gap, even with a skewed scan or inset bar boxes."""
    import numpy as np
    h, w = gray.shape
    y0, y1 = max(0, int(top)), min(h, int(bottom))
    if y1-y0 < h*.008:
        return False
    width = max(3, round(w*.004))
    ink = gray[y0:y1,w//25:w*35//100] < 175
    for x in range(0,ink.shape[1]-width+1,max(1,width//3)):
        if ink[:,x:x+width].any(axis=1).mean() >= .92:
            return True
    return False


def separate_rests(events):
    """Keep the rest of a tacet player from consuming the beats of a sounding voice."""
    sounding = {e.voice for e in events if e.kind=='note'}
    used = {e.voice for e in events}
    spare = next((v for v in range(1,5) if v not in used),None)
    if spare is not None:
        for event in events:
            if event.kind=='mrest' and event.voice in sounding:
                event.voice = spare


@contextlib.contextmanager
def retry_options(join,rests):
    """Use the wider corridor only on a flagged page. Never modify vendor files."""
    from app import copista_adapter as adapter
    from copisteria import write
    local = adapter._has_local_left_connector
    voices = write._voices

    def split_voice(events,*args,**kwargs):
        separate_rests(events)
        return voices(events,*args,**kwargs)

    def connected(a, b, levels, mask, spacing):
        return local(a, b, levels, mask, spacing) or (
            levels is not None and connector(levels, a.y1, b.y0))
    try:
        if join:
            adapter._has_local_left_connector = connected
        if rests:
            write._voices = split_voice
        yield
    finally:
        adapter._has_local_left_connector = local
        write._voices = voices


def serve():
    # This interpreter never receives the library, source PDF, recording or API settings.
    sys.addaudithook(block_network)
    os.environ.update(HF_HUB_OFFLINE='1', YOLO_OFFLINE='true', OMP_NUM_THREADS='5',
                      COPISTERIA_DETECTOR='28m', CUDA_VISIBLE_DEVICES='')
    for name, expected in WEIGHTS.items():
        with (MODELS / name).open('rb') as model:
            if hashlib.file_digest(model, 'sha256').hexdigest() != expected:
                raise ValueError(f'本地识谱权重校验失败 {name}')
    sys.path.insert(0, str(HOME))
    import psutil
    import torch
    from app.copista_adapter import CopistaOptions, run_copista_job, _get_evidence_model
    from app.musicxml_merger import merge_musicxml_pages
    from app import score_text_ocr
    from rapidocr_onnxruntime import RapidOCR
    torch.set_num_threads(min(5, os.cpu_count() or 1))
    score_text_ocr._RAPID_OCR = RapidOCR(intra_op_num_threads=2, inter_op_num_threads=1)
    _get_evidence_model()
    respond({'ready': True})
    process = psutil.Process()
    for line in sys.stdin:
        try:
            job = json.loads(line)
            start = time.monotonic()
            if 'image' in job:
                opts = CopistaOptions(detector='28m', enable_text_ocr=True, force_split_grand_staves=True)
                # We classify pages separately. A skipped music page must never silently disappear.
                with retry_options(job.get('join', False),job.get('rests',False)):
                    run_copista_job([Path(job['image'])], Path(job['output']), opts, only_pages={1})
            else:
                merge_musicxml_pages([Path(p) for p in job['pages']], Path(job['output']),
                    page_alignments={int(k): v for k, v in job['slots'].items()},
                    template_page_no=job['template'], keep_page_breaks=True,
                    keep_page_time_markers=True, classify_text_styles=True)
            mem = process.memory_info()
            respond({'seconds': round(time.monotonic() - start, 3),
                     'peak_mb': round(getattr(mem, 'peak_wset', mem.rss) / 1048576, 1)})
        except Exception as exc:
            traceback.print_exc()
            respond({'error': str(exc)[:500] or type(exc).__name__})


def respond(result):
    print(json.dumps(result), file=sys.__stdout__, flush=True)


if __name__ == '__main__':
    with contextlib.redirect_stdout(sys.stderr):
        try:
            serve()
        except Exception as error:
            respond({'error': str(error)})
            raise
