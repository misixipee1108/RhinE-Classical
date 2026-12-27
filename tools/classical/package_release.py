"""Build the Windows x64 JSplitter distribution from the clean RhinE base and tracked sources."""
from argparse import ArgumentParser
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
import time
import zipfile

TOOLS=Path(__file__).resolve().parent
ROOT=TOOLS.parents[1]
THEME=ROOT/'theme'
VERSION=(THEME/'VERSION').read_text('utf-8-sig').strip()
if not re.fullmatch(r'\d+\.\d+\.\d+',VERSION):
    raise ValueError('Expected a stable theme version in theme/VERSION')
RELEASE='RhinE-Classical-'+VERSION
BROWSER=('RhinE.ScoreBrowser.exe','Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll',
         'WebView2Loader.dll','LICENSE.txt')
EXCLUDE={'__pycache__','test','tests','site-packages','idlelib','turtledemo','ensurepip','venv'}
SECRET=re.compile(rb'sk-[a-z0-9_-]{24,}')


def private_data(raw):
    lower=raw.lower()
    if SECRET.search(lower):
        return True
    for root in (ROOT,Path.home()):
        for path in (str(root),root.as_posix(),json.dumps(str(root),ensure_ascii=False)[1:-1]):
            if path.encode('utf-8').lower() in lower:
                return True
    return False


def files(folder,skip=()):
    for path in sorted(folder.rglob('*')):
        if set(path.relative_to(folder).parts)&set(skip):continue
        if path.is_symlink() or path.is_junction():raise ValueError(f'Linked entry: {path}')
        if path.is_file() and path.suffix not in ('.pyc','.pyo'):yield path


def strip_export_notes(data):
    """Drop text chunks such as Blender's local file name. Preserve IDAT and colour data."""
    pos=8
    chunks=[data[:pos]]
    while pos<len(data):
        end=pos+12+int.from_bytes(data[pos:pos+4],'big')
        if data[pos+4:pos+8] not in (b'tEXt',b'zTXt',b'iTXt'):
            chunks.append(data[pos:end])
        pos=end
    return b''.join(chunks)


def theme_files(tracked):
    manifests=[]
    changed={}
    for item in sorted(tracked):
        if not item:continue
        if item.startswith('tools/'):
            if item.endswith(('.py','/requirements.txt','/runtime-lock.json')):
                yield 'reader/'+(ROOT/item).relative_to(TOOLS).as_posix(),ROOT/item
            continue
        name=item[6:]
        if name.startswith('assets/classical/timelines/') and not name.endswith('/test-events.json'):
            continue
        if name.startswith('assets/orchestra-25d/architecture-overscan-'):
            continue  # The renderer uses architecture/overscan-*.png.
        path=ROOT/item
        if name.endswith('/manifest.json'):
            manifests.append((name,path))
        elif name.endswith('.png'):
            raw=path.read_bytes()
            clean=strip_export_notes(raw)
            if len(clean)!=len(raw):
                changed[sha256(raw).hexdigest()]=(sha256(clean).hexdigest(),len(clean))
            yield name,clean
        else:
            yield name,path
    def update(row):
        if isinstance(row,list):
            for obj in row:update(obj)
        elif isinstance(row,dict):
            if row.get('sha256') in changed:
                row['sha256'],length=changed[row['sha256']]
                if 'bytes' in row:row['bytes']=length
            for obj in row.values():update(obj)
    for name,path in manifests:
        obj=json.loads(path.read_bytes())
        update(obj)
        yield name,json.dumps(obj,ensure_ascii=False,separators=(',',':')).encode()


