"""Explicit batch conversion of immutable score-library PDFs. Never writes reader or playback data."""
import os
from pathlib import Path
import re
import tempfile
import time
import uuid
import xml.etree.ElementTree as ET

from . import movements, notelens, score_audit
from .score_library import Library, key, lease
from .storage import digest, read, within, write

SETTINGS = {'version':notelens.VERSION,'weights':notelens.WEIGHTS,'sizes':[3400,4100],
            'ocr':True,'split_grand':True,'revision':3}
PROFILE = key(SETTINGS)[:14]
ID = re.compile('[0-9a-f]{64}')


def location(root, fingerprint):
    if not ID.fullmatch(fingerprint):
        raise ValueError('总谱指纹不正确')
    return within(root, f'conversions/{fingerprint}/{PROFILE}')


def render(pdf, n, top, bottom, size):
    import numpy as np
    page = pdf[n-1]
    try:
        w,h = page.get_size()
        bitmap = page.render(scale=size/max(w,h),grayscale=True)
        try:
            y0,y1 = (round(bitmap.height*p/100) for p in (top,bottom))
            image = np.array(bitmap.to_pil())[y0:y1]
            if not image.size:
                raise ValueError('乐章裁切区域为空')
            return image, (y0/bitmap.height,(y1-y0)/bitmap.height)
        finally:
            bitmap.close()
    finally:
        page.close()


def artifact(base, item):
    path = within(base,item['xml'])
    if digest(path)!=item['sha256']:
        raise ValueError('识谱文件已变化，请核对后重新转换')
    return path


def cached_page(base, index):
    if index.is_file():
        try:
            item = read(index)
            xml = artifact(base,item)
            if item.get('layout') and digest(xml.with_suffix('.layout.json'))!=item['layout']:
                return None
            return item
        except (ValueError,OSError,KeyError):
            return None


def process_page(base, pdf, n, top, bottom, engine, notify, pause, force=False):
    from PIL import Image
    folder = within(base,f'pages/p{n}-{top}-{bottom}')
    index = folder/'page.json'
    cached = cached_page(base,index)
    if cached and not force:
        return dict(cached,reused=True)
    attempts, candidates = [], []
    for attempt, size in enumerate(SETTINGS['sizes']):
        if pause():
            raise InterruptedError()
        begin = time.monotonic()
        join = bool(candidates and any(i['code']=='split' for i in candidates[0]['issues']))
        rests = bool(candidates and any(i['code']=='missing_notes' for i in candidates[0]['issues']))
        if join or rests:
            size = SETTINGS['sizes'][0]
        notify(('本机重试' if attempt else '本机识谱')+f' · PDF 第 {n} 页',n,len(pdf))
        dest = folder/uuid.uuid4().hex[:10]
        dest.mkdir(parents=True)
        try:
            pixels,crop = render(pdf,n,top,bottom,size)
            # A fresh path for each attempt is essential: Copista keys detector caches by PNG name.
            with tempfile.TemporaryDirectory(dir=dest) as tmp:
                png = Path(tmp)/'score.png'
                Image.fromarray(pixels).save(png)
                stats = engine.request(image=png,output=dest,join=join,rests=rests)
                detections = next(png.parent.glob('score.dets_*.json'),None)
                heads = read(detections) if detections else []
            xml = dest/'page_001.musicxml'
            layout = xml.with_suffix('.layout.json')
            info = score_audit.audit(xml,n,pixels,crop,heads)
            info.update(xml=xml.relative_to(base).as_posix(),sha256=digest(xml),
                        layout=digest(layout) if layout.is_file() else '',attempt=attempt+1)
            candidates.append(info)
            attempts.append({**stats,'size':size,'join':join,'separate_rests':rests,'xml':info['xml'],'bars':info['bars'],
                             'parts':len(info['parts']),'issues':info['issues']})
        except InterruptedError:
            raise
        except Exception as exc:
            attempts.append({'size':size,'error':str(exc)[:500]})
        attempts[-1]['wall_seconds'] = round(time.monotonic()-begin,3)
        if candidates and not candidates[-1]['issues'] and any(
                score_audit.family(p['name']) for p in candidates[-1]['parts']):
            break
    if not candidates:
        write(folder/'failure.json',attempts)
        raise ValueError(f"第 {n} 页识别失败，{attempts[-1]['error']}")
    best = min(candidates, key=score_audit.rank)
    if cached and score_audit.rank(cached)<score_audit.rank(best):
        return dict(cached,reused=True)
    if len(candidates)==2 and candidates[0]['bars']!=candidates[1]['bars'] and not any(
            i['code']=='split' for i in candidates[0]['issues']):
        best['issues'].append({'page':n,'code':'unstable','reason':'重试前后小节数不同，请核对小节线'})
    best.update(attempts=attempts,reused=False)
    write(index,best)
    return best


