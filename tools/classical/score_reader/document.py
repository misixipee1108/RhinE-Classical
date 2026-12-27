"""PDFium is called serially in a separate process. No PDF is ever written."""
from pathlib import Path
import os
import pypdfium2 as pdfium
from .storage import digest, read, write


def prepare(pdf_path, root, notify=lambda *args: None, cancelled=lambda: False):
    source = Path(pdf_path).resolve(strict=True)
    if source.suffix.lower() != '.pdf':
        raise ValueError('请选择 PDF 总谱')
    key = digest(source)
    directory = Path(root) / 'documents' / key
    directory.mkdir(parents=True, exist_ok=True)
    index = directory / 'document.json'
    if index.exists():
        doc = read(index)
        if doc.get('fingerprint') != key:
            raise ValueError('谱面缓存指纹无效')
        if doc.get('source') != str(source):
            doc['source'] = str(source)
            write(index, doc)
        return doc
    with pdfium.PdfDocument(source) as pdf:
        if not 0 < len(pdf) <= 2000:
            raise ValueError('PDF 页数超出支持范围')
        doc = {'schema_version': 1, 'fingerprint': key, 'source': str(source), 'pages': []}
        for i in range(len(pdf)):
            if cancelled():
                raise InterruptedError('已取消准备页面')
            page = pdf[i]
            width, height = page.get_size()
            # All overlays use normalized top-left coordinates on this visible, rotated crop.
            item = {'number': i + 1, 'width': width, 'height': height,
                    'rotation': page.get_rotation(), 'crop_box': list(page.get_cropbox()),
                    'media_box': list(page.get_mediabox()), 'thumbnail': f'thumb-{i+1}.png'}
            if i == 0 and not (directory / item['thumbnail']).exists():
                bitmap = page.render(scale=min(320 / width, 440 / height))
                save_bitmap(bitmap, directory / item['thumbnail'])
                bitmap.close()
            page.close()
            doc['pages'].append(item)
            notify('准备页面', i + 1, len(pdf))
        write(index, doc)
    return doc


def render(document, root, page_numbers, width=1800, cancelled=lambda: False):
    if digest(document['source']) != document['fingerprint']:
        raise ValueError('原 PDF 已改变，请重新导入')
    thumbnail = int(width) == 320
    width = 320 if thumbnail else min(3600, max(600, int(width)))
    directory = Path(root) / 'documents' / document['fingerprint']
    images = []
    with pdfium.PdfDocument(document['source']) as pdf:
        for number in page_numbers:
            if cancelled():
                raise InterruptedError('已取消页面渲染')
            if not isinstance(number, int) or not 1 <= number <= len(pdf):
                raise ValueError('页码无效')
            target = directory / (f'thumb-{number}.png' if thumbnail else f'page-{number}-{width}.png')
            if not target.exists():
                page = pdf[number - 1]
                bitmap = page.render(scale=min(width / page.get_width(), (440 if thumbnail else 6000) / page.get_height()))
                save_bitmap(bitmap, target)
                bitmap.close()
                page.close()
            images.append({'page': number, 'width': width, 'path': str(target)})
            os.utime(target,None)  # Cache usage is recorded by jobs, never paint.
    prune_cache(root,document['fingerprint'])
    return images


def prune_cache(root, active=None, limit=2*1024**3):
    import re
    import time
    base=(Path(root)/'documents').resolve();files=[];total=0
    for path in base.glob('*/*.png'):
        if path.is_symlink() or not path.resolve().is_relative_to(base) or not re.fullmatch(r'(?:page-\d+-\d+|thumb-\d+)\.png',path.name):continue
        stat=path.stat();total+=stat.st_size;files.append((stat.st_mtime,path,stat.st_size))
    removed=0
    for used,path,size in sorted(files):
        if total<=limit:break
        # Do not evict visible documents or pages being produced by another worker.
        if path.parent.name==active or time.time()-used<60:continue
        try:path.unlink();total-=size;removed+=size
        except OSError:pass
    return {'removed':removed,'remaining':total}


def save_bitmap(bitmap, target):
    # A cancellation can leave a temporary image, never a partial cache hit.
    temp = target.with_name(target.name + f'.{os.getpid()}.tmp')
    bitmap.to_pil().save(temp, format='PNG')
    os.replace(temp, target)