def inputs(base,python,packages):
    if (base/'VERSION').read_text('utf-8-sig').strip()!='1.9.1':
        raise ValueError('Expected the original RhinE 1.9.1 theme directory')
    # Never copy a player Profile, working tree, venv or runtime directory wholesale.
    for folder in ('columns','assets/fonts','assets/render','assets/intro','assets/tags'):
        for path in files(base/folder):
            if path.suffix.lower() not in {'.ttf','.fcl','.jpg','.png','.json','.txt'}:
                raise ValueError(f'Unexpected resource {path}')
            yield path.relative_to(base).as_posix(),path
    yield 'tools/fonts.ps1',base/'tools/fonts.ps1'
    yield 'README.md',ROOT/'docs/CLASSICAL_INSTALL.md'
    yield 'LICENSE',ROOT/'LICENSE'
    for item in ('VERSION','install.cmd','install.ps1','uninstall.cmd','uninstall.ps1','tools/classical.ps1'):
        yield item,THEME/item
    tracked=subprocess.check_output(['git','-c',f'safe.directory={ROOT.as_posix()}','ls-files','-z',
                                     'theme/js','theme/tokens','theme/assets/classical','theme/assets/orchestra-25d',
                                     'theme/assets/grain-*.png','tools/classical/score_reader'],cwd=ROOT)
    yield from theme_files(tracked.decode().split('\0'))
    yield 'assets/classical/timelines/recordings.json',b'{"schema_version":1,"recordings":[]}\n'
    for item in ('setup_notelens.py','requirements-notelens.txt','requirements.txt','parse_score.py','align_score.py',
                 'install-recognition.cmd'):
        yield 'reader/'+item,TOOLS/item
    for name in BROWSER:
        yield 'reader/runtime/score-browser/'+name,TOOLS/'runtime/score-browser'/name
    for name in ('python.exe','python3.dll','python314.dll','vcruntime140.dll','vcruntime140_1.dll','LICENSE.txt'):
        yield 'reader/python/'+name,python/name
    for folder in ('Lib','DLLs','tcl/tcl8','tcl/tcl8.6','tcl/tk8.6'):
        for path in files(python/folder,EXCLUDE):
            if folder=='DLLs' and (path.suffix not in ('.pyd','.dll') or path.name.startswith('_test')):continue
            if folder=='Lib' and path.suffix not in ('.py','.txt','.pem','.pickle','.cfg'):continue
            yield 'reader/python/'+path.relative_to(python).as_posix(),path
    yield 'reader/python/python314._pth',b'.\nDLLs\nLib\nLib/site-packages\n'
    for folder in ('PIL','pypdfium2','pypdfium2_raw','pypdfium2_cfg','pillow-13.0.0.dist-info','pypdfium2-5.14.0.dist-info'):
        source=packages/folder
        if not source.is_dir():raise FileNotFoundError(source)
        for path in files(source,{'__pycache__'}):
            if folder.endswith('.dist-info') and 'licenses' not in path.relative_to(source).parts:continue
            yield 'reader/python/Lib/site-packages/'+path.relative_to(packages).as_posix(),path


def build(base,python,packages,out):
    # All entries belong to the same source revision, even when built again later.
    revision,epoch=subprocess.check_output(
        ['git','-c',f'safe.directory={ROOT.as_posix()}','log','-1','--format=%H %ct'],
        cwd=ROOT,text=True).split()
    stamp=time.gmtime(int(epoch))[:6]
    out.mkdir(parents=True,exist_ok=True)
    dest=out/(RELEASE+'.zip')
    manifest={}
    with zipfile.ZipFile(dest.with_suffix('.partial'),'w',compression=zipfile.ZIP_DEFLATED,compresslevel=4) as z:
        z.comment=revision.encode('ascii')
        def add(name,raw):
            info=zipfile.ZipInfo(RELEASE+'/'+name,stamp)
            compression=zipfile.ZIP_STORED if name.endswith(('.jpg','.png')) else zipfile.ZIP_DEFLATED
            z.writestr(info,raw,compress_type=compression,compresslevel=4)

        for name,path in inputs(base,python,packages):
            if name in manifest or any(k in name for k in ('..','\\',':','.dpapi','.venv','__pycache__')):
                raise ValueError(name)
            raw=path if isinstance(path,bytes) else path.read_bytes()
            if not name.startswith('reader/python/') and private_data(raw):
                raise ValueError(f'Private data in {name}')
            if name.startswith('js/') and name.endswith('.js') and any(c>127 for c in raw) and not raw.startswith(b'\xef\xbb\xbf'):
                raise ValueError(f'JSplitter needs UTF-8 BOM for {name}')
            if name.endswith(('.cmd','.ps1')):
                raw=raw.replace(b'\r\n',b'\n').replace(b'\n',b'\r\n')
                if name.endswith('.ps1') and not raw.startswith(b'\xef\xbb\xbf'):raw=b'\xef\xbb\xbf'+raw
            manifest[name]=sha256(raw).hexdigest()
            add(name,raw)
        add('manifest.json',json.dumps(manifest,sort_keys=True,indent=1))
    dest.with_suffix('.partial').replace(dest)
    with dest.open('rb') as stream:
        from hashlib import file_digest
        digest=file_digest(stream,'sha256').hexdigest()
    dest.with_suffix('.zip.sha256').write_text(digest+'  '+dest.name+'\n',encoding='ascii')
    print(f'{dest}   {len(manifest)} files   {dest.stat().st_size/1024**2:.1f} MiB\nSHA256 {digest}')


if __name__=='__main__':
    p=ArgumentParser(description=__doc__)
    p.add_argument('--base',type=Path,default=ROOT.parent/'RhinE/theme')
    p.add_argument('--python',type=Path,default=Path(sys.base_prefix))
    p.add_argument('--packages',type=Path,default=TOOLS/'.venv/Lib/site-packages')
    p.add_argument('--out',type=Path,default=ROOT/'dist')
    args=p.parse_args()
    build(args.base,args.python,args.packages,args.out)