def validate_musicxml(path, bars):
    """Use exactly the existing parser and written-order check, without audio or DTW."""
    from .sync import symbolic
    _, performed, printed = symbolic(path)
    if len(performed)!=bars or printed!=bars or any(o['printed_index']!=i for i,o in enumerate(performed)):
        raise ValueError('演奏顺序与书面小节不一致')
    return printed


def merge(base, fingerprint, number, segment, pages, engine, notify, boundaries=None, session=None):
    start = time.monotonic()
    variant = key([session.url,session.model])[:10] if session else 'local'
    folder = within(base,'movements/'+key(segment)[:12]+'/'+variant)
    index = folder/'latest.json'
    source_key = key([number,segment,boundaries,variant,'merge-2',
                      [[p['page'],p['sha256'],p['layout'],p['issues'],p.get('visual')] for p in pages]])
    if index.exists():
        previous = read(index)
        if previous['source_key']==source_key:
            try:
                artifact(base,previous)
                if digest(within(base,previous['report']))==previous['report_hash']:
                    return dict(previous,reused=True,number=number)
            except (ValueError,OSError):
                pass
    dest = folder/uuid.uuid4().hex[:10]
    dest.mkdir(parents=True)
    paths = [artifact(base,p) for p in pages]
    issues = [i for p in pages for i in p['issues']]
    for page in pages:
        if any('error' in a for a in page['attempts']):
            issues.append({'page':page['page'],'code':'retry_error','reason':'一次识谱未成功，已保留另一次结果'})
    for p,q in zip(pages,pages[1:]):
        if p['sha256']==q['sha256']:
            issues.append({'page':q['page'],'code':'duplicate','reason':'相邻页识谱完全相同，核对重页或漏页'})
    if any(i['code']=='counts' for i in issues):
        raise ValueError('各声部小节数不一致，未合并，逐页结果已保留')
    template, slots, doubts = score_audit.assignments(pages)
    issues.extend(doubts)
    notify(f'合并第 {number} 乐章',0,1)
    output = dest/'movement.musicxml'
    stats = engine.request(pages=paths,output=output,template=template,slots=slots)
    if session:
        from .vision_assist import apply_labels
        apply_labels(output,pages[template-1])
    geometry, changes = score_audit.verify_merge(pages,paths,slots,output)
    issues.extend(changes)
    count = sum(p['bars'] for p in pages)
    notify(f'核对第 {number} 乐章的演奏顺序',0,1)
    try:
        validate_musicxml(output,count)
    except Exception as exc:
        issues.append({'page':segment[0],'code':'parser','reason':f'对齐预检未通过，{str(exc)[:200]}'})
    issues.sort(key=lambda i:(i['page'],i.get('bar',0)))
    for box in geometry:
        box['recognized'] = not boundaries and not issues and len(geometry)==count
    report = dest/'report.json'
    summary = {'source_key':source_key,'number':number,'range':segment,'bars':count,
               'parts':len(pages[template-1]['parts']),'positions':len(geometry),'issues':len(issues),
               'problem_pages':len(set(i['page'] for i in issues)),
               'xml':output.relative_to(base).as_posix(),'sha256':digest(output),
               'report':report.relative_to(base).as_posix(),'reused':False,
               'merge_seconds':stats['seconds'],'check_seconds':round(time.monotonic()-start,3),
               'page_seconds':round(sum(a['wall_seconds'] for p in pages for a in p['attempts']),3),
               'retry_pages':sum(len(p['attempts'])>1 for p in pages),
               'retry_selected':sum(p['attempt']>1 for p in pages),
               'peak_mb':max([stats['peak_mb']]+[a.get('peak_mb',0) for p in pages for a in p['attempts']])}
    if session:
        summary['vision_model'] = session.model
        summary['visual_checks'] = sum(len(p.get('visual',[])) for p in pages)
    summary['report_hash'] = write(report,{'schema_version':1,'pdf_sha256':fingerprint,'settings':SETTINGS,
        'summary':summary,'template_page':pages[template-1]['page'],'pages':pages,
        'geometry':geometry,'issues':issues,'boundaries':boundaries or [],'published':False})
    write(index,summary)
    return summary


