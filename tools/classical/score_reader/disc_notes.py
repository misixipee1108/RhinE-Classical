"""Read album-local track lists. Never follow a FILE reference in a cue sheet."""
import io
import os
from pathlib import Path
import re
import subprocess
import tempfile
import unicodedata

from . import acquisition_sources as sources, match_assist, public_scores, score_metadata as tags

_AUDIO={'.flac','.wav','.ape','.wv','.m4a','.mp3','.dsf','.aiff','.alac','.tta','.ogg','.wma'}
_TEXT={'.cue','.txt','.nfo','.m3u','.m3u8','.log'}
_IMAGES={'.jpg','.jpeg','.png','.tiff','.tif','.webp','.bmp'}
_BOOKLET=re.compile(r'booklet|track.?list|tracks|inlay|back|rear|cover|sleeve|scan|artwork|曲目|曲单|曲單|封底|封面|内页|內頁|说明|說明|目录|目錄',re.I)
_DISC=re.compile(r'(?:^|[\s._-])(?:cd|disc|disk|cdimage|image|整[轨軌]|整碟)[ ._-]*(\d{0,2})(?![a-z\d])',re.I)
_TRACK=re.compile(r'^\s*(?:track|音轨|曲目)?\s*[\[(【]?\s*(\d{1,2})(?:[.)\]】、:：\s_-]+)(.+)$',re.I)


def number(value):
    m=re.match(r'\s*0*(\d{1,2})(?!\d)',str(value or ''))
    return int(m[1]) if m else 0


def decode(data):
    for codec in ('utf-8-sig','utf-16' if data.startswith((b'\xff\xfe',b'\xfe\xff')) else 'gb18030','cp1252'):
        try:return data.decode(codec)
        except UnicodeError:pass
    return ''


def cue_tracks(text,path,track,paired=False):
    album={};rows=[];file=None;entry=None
    for line in text.splitlines():
        m=re.match(r'^\s*(?:REM\s+)?(FILE|TRACK|TITLE|PERFORMER|COMPOSER)\s+(.+?)\s*$',line,re.I)
        if not m:continue
        k,value=m[1].lower(),m[2]
        if k=='file':
            file=Path(value.rsplit(' ',1)[0].strip('"').replace('\\','/')).stem.casefold()
            entry=None
        elif k=='track':
            entry={'track':number(value),'file':file}
            if entry['track'] and 'audio' in value.lower():rows.append(entry)
        else:
            (entry if entry is not None else album)[k]=value.strip('"')
    files={r['file'] for r in rows if r['file']}
    if files:
        matching=[r for r in rows if r['file']==path.stem.casefold()]
        if matching:rows=matching
        elif len(files)>1 or not paired:return []
    heading=author=''
    for r in rows:
        r['album']=album.get('title','')
        r['artist']=r.pop('performer',album.get('performer',''))
        r.setdefault('composer',album.get('composer',''))
        title=r.get('title','')
        names=tags.composers(title)
        if len(names)==1:
            who=tags.display(next(iter(names)))
            if who!=author:heading=''
            author=who
        heading=tags.work_phrase(title) or heading
        if heading:r['work']=heading
        if author and not r['composer']:r['composer']=author
        r.pop('file')
    return rows


def text_tracks(text,disc=0):
    rows={};heading='';composer='';side=0
    for raw in text.splitlines():
        line=unicodedata.normalize('NFKC',raw).strip()
        if not line or len(line)>350 or match_assist.PRIVATE.search(line):continue
        label=re.fullmatch(r'(?:CD|DISC|DISK)\s*0*(\d{1,2})\s*[:.-]?',line,re.I)
        if label:
            side=int(label[1]);heading=composer=''
            continue
        if side and disc and side!=disc:continue
        if line.startswith('#EXTINF:'):line=f'{len(rows)+1}. '+line.partition(',')[2]
        line=re.sub(r'\s+[\[(]?\d{1,2}:\d\d(?:[.:]\d+)?[\])]?\s*$','',line)
        item=_TRACK.match(line)
        title=item[2].strip() if item else line
        author=tags.composers(title)
        work=tags.work_phrase(title)
        if len(author)==1:
            name=tags.display(next(iter(author)))
            if composer!=name:heading=''
            composer=name
        if work:heading=work
        if item:
            n=int(item[1])
            if not n:continue
            if n in rows:return []  # repeated track numbering on different discs
            rows[n]={'track':n,'title':title,'work':heading,'composer':composer}
    return list(rows.values())


