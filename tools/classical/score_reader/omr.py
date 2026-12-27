"""Audiveris adapter. Partial recognition is visible but never treated as a valid score."""
import os
import re
import subprocess
import time
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path


def xml(raw):
    if b'<!ENTITY' in raw.upper().replace(b'\0', b''):
        raise ValueError('不支持 XML 实体声明')
    return ET.fromstring(raw)


def geometry(path, page_map=None):
    measures, issues = [], []
    with zipfile.ZipFile(path) as archive:
        if sum(x.file_size for x in archive.infolist()) > 512 * 1024 * 1024:
            raise ValueError('识谱工程解压后过大')
        book = xml(archive.read('book.xml'))
        for stub in book.findall('sheet'):
            sheet = int(stub.get('number'))
            name = f'sheet#{sheet}/sheet#{sheet}.xml'
            if name not in archive.namelist():
                continue
            page = page_map[sheet-1] if page_map else sheet
            root = xml(archive.read(name))
            picture = root.find('picture')
            width, height = float(picture.get('width')), float(picture.get('height'))
            complete = 'PAGE' in (stub.findtext('steps') or '').split()
            if not complete:
                issues.append({'id': f'page-{page}', 'page': page, 'kind': 'recognition', 'message': '此页识谱未完成，请校正识谱工程后重试'})
            for system in root.findall('.//system'):
                points = system.findall('./part/staff/lines/line/point')
                if not points:
                    continue
                top, bottom = min(float(p.get('y')) for p in points), max(float(p.get('y')) for p in points)
                for stack in system.findall('stack'):
                    left, right = float(stack.get('left')), float(stack.get('right'))
                    if not 0 <= left < right <= width or not 0 <= top < bottom <= height:
                        issues.append({'page': page, 'kind': 'geometry', 'message': '识别区域超出页面'})
                        continue
                    sid, mid = system.get('id'), stack.get('id')
                    if stack.get('abnormal') == 'true':
                        issues.append({'page':page,'measure_id':f'p{page}-s{sid}-m{mid}',
                                       'kind':'rhythm','message':'此小节识别节奏异常，请校正识谱工程'})
                    measures.append({'id': f'p{page}-s{sid}-m{mid}', 'page': page, 'system': sid,
                                     'label': mid, 'rect': [left/width, top/height, (right-left)/width, (bottom-top)/height],
                                     'recognized': complete and stack.get('abnormal') != 'true',
                                     'omr_duration': stack.get('duration')})
    return measures, issues


def recognize(executable, pdf, pages, output, cancel=lambda: False, notify=lambda *args: None, tessdata=None):
    executable = Path(executable).resolve(strict=True)
    output = Path(output).resolve()
    output.mkdir(parents=True, exist_ok=True)
    args = [str(executable), '-batch', '-transcribe', '-export', '-save', '-swap', '-sheets',
            *map(str, pages), '-output', str(output), '--', str(Path(pdf).resolve())]
    environment = os.environ.copy()
    if tessdata:
        environment['TESSDATA_PREFIX'] = str(Path(tessdata).resolve())
    flags = (subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS) if os.name == 'nt' else 0
    start = time.monotonic()
    with (output / 'audiveris.log').open('wb') as log:
        process = subprocess.Popen(args, stdout=log, stderr=subprocess.STDOUT, env=environment, creationflags=flags)
        try:
            while process.poll() is None:
                if cancel():
                    raise InterruptedError('已取消识谱')
                if time.monotonic()-start > 7200:
                    raise TimeoutError('识谱超过两小时，请缩小页码范围后重试')
                notify('识别乐谱', 0, len(pages))
                time.sleep(.25)
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
    projects = sorted(output.glob('*.omr'))
    exports = sorted(output.glob('*.mxl'))
    return {'exit_code': process.returncode, 'seconds': time.monotonic()-start,
            'project': str(projects[0]) if len(projects)==1 else None,
            'musicxml': str(exports[0]) if len(exports)==1 else None,
            'log': str(output / 'audiveris.log')}