def state(base):
    path = base/'state.json'
    return read(path) if path.exists() else {'status':'pending','movements':[],'message':'等待手动开始'}


def export(base,current):
    """Keep editable exports separate from the verified cache. Never replace a user's edits."""
    import shutil
    dest = within(base,'MusicXML')
    dest.mkdir(exist_ok=True)
    entries = []
    for m in current['movements']:
        a,b,_,_ = m['range']
        status = 'review' if m['issues'] or current['boundaries'] else 'converted'
        mode = 'assisted' if m.get('visual_checks') else 'local'
        title = f"{m['number']:02d}_p{a}-{b}_{mode}_{status}_{m['source_key'][:8]}"
        item = {'range':m['range'],'number':m['number'],'issues':m['issues']}
        for field,ext,checksum in [('xml','.musicxml',m['sha256']),('report','.json',m['report_hash'])]:
            src = within(base,m[field])
            target = within(dest,title+ext)
            if target.exists() and digest(target)!=checksum:
                target = within(dest,title+'_'+uuid.uuid4().hex[:6]+ext)
            if not target.exists():
                tmp = target.with_suffix(ext+'.tmp')
                shutil.copyfile(src,tmp)
                if digest(tmp)!=checksum:
                    raise IOError('导出文件校验失败')
                tmp.rename(target)
            item[field] = target.name
        entries.append(item)
    write(dest/'index.json',{'movements':entries,'boundaries':current['boundaries'],'failures':current['failures']})


def catalogue(root):
    from collections import Counter
    data = Library(root).load()
    recordings = Counter(data['recordings'].values())
    rows = []
    for h,asset in data['assets'].items():
        if not ID.fullmatch(h):
            continue
        base = location(root,h)
        source = Path(asset['path'])
        try:
            current = state(base)
            ranges = movements.ranges_text(current.get('ranges',[]))
            if current['status']=='running':
                # A killed supervisor can leave a checkpoint, never a live OS lock.
                try:
                    with lease(base/'active.lock'):
                        current.update(status='paused',message='上次中断，可继续')
                except ValueError:
                    pass
        except (OSError,ValueError,KeyError):
            current = {'status':'failed','message':'无法读取转换记录','movements':[]}
            ranges = ''
        rows.append({'id':h,'title':(asset.get('edition') or {}).get('title') or source.stem,
                     'file':source.name,'pages':asset.get('pages',0),'recordings':recordings[h],
                     'ranges':ranges,'movements':len(current['movements']),'status':current['status'],
                     'automatic':bool(asset.get('automatic') and current['status']=='pending' and not current.get('manual')),
                     'method':current.get('method',''),'numbers':[m['number'] for m in current['movements']],
                     'issues':current.get('issues',0),'message':current['message'],'path':str(base/'MusicXML')})
    return {'items':sorted(rows,key=lambda r:r['status']=='ready'),'installed':notelens.installed()}


def check_source(asset,h):
    path = Path(asset['path'])
    if asset['hash']!=h or path.suffix.lower()!='.pdf' or not path.is_file() or digest(path)!=h:
        raise ValueError('PDF 已改变或丢失，请重新入库')
    return path


def scan(base,pdf,notify,pause):
    path = base/'discovery.json'
    previous = read(path) if path.exists() else {}
    if previous.get('version')==movements.SCAN_VERSION:
        return previous
    result = movements.discover(pdf,notify,pause)
    write(path,result)
    return result