# The worker runs in the background. Windows OCR is optional, no language packs are installed here.
_OCR=r"""
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1' } | Select-Object -First 1
function Wait-RhineOperation($op,$type) {
    $task=$asTask.MakeGenericMethod($type).Invoke($null,@($op))
    $task.GetAwaiter().GetResult()
}
$engine=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]::TryCreateFromUserProfileLanguages()
if(!$engine){exit 1}
$fileType=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$file=Wait-RhineOperation ($fileType::GetFileFromPathAsync($env:RHINE_PAGE)) $fileType
$stream=Wait-RhineOperation ($file.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType,Windows.Storage.Streams,ContentType=WindowsRuntime])
$decoderType=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$decoder=Wait-RhineOperation ($decoderType::CreateAsync($stream)) $decoderType
$bitmap=Wait-RhineOperation ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime])
$result=Wait-RhineOperation ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime])
foreach($line in $result.Lines){Write-Output $line.Text}
"""


def local_ocr(raw):
    if os.name!='nt':return ''
    exe=Path(os.environ['SystemRoot'])/'System32/WindowsPowerShell/v1.0/powershell.exe'
    with tempfile.TemporaryDirectory() as d:
        page=Path(d)/'page.png'
        page.write_bytes(raw)
        try:
            result=subprocess.run([str(exe),'-NoProfile','-NonInteractive','-Command',_OCR],
                                  env=dict(os.environ,RHINE_PAGE=str(page)),capture_output=True,
                                  creationflags=subprocess.CREATE_NO_WINDOW,timeout=30)
        except (OSError,subprocess.TimeoutExpired):return ''
        if result.returncode:return ''
        text=result.stdout.decode('utf-8',errors='replace').replace('\\/','/')
        # OCR often interchanges lowercase l and uppercase I, or o and zero inside words.
        text=re.sub(r'(?<=[a-z])I(?=[a-z])','l',text)
        return re.sub(r'(?<=[A-Za-z])0(?=[a-z])','o',text)


def image_bytes(image):
    from PIL import ImageOps
    image.thumbnail((2000,2000))
    img=ImageOps.exif_transpose(image).convert('RGB')
    img.info.clear()
    buffer=io.BytesIO()
    img.save(buffer,format='PNG')
    return buffer.getvalue()


def booklet(path):
    """Return text and a bounded set of raster pages, never source documents."""
    from PIL import Image
    if path.suffix.lower()!='.pdf':
        with Image.open(path) as img:
            if img.width*img.height>40_000_000:return '',[]
            return '',[image_bytes(img)]
    import pypdfium2 as pdfium
    lines=[];pictures=[]
    with pdfium.PdfDocument(path) as pdf:
        for i in dict.fromkeys([*range(min(6,len(pdf))),*range(max(0,len(pdf)-2),len(pdf))]):
            page=pdf[i]
            try:
                text=page.get_textpage()
                line=text.get_text_bounded().strip()
                text.close()
                if line:lines.append(line)
                if len(line)<40 and len(pictures)<3:
                    bitmap=page.render(scale=1800/max(page.get_size()))
                    pictures.append(image_bytes(bitmap.to_pil()))
                    bitmap.close()
            finally:page.close()
    return '\n'.join(lines),pictures


