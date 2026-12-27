"""Fetch a pinned local-only subset of NoteLens. Never invoked by the player."""
import argparse
import concurrent.futures
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import urllib.request

from score_reader.notelens import HOME, MODELS, PYTHON, RUNTIME, WEIGHTS

TREE = '8f654f752fa00c1aca104ced2c64a5c77a2e0026'
MANIFEST = 'e1ee4c37819472b9036ac40e3887a90f7f61b8bac2382dcf7970cadbbc73fdbd'
REVISION = '44464d11234a22ba23634ec8eb1e31e3b012021a'
REPO = '2033672081-glitch/NoteLens'
MODULES = {'__init__', 'copista_adapter', 'weights_manager', 'musicxml_merger', 'part_mapper',
           'percussion_decoder', 'score_text_ocr', 'score_roster', 'paths', 'instrument_detector',
           'image_preprocess', 'music_instruments', 'music_techniques', 'music_terminology',
           'gm_instruments', 'i18n', 'step2_local_roster', 'step2_offline_mapper', 'pdf_utils',
           'llm_client', 'llm_config'}


def source_file(item):
    name = item['path']
    return item['type'] == 'blob' and (
        name in ('LICENSE', 'README_ZH.md', 'requirements.txt', 'vendor/copisteria/LICENSE',
                 'vendor/copisteria/models/yolo_v7_taxonomy.json',
                 'app/locales/instruments.json', 'app/step4_omr/__init__.py', 'app/step4_omr/schema.py')
        or name.startswith('vendor/copisteria/src/copisteria/') and name.endswith(('.py', '.json'))
        or name in {'app/' + stem + '.py' for stem in MODULES})


def fetch(item):
    name, size = item['path'], item['size']
    dest = (HOME / name).resolve()
    if not dest.is_relative_to(HOME.resolve()):
        raise ValueError(name)
    def verified(data):
        return len(data) == size and hashlib.sha1(b'blob %d\0' % size + data).hexdigest() == item['sha']
    if dest.exists():
        if not verified(dest.read_bytes()):
            raise ValueError(f'Local file changed: {name}')
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(4):
        try:
            with urllib.request.urlopen(f'https://raw.githubusercontent.com/{REPO}/v1.0.4/{name}', timeout=50) as response:
                data = response.read(size + 1)
            if not verified(data):
                raise ValueError('Git blob mismatch')
            with dest.open('xb') as f:
                f.write(data)
            print(name, flush=True)
            return
        except (OSError, ValueError) as e:
            if attempt == 3:
                raise RuntimeError(f'{name}: {e}') from e
            time.sleep(1 + attempt)


def sources():
    RUNTIME.mkdir(parents=True, exist_ok=True)
    index = RUNTIME / 'nl-release-tree.json'
    if not index.exists():
        with urllib.request.urlopen(f'https://api.github.com/repos/{REPO}/git/trees/v1.0.4?recursive=1', timeout=60) as r:
            data = r.read()
        if json.loads(data)['sha'] != TREE:
            raise ValueError('Unexpected release tree')
        index.write_bytes(data)
    tree = json.loads(index.read_bytes())
    if tree['sha'] != TREE or tree['truncated']:
        raise ValueError('Incomplete or unexpected release')
    files = sorted(filter(source_file, tree['tree']), key=lambda f: (f['path'] != 'app/weights_manager.py', -f['size']))
    manifest = sorted((f['path'], f['size'], f['sha']) for f in files)
    if hashlib.sha256(json.dumps(manifest).encode()).hexdigest() != MANIFEST:
        raise ValueError('Unexpected file manifest')
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(fetch, files))
    print(f'{len(files)} NoteLens source files verified in {HOME}')


def weights(mirror):
    for name, expected in WEIGHTS.items():
        target = MODELS / name
        if target.exists():
            with target.open('rb') as f:
                if hashlib.file_digest(f, 'sha256').hexdigest() != expected:
                    raise ValueError(f'Local weights changed: {target}')
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        url = f'https://{mirror}/kobimusic/copista-28m/resolve/{REVISION}/{name}'
        print(f'Downloading {name}', flush=True)
        with tempfile.TemporaryDirectory(dir=target.parent) as td:
            tmp = Path(td) / 'model'
            with urllib.request.urlopen(url, timeout=360) as response, tmp.open('wb') as f:
                while data := response.read(1024 * 1024):
                    f.write(data)
                    if f.tell() > 120_000_000:
                        raise ValueError('Unexpected model size')
            with tmp.open('rb') as f:
                if hashlib.file_digest(f, 'sha256').hexdigest() != expected:
                    raise ValueError(f'Model checksum mismatch: {name}')
            tmp.rename(target)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mirror', choices=['huggingface.co', 'hf-mirror.com'], default='huggingface.co')
    parser.add_argument('--verify', action='store_true', help='verify an existing installation offline')
    parser.add_argument('--reader',action='store_true',help='include MusicXML validation for the packaged reader')
    args = parser.parse_args()
    if not args.verify:
        if sys.version_info[:2] != (3, 12):
            parser.error('Run with Python 3.12')
        if not PYTHON.exists():
            subprocess.run([sys.executable, '-m', 'venv', RUNTIME / 'notelens-py312'], check=True)
        base=Path(__file__).resolve().parent
        deps=[base/'requirements-notelens.txt']
        if args.reader:
            deps.extend([base/'requirements.txt',base/'score_reader/requirements.txt'])
        subprocess.run([PYTHON,'-m','pip','install',*[arg for dep in deps for arg in ('-r',dep)]],check=True)
    else:
        def offline(*args, **kwargs):
            raise RuntimeError('Missing local file in offline verification')
        urllib.request.urlopen = offline
    sources()
    weights(args.mirror)
    subprocess.run([PYTHON, '-m', 'pip', 'check'], check=True)
    if args.reader:
        subprocess.run([PYTHON,'-c','import tkinter, pypdfium2, music21, scipy, soundfile, torch, cv2, onnxruntime'],check=True)
        (RUNTIME/'notelens-py312'/'reader-ready').write_text('1',encoding='ascii')
    print('Verified NoteLens v1.0.4 and Copista-28m')