def movement_hints(root,ids):
    from .follow import movement_number
    hints = {h:{} for h in ids}
    for task in Library(root).tasks():
        h = task.get('asset',{}).get('hash')
        if h not in hints:
            continue
        for record in task.get('records',[]):
            meta = record.get('meta',{})
            n = movement_number(meta)
            if not n:
                continue
            hint = hints[h]
            hint['tracks'] = sorted({*hint.get('tracks',[]),n})
            hint['highest'] = max(n,hint.get('highest',0))
            if re.search(r'\bfinale\b|终乐章',str(meta.get('title',''))+' '+str(meta.get('movement','')),re.I):
                hint['finale'] = n
    return hints


def resolve_ranges(base,pdf,notify,pause,session,hints):
    local = scan(base,pdf,notify,pause)
    cache = base/'chapter-match.json'
    if cache.is_file():
        previous = read(cache)
        if previous.get('version')==local['version'] and previous.get('hints')==hints:
            return previous
    if not session:
        return local
    result = movements.assist(base,pdf,local,session,hints,notify,pause)
    if result is not local:
        write(cache,dict(result,hints=hints))
    return result


def convert(root,h,asset,engine,notify,pause,force=False,session=None,*,chapters=None,hints=None):
    import pypdfium2
    base = location(root,h)
    target = base/'state.json'
    started = time.monotonic()
    current = state(base)
    def save(status,message):
        if session:
            current['batch_vision'] = session.stats()
        current.update(status=status,message=message,seconds=round(time.monotonic()-started,3),
                       startup_seconds=engine.startup)
        write(target,current)
    with lease(base/'active.lock'):
        try:
            path = check_source(asset,h)
            with pypdfium2.PdfDocument(path) as pdf:
                if not 0<len(pdf)<=2000:
                    raise ValueError('总谱页数超出限制')
                method = 'manual'
                numbers = []
                if current.get('manual'):
                    ranges, boundaries = current['ranges'], []
                    numbers = current.get('numbers',[])
                else:
                    hints = hints or {}
                    discovery = resolve_ranges(base,pdf,notify,pause,session or chapters,hints)
                    ranges, boundaries = discovery['ranges'],discovery['issues']
                    method = discovery['method']
                    numbers = discovery.get('numbers',[])
                current = {'ranges':ranges,'numbers':numbers,'method':method,'manual':bool(current.get('manual')),'movements':[],
                           'boundaries':boundaries,'failures':[],'issues':len(boundaries),'reused_pages':0}
                ambiguous = method=='uncertain' and bool(hints and hints.get('highest'))
                if method!='manual' and not numbers and (ambiguous or hints.get('highest',0)>len(ranges)):
                    save('ranges','乐章起始页不确定，请确认范围或使用 API 辅助识谱')
                    return current
                save('running','已确定待处理页段')
                for index, segment in enumerate(ranges):
                    number = numbers[index] if numbers else index+1
                    a,b,t,u = segment
                    pages = []
                    for n in range(a,b+1):
                        if pause():
                            raise InterruptedError()
                        try:
                            row = process_page(base,pdf,n,t if n==a else 0,u if n==b else 100,
                                               engine,notify,pause,force)
                            pages.append(row)
                            current['reused_pages'] += int(row['reused'])
                        except InterruptedError:
                            raise
                        except Exception as exc:
                            current['failures'].append({'page':n,'code':'missing','reason':str(exc)[:300]})
                        save('running',f'第 {number} 乐章 · 第 {n} / {len(pdf)} 页')
                    if len(pages)!=b-a+1:
                        continue  # gaps must not be compressed into a plausible-looking movement
                    if pause():
                        raise InterruptedError()
                    try:
                        if session:
                            session.review(base,pdf,segment,pages,notify,pause)
                            if pause():
                                raise InterruptedError()
                        summary = merge(base,h,number,segment,pages,engine,notify,boundaries,session)
                        current['movements'].append(summary)
                        current['issues'] += summary['issues']
                    except InterruptedError:
                        raise
                    except Exception as exc:
                        current['failures'].append({'page':a,'code':'merge','reason':str(exc)[:300]})
                if digest(path)!=h:
                    raise ValueError('转换期间 PDF 已改变，结果已隔离')
            total = len(current['movements'])
            failed = len(current['failures'])
            if total:
                export(base,current)
            current['issues'] += failed
            if failed:
                save('failed',f'{failed} 处失败 · '+current['failures'][0]['reason'])
            elif current['issues']:
                save('review',f'{total} 个乐章 · {current["issues"]} 处待校对')
            else:
                save('ready',f'{total} 个乐章 · 已导出 MusicXML')
        except InterruptedError:
            save('paused','已暂停，继续时复用完成页')
            raise
        except Exception as exc:
            save('failed',str(exc)[:300])
    return current