def nearby(folder):
    files=[];audio=0
    for f in folder.iterdir():
        if f.is_symlink():continue
        if f.suffix.lower() in _AUDIO:audio+=1
        elif f.suffix.lower() in _TEXT|_IMAGES|{'.pdf'} and f.is_file():files.append(f)
        elif _BOOKLET.search(f.name) and f.is_dir() and not f.is_junction():
            files.extend(p for p in f.iterdir() if p.suffix.lower() in _IMAGES|{'.pdf'} and p.is_file() and not p.is_symlink())
    def priority(f):
        ext=f.suffix.lower()
        return (0 if ext=='.cue' else 1 if ext in _TEXT else 2 if ext=='.pdf' else 3,
                0 if re.search(r'back|track|封底|曲目',f.stem,re.I) else 1,f.name.casefold())
    return audio,sorted(files,key=priority)


class Reader:
    """One per explicit acquisition. Reuse scans across tracks from the same disc."""
    def __init__(self,base,session=None,cancel=lambda:False,notify=lambda *args:None):
        self.base=base
        self.session=session
        self.cancel=cancel
        self.notify=notify
        self.dirs={}
        self.pages={}
        self.ocr={}
        self.results={}

    def check(self):
        if self.cancel():raise InterruptedError('已取消曲目识别')

    def read(self,path):
        if path not in self.pages:
            try:
                text=path.suffix.lower() in _TEXT
                if path.stat().st_size>(1024**2 if text else 48*1024**2):return '',[]
                if text:page=decode(path.read_bytes()),[]
                else:
                    self.notify('正在读取 CD 说明页',0,0)
                    page=booklet(path)
                self.pages[path]=page
            except Exception:
                # A broken or password-protected booklet must not block the next album.
                self.pages[path]=('',[])
        return self.pages[path]

    def cue(self,text,path,meta,track,paired):
        rows=cue_tracks(text,path,track,paired)
        if not self.session or not rows:return rows,'CUE'
        if all(sources.work({**meta,**{k:v for k,v in r.items() if v}})['certain'] for r in rows):
            return rows,'CUE'
        # Only extracted credits and track titles go to the API. FILE, REM and
        # INDEX lines can contain paths, ripping notes or unnecessary timings.
        listing='\n'.join(f"{r['track']:02d}. "+' '.join(r.get(k,'') for k in ('composer','artist','title')) for r in rows)
        context={'album':rows[0].get('album') or meta.get('album'),'composer':meta.get('composer')}
        self.notify('正在匹配 CUE 曲目',0,0)
        found=match_assist.ask(self.session,self.base,context,disc=True,text=listing)
        if found and {r['track'] for r in found}=={r['track'] for r in rows}:return found,'API 曲目单'
        return rows,'CUE'

    def notes(self,path,meta,track,disc,whole):
        if meta.get('cuesheet'):
            cue,origin=self.cue(meta['cuesheet'],path,meta,track,True)
            if cue:return cue,'内嵌 '+origin
        if path.parent not in self.dirs:
            try:self.dirs[path.parent]=nearby(path.parent)
            except OSError:self.dirs[path.parent]=(0,[])
        audio,files=self.dirs[path.parent]
        # A single unlabelled tracklist belongs to this disc only within its album folder.
        candidates=[]
        for f in files:
            name=f.stem.casefold()
            side=_DISC.search(name)
            if side and side[1] and disc and int(side[1])!=disc:continue
            exact=name==path.stem.casefold() or name==path.parent.name.casefold()
            relevant=exact or f.parent!=path.parent or _BOOKLET.search(name) or side
            if not relevant and f.suffix.lower()!='.cue':continue
            if f.suffix.lower()=='.cue' and not exact and not track and audio>1:continue
            if f.suffix.lower() not in _TEXT and not (exact or track or whole and audio==1):continue
            candidates.append(f)
        for f in candidates[:12]:
            self.check()
            text,pics=self.read(f)
            if f.suffix.lower()=='.cue':
                cue,origin=self.cue(text,path,meta,track,f.stem.casefold()==path.stem.casefold())
                if cue and (whole or f.stem.casefold()==path.stem.casefold() or any(r['track']==track for r in cue)):
                    return cue,origin
                continue
            key=(f,disc)
            if key not in self.results:
                rows=text_tracks(text,disc)
                origin='曲目单'
                if pics and not (self.session and self.session.allow_images):
                    for i,raw in enumerate(pics):
                        self.check()
                        if (f,i) not in self.ocr:self.ocr[f,i]=local_ocr(raw)
                        text+='\n'+self.ocr[f,i]
                    rows=text_tracks(text,disc)
                    origin='本地 OCR'
                if self.session and (pics or not rows or not all(sources.work(r)['certain'] for r in rows)):
                    self.notify('正在识别 CD 曲目单',0,0)
                    context={k:meta.get(k,'') for k in ('album','composer','discnumber','albumartist')}
                    found=match_assist.ask(self.session,self.base,context,disc=True,text=text,images=pics)
                    if found and {r['track'] for r in rows}<={r['track'] for r in found}:
                        rows,origin=found,'API 曲目单'
                if pics and not rows and self.session and self.session.allow_images:
                    rows=text_tracks('\n'.join(local_ocr(raw) for raw in pics),disc)
                    origin='本地 OCR'
                self.results[key]=rows,origin
            rows,origin=self.results[key]
            if rows and whole and (audio==1 or f.stem.casefold()==path.stem.casefold()):return rows,origin
            for row in rows:
                if row['track']==track:return [row],origin
        return [],''

    def expand(self,item):
        """Return (metadata, track, origin) tuples. A split track never inherits the whole disc."""
        self.check()
        r=item['recording']
        meta=item.get('meta',{})
        path=Path(r['path'])
        original=sources.work(meta)
        marker=_DISC.search(path.stem)
        disc=number(meta.get('discnumber')) or (int(marker[1]) if marker and marker[1] else 0)
        track=number(meta.get('tracknumber')) or int(r.get('subsong',0)) or number(path.stem)
        whole=not r.get('subsong') and (bool(meta.get('cuesheet')) or bool(marker) or r['duration']>=1200)
        if whole or not original['certain']:
            rows,origin=self.notes(path,meta,track,disc,whole)
            if rows:
                full=not r.get('subsong') and (whole or not track and 'CUE' in origin)
                target=rows if full else [row for row in rows if row['track']==track]
                expanded=[]
                for row in target:
                    m={**meta,**{k:v for k,v in row.items() if k in ('composer','title','work','album','artist') and v}}
                    m.pop('cuesheet',None)
                    if full and len(target)>1:
                        if not row.get('work'):m.pop('work',None)
                        m.pop('movement',None)
                        m.pop('opus',None)
                    elif meta.get('composer') and row.get('composer'):
                        m['composer']=meta['composer']
                    m['tracknumber']=str(row['track'])
                    if not original['certain'] and meta.get('title') and not full:
                        # Do not silently replace a known work number with the one from a different disc.
                        old=public_scores.symphony(meta)[0]
                        new=public_scores.symphony(m)[0]
                        if old and new and old!=new:continue
                    expanded.append((m,row['track'] if len(target)>1 else None,origin))
                if expanded:return expanded
        if self.session and not original['certain'] and not re.search('冲突|改编|多位',original['problem']):
            self.notify('正在用 API 匹配作品',0,0)
            result=match_assist.ask(self.session,self.base,meta)
            if result:
                guess=result[0]
                m={**meta,'composer':meta.get('composer') or guess['composer'],'work':guess['work']}
                candidate=sources.work(m)
                clues=' '.join(str(meta.get(k,'') or '') for k in
                               ('work','title','movement','album','subtitle','grouping','artist','albumartist','opus','hints'))
                # A model cannot supply a missing number just by recognizing a common tempo marking.
                numbers=set(re.findall(r'\d+',clues))
                required=set(re.findall(r'\d+',guess['work']))
                if candidate['certain'] and required<=numbers and (not original['canonical_composer'] or
                                            original['canonical_composer']==candidate['canonical_composer']):
                    return [(m,None,'API 标签')]
        return [(meta,None,'')]