def proof(base, source, current, request):
    """Show only a single issue and an original-PDF crop. Approval never publishes a score."""
    import pypdfium2
    from PIL import Image
    issues = [(i,None) for i in current.get('boundaries',[])+current.get('failures',[])]
    for movement in current['movements']:
        path = within(base,movement['report'])
        if digest(path)!=movement['report_hash']:
            raise ValueError('校对报告已改变，请重新转换')
        report = read(path)
        issues.extend((i,report) for i in report['issues'])
    if not issues:
        raise ValueError('暂无识谱疑点')
    marks_path = base/'checks.json'
    checks = read(marks_path) if marks_path.exists() else {}
    ids = [key([i,r['summary']['source_key'] if r else current.get('ranges')]) for i,r in issues]
    index = int(request.get('index',-1))
    if index<0:
        index = next((k for k,v in enumerate(ids) if v not in checks),0)
    index = min(index,len(issues)-1)
    if request['action']=='convert-mark':
        if request.get('token')!=ids[index]:
            raise ValueError('校对内容已更新，请刷新')
        if ids[index] in checks:
            del checks[ids[index]]
        else:
            checks[ids[index]]=time.time()
        write(marks_path,checks)
    issue, report = issues[index]
    n,bar = issue['page'], issue.get('bar')
    description, notes, rect, xml = [], [], None, ''
    if report:
        page = next(p for p in report['pages'] if p['page']==n)
        summary = report['summary']
        xml = str(artifact(base,summary))
        description.append(f"第 {page['first_bar']}–{page['first_bar']+page['bars']-1} 小节 · "
                           f"原页 {len(page['parts'])} 声部 · 合并 {summary['parts']} 声部")
        if bar and 0<bar<=len(page['boxes']) and len(page['boxes'])==page['bars']:
            rect = page['boxes'][bar-1]['rect']
            description.append(f"乐章第 {page['first_bar']+bar-1} 小节 · 页内第 {bar} 小节")
        targets = issue.get('parts') or []
        for check in page.get('visual',[]):
            if check['kind']=='notes' and (not targets or check['part'] in targets):
                notes.append(f"模型计数 · 声部 {check['part']}  "+' '.join('?' if x is None else str(x) for x in check['counts']))
            if check['kind']=='labels' and issue['code'] in ('visual_label','visual_conflict','conflict','unknown'):
                for i,name in enumerate(check['labels'],1):
                    if name and (not targets or i in targets):
                        notes.append(f"模型建议 {i} · {name}")
        if issue['code']=='rests':
            description.append('补休止的目标声部 '+', '.join(map(str,targets)))
        else:
            if targets:
                description.append('原页声部 '+', '.join(map(str,targets)))
            raw = ET.parse(artifact(base,page)).findall('part')
            for i,p in enumerate(page['parts']):
                if targets and i+1 not in targets:
                    continue
                label = f"{i+1} {p.get('local_name',p['name'])} → {page['slots'][i]}"
                if bar and bar<=page['bars']:
                    events = score_audit.pitches(raw[i].findall('measure')[bar-1])
                    result = ' '.join((s or drum or '?')+{'-1':'♭','1':'♯'}.get(a,'')+(octave or '')
                                      for s,a,octave,drum in events)
                    notes.append(label+'  '+(result or '休止 / 无音符'))
                else:
                    notes.append(f"{label} · {p['notes']} 音符")
    with pypdfium2.PdfDocument(source) as pdf:
        pixels,_ = render(pdf,n,0,100,2400)
    image = Image.fromarray(pixels)
    if rect:
        x,y,w,h = rect
        image = image.crop((max(0,int((x-.02)*image.width)),max(0,int((y-.035)*image.height)),
                            min(image.width,int((x+w+.02)*image.width)),min(image.height,int((y+h+.035)*image.height))))
    image.thumbnail((1200,1600))
    dest = within(base,'previews/'+ids[index][:20]+'.png')
    dest.parent.mkdir(exist_ok=True)
    if not dest.exists():
        tmp = dest.with_suffix('.tmp')
        image.save(tmp,format='PNG')
        os.replace(tmp,dest)
    return {'index':index,'count':len(issues),'token':ids[index],'checked':ids[index] in checks,
            'remaining':sum(v not in checks for v in ids),'issue':issue,'description':description,
            'notes':notes,'preview':str(dest),'xml':xml}


def execute(root,request,notify,cancel):
    import pypdfium2
    action = request['action']
    if action=='convert-state':
        return catalogue(root)
    assets = Library(root).load()['assets']
    if action=='convert-run':
        ids = list(dict.fromkeys(request['ids']))
        if not ids or any(h not in assets or not ID.fullmatch(h) for h in ids):
            raise ValueError('请选择已入库的 PDF')
        if not notelens.installed():
            raise ValueError('请先安装独立的 NoteLens 识谱环境')
        pause_file = within(root,'jobs/'+request['job_id']+'.pause')
        pause = lambda: cancel() or pause_file.is_file()
        log = within(root,'conversions/notelens.log')
        with lease(log.with_suffix('.lock')), notelens.Engine(log) as engine:
            session = chapters = None
            hints = movement_hints(root,ids)
            if request.get('automatic') is True and not request.get('assist') and (Library(root).load()['settings'] or {}).get('auto_recognize'):
                from .vision_dialog import chapter_session
                chapters = chapter_session()
            if request.get('assist') is True:
                from .vision_dialog import authorize
                session = authorize(len(ids))
                if session is None:
                    return dict(catalogue(root),cancelled=True)
            for index,h in enumerate(ids,1):
                if pause():
                    break
                def progress(stage,current,total):
                    notify(f'{index}/{len(ids)} · {stage}',current,total)
                try:
                    convert(root,h,assets[h],engine,progress,pause,request.get('force') is True,session,chapters=chapters,hints=hints[h])
                except InterruptedError:
                    break
                except (ValueError,OSError) as exc:
                    with log.open('a',encoding='utf-8') as f:
                        print(h,exc,file=f)
        used = session or chapters
        return dict(catalogue(root),paused=pause(),vision=used.stats() if used else None)
    h = request['id']
    if h not in assets:
        raise ValueError('总谱已不在库中')
    base = location(root,h)
    with lease(base/'active.lock'):
        source = check_source(assets[h],h)
        current = state(base)
        if action in ('convert-scan','convert-ranges'):
            with pypdfium2.PdfDocument(source) as pdf:
                if not 0<len(pdf)<=2000:
                    raise ValueError('总谱页数超出限制')
                discovery = scan(base,pdf,notify,cancel)
                if action=='convert-scan':
                    if request.get('preview'):
                        initial = current.get('ranges') or discovery['ranges']
                        numbers = current.get('numbers') or [1]
                        from .dialogs import range_dialog
                        hint = movement_hints(root,[h])[h]
                        finale = hint.get('finale') if discovery['method']=='uncertain' else None
                        choice = range_dialog(pdf,initial,discovery['ranges'],numbers[0],
                                              discovery['candidates'],request.get('light') is True,finale)
                        return {'choice':choice}
                    return {'ranges':movements.ranges_text(current.get('ranges') or discovery['ranges']),
                            'automatic':movements.ranges_text(discovery['ranges']),'issues':discovery['issues']}
                spec = request['ranges'].strip()
                ranges = movements.parse_ranges(spec,len(pdf)) if spec else discovery['ranges']
                start = request.get('start',1)
                if type(start)!=int or not 1<=start<=99:
                    raise ValueError('乐章编号超出范围')
                write(base/'state.json',{'ranges':ranges,'manual':bool(spec),'status':'pending','movements':[],
                     'numbers':list(range(start,start+len(ranges))) if spec else [],
                     'message':'已调整页段，等待手动转换','issues':0})
                return catalogue(root)
        if action in ('convert-detail','convert-mark'):
            return proof(base,source,current,request)
        raise ValueError('未知转换操作')
