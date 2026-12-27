"""Offline library and opt-in network jobs. No OMR, tagging, or player control."""
from pathlib import Path
import copy
import hashlib
import json
import os
import shutil
import time
from urllib.error import HTTPError, URLError
from .storage import read, write, digest
from .score_library import Library, lease, filename, record_ref
from . import acquisition_sources as sources
from . import dialogs, imslp_browser, imslp_editions

MAX_PDF=512*1024*1024
RESERVE=500*1024*1024


def documents_folder():
    if os.name=='nt':
        import ctypes
        buffer=ctypes.create_unicode_buffer(32768)
        if ctypes.windll.shell32.SHGetFolderPathW(None,5,None,0,buffer)==0:return Path(buffer.value)
    return Path.home()/'Documents'


def setup(lib):
    import tkinter as tk
    from tkinter import filedialog, messagebox, ttk
    current=lib.load()['settings'] or {'directory':str(documents_folder()/'RhinE 总谱')}
    win=dialogs.window('总谱 · 存储位置与自动识谱')
    frame=ttk.Frame(win,padding=20);frame.pack(fill='both',expand=True)
    ttk.Label(frame,text='存储位置',font=(dialogs.CJK,12,'bold')).grid(row=0,column=0,columnspan=3,sticky='w',pady=8)
    directory=tk.StringVar(value=current['directory'])
    ttk.Entry(frame,textvariable=directory,width=55).grid(row=1,column=0,columnspan=2,sticky='ew',padx=(0,8))
    def browse():
        value=filedialog.askdirectory(parent=win,title='选择总谱目录',initialdir=directory.get())
        if value:directory.set(value)
    ttk.Button(frame,text='选择目录',command=browse).grid(row=1,column=2)
    ttk.Label(frame,text='更改目录只影响新下载的总谱。').grid(row=2,column=0,columnspan=3,sticky='w',pady=(5,15))
    auto=tk.BooleanVar(value=current.get('auto_recognize',False))
    ttk.Checkbutton(frame,text='导入或下载后，自动批量识谱',variable=auto).grid(row=3,column=0,columnspan=3,sticky='w')
    ttk.Label(frame,text='在本机后台处理，不影响阅读。可在「更多 → 识谱任务」查看进度或暂停。',wraplength=520).grid(row=4,column=0,columnspan=3,sticky='w',pady=(4,16))
    ttk.Label(frame,text='默认从 IMSLP 获取完整总谱',font=(dialogs.CJK,10,'bold')).grid(row=5,column=0,columnspan=3,sticky='w')
    ttk.Label(frame,text='如需验证，RhinE 会打开内置窗口。完成后自动继续整批下载，并尽量复用验证。\n未找到合适的 PDF 时，再查找其他公开来源。不会上传音频。',wraplength=520).grid(row=6,column=0,columnspan=3,sticky='w',pady=12)
    result=[]
    def save():
        try:
            target=Path(directory.get()).expanduser()
            if not target.is_absolute():raise ValueError('请选择绝对目录路径')
            target.mkdir(parents=True,exist_ok=True)
            probe=target/('.rhine-write-'+str(os.getpid()));probe.write_bytes(b'check');probe.unlink()
            value={'directory':str(target.resolve()),
                   'auto_recognize':auto.get(),'cache_limit':current.get('cache_limit',2*1024**3)}
            lib.mutate(lambda s:s.update(settings=value));result.append(value);win.destroy()
        except Exception as error:messagebox.showerror('设置未保存',str(error),parent=win)
    ttk.Button(frame,text='保存',command=save).grid(row=7,column=1,sticky='e')
    ttk.Button(frame,text='取消',command=win.destroy).grid(row=7,column=2)
    win.deiconify();win.mainloop();return result[0] if result else None


def pdf_info(path):
    import pypdfium2 as pdfium
    path=Path(path)
    with path.open('rb') as f:
        if b'%PDF-' not in f.read(1024):raise ValueError('下载结果不是 PDF（可能是网站提示页）')
        f.seek(max(0,path.stat().st_size-4096))
        if b'%%EOF' not in f.read():raise ValueError('PDF 文件不完整')
    with pdfium.PdfDocument(path) as pdf:
        count=len(pdf)
        if not 0<count<=2000:raise ValueError('PDF 页数超出支持范围')
        for i in range(count):
            page=pdf[i]
            if min(page.get_size())<=0:raise ValueError('PDF 页面无效')
            page.close()
        page=pdf[0];bitmap=page.render(scale=min(120/page.get_width(),160/page.get_height()));bitmap.close();page.close()
    return {'hash':digest(path),'pages':count,'bytes':path.stat().st_size}


def space(path, extra=0):
    if shutil.disk_usage(path).free < RESERVE+extra:raise ValueError('磁盘空间不足，需额外保留至少 500 MiB')


def download(candidate, directory, task, save, notify, cancel):
    """Validated resume: never append without matching server validator and Content-Range."""
    partial=Path(directory)/'.rhine-partial';partial.mkdir(parents=True,exist_ok=True)
    target=partial/(task['id']+'.part');meta=partial/(task['id']+'.json')
    for attempt in range(3):
        if cancel():raise InterruptedError('已暂停下载，点击继续下载恢复')
        headers={};offset=0;prior=read(meta) if meta.exists() else {}
        if target.exists() and prior.get('url')==candidate['pdf_url'] and prior.get('validator'):
            offset=target.stat().st_size
            if offset:headers={'Range':f'bytes={offset}-','If-Range':prior['validator']}
        try:
            with sources.connect(candidate['pdf_url'],headers,catalogue_pdf=bool(candidate.get('source_sha1'))) as response:
                mime=response.headers.get('Content-Type','').split(';')[0].strip().lower()
                if mime and mime not in ['application/pdf','application/octet-stream','binary/octet-stream']:
                    raise ValueError('来源返回的不是 PDF 文件，请前往官网')
                validator=response.headers.get('ETag') or response.headers.get('Last-Modified')
                if validator and validator.startswith('W/'):validator=response.headers.get('Last-Modified')
                if response.status==206:
                    import re
                    match=re.fullmatch(r'bytes (\d+)-(\d+)/(\d+)',response.headers.get('Content-Range',''))
                    if not offset or not match or int(match[1])!=offset or validator!=prior.get('validator'):
                        raise ValueError('续传标识不一致，请重新获取版本')
                    total=int(match[3])
                elif response.status==200:
                    offset=0;size=response.headers.get('Content-Length');total=int(size) if size and size.isdigit() else None
                else:raise ValueError('服务器未返回完整文件')
                if total and total>MAX_PDF:raise ValueError('单文件超过 512 MiB，请前往官网获取')
                space(partial,max(0,(total or 0)-offset))
                write(meta,{'url':candidate['pdf_url'],'validator':validator,'total':total})
                task.update(status='downloading',received=offset,total=total,message='正在下载');save(task)
                with target.open('ab' if offset else 'wb') as stream:
                    while True:
                        if cancel():raise InterruptedError('已暂停下载，点击继续下载恢复')
                        chunk=response.read(128*1024)
                        if not chunk:break
                        if task['received']+len(chunk)>MAX_PDF:raise ValueError('单文件超过 512 MiB，请前往官网获取')
                        space(partial,len(chunk));stream.write(chunk);task['received']+=len(chunk)
                        notify('获取总谱',copy.deepcopy(task),0)
                    stream.flush();os.fsync(stream.fileno())
                if total is not None and task['received']!=total:raise URLError('下载中断，文件长度不完整')
            if candidate.get('sha256') or candidate.get('source_sha1'):
                # A changed remote file must never become a new edition or a resumable prefix.
                if candidate.get('source_sha1'):
                    with target.open('rb') as stream:
                        valid=hashlib.file_digest(stream,'sha1').hexdigest()==candidate['source_sha1']
                else:
                    valid=digest(target)==candidate['sha256']
                if target.stat().st_size!=candidate['bytes'] or not valid:
                    meta.unlink(missing_ok=True)
                    raise ValueError('来源文件与已核对版本不符，已停止入库，请核对版本')
            info=pdf_info(target)
            if ((candidate.get('sha256') or candidate.get('source_sha1')) and
                    (info['pages']<12 or (candidate.get('pages') and info['pages']!=candidate['pages']))):
                meta.unlink(missing_ok=True)
                raise ValueError('总谱页数与已核对版本不符，已停止入库')
            return target,info
        except HTTPError as error:
            if error.code not in [429,500,502,503,504] or attempt==2:raise
            value=error.headers.get('Retry-After','')
            if value and (not value.isdigit() or int(value)>30):raise ValueError('来源要求稍后重试，任务已保留') from error
            delay=max(2**attempt,int(value or 0))
        except (URLError,TimeoutError,ConnectionError) as error:
            if attempt==2:raise
            delay=2**attempt
        task['message']='网络暂时中断，准备重试';save(task)
        end=time.monotonic()+delay
        while time.monotonic()<end:
            if cancel():raise InterruptedError('已暂停下载')
            time.sleep(.2)


def receive_imslp(browser,edition,task,lib,notify,stopped):
    def progress(message,received):
        # The work page rounds file sizes. Do not report more than 100 percent on that estimate.
        task.update(status='downloading',message=message,received=received,total=max(edition['bytes'],received))
        if not received:lib.save_task(task)
        notify('获取总谱',copy.deepcopy(task),0)
    path=browser.receive(edition,progress,stopped)
    if stopped():raise InterruptedError()
    info=pdf_info(path)
    if info['pages']!=edition['pages']:
        raise ValueError('官网 PDF 页数与所选版本不符，未入库，请核对版本')
    return path,info


def install(lib,task,path,info,edition,managed):
    existing=lib.load()['assets'].get(info['hash'])
    if existing and Path(existing['path']).is_file() and digest(existing['path'])==info['hash']:
        asset=copy.deepcopy(existing)
    else:
        target=Path(path)
        if managed:
            settings=lib.load()['settings']
            if not settings:raise ValueError('请先设置总谱目录')
            base=Path(settings['directory']).resolve(strict=True)
            folder=base/filename(task['work']['composer'])/filename(task['work']['title'])
            folder.mkdir(parents=True,exist_ok=True)
            target=folder/(filename(edition.get('title','总谱'))+'__'+filename(edition.get('id','本地'))+'_'+info['hash'][:12]+'.pdf')
            if not target.resolve().is_relative_to(base):raise ValueError('总谱目录无效')
            if target.exists() and digest(target)!=info['hash']:raise ValueError('目标路径存在不同文件，未覆盖')
            if not target.exists():
                space(folder,info['bytes']);temp=target.with_suffix('.copying')
                shutil.copyfile(path,temp)
                if digest(temp)!=info['hash']:raise IOError('入库复制校验失败')
                os.replace(temp,target)
        asset={**info,'path':str(target),'managed':managed,'library_root':str(base) if managed else None,'edition':copy.deepcopy(edition),'downloaded_at':time.time(),'work_key':task['work']['key']}
    lib.register(task,asset)
    # Delete only this job's verified partial, never the user's imported original.
    part=Path(path)
    if part.parent.name=='.rhine-partial' and part.name==task['id']+'.part':
        part.unlink(missing_ok=True);part.with_suffix('.json').unlink(missing_ok=True)
    return asset


def attach(lib,task,notify,cancel):
    from .document import prepare
    from .worker import execute
    asset=task['asset']
    if digest(asset['path'])!=asset['hash']:raise ValueError('总谱文件已改变，请重新导入')
    doc=prepare(asset['path'],lib.root,notify,cancel);opened=[];errors=[]
    for item in task['records']:
        if cancel():raise InterruptedError('已暂停关联，文件已保留')
        try:
            result=execute(lib.root,{'action':'open','document_id':doc['fingerprint'],'recording':item['recording']},notify,cancel)
            link={'workspace':result['workspace'],'identity':item['recording']['identity']}
            if item.get('section'):link['preview']=True
            else:execute(lib.root,{'action':'bind','workspace':result['workspace']},notify,cancel)
            opened.append(link)
        except Exception as error:errors.append(str(error))
    if opened and task['status']=='existing':
        def remember(state):
            if asset['hash'] in state['assets']:
                for row in opened:
                    if not row.get('preview'):state['recordings'][row['identity']]=asset['hash']
        lib.mutate(remember)
    task.update(status='ready' if not errors else 'failed',message='已完成 · '+str(len(opened))+' 条录音关联'+('；'+errors[0] if errors else ''),opened=opened)
    lib.save_task(task);return task


def import_task(lib, task, notify,cancel, pdf=None, copy_to_library=False):
    if pdf is None:
        from tkinter import filedialog,messagebox
        win=dialogs.window()
        try:
            pdf=filedialog.askopenfilename(parent=win,title='导入已下载的总谱',filetypes=[('PDF 总谱','*.pdf')])
            if not pdf:return task
            c=next((c for c in task['candidates'] if c['id']==task.get('selected')),None)
            if not messagebox.askyesno('确认作品与版本',task['work']['composer']+'\n'+task['work']['title']+'\n'+(c['title'] if c else '用户选择版本')+'\n\n'+str(pdf)+'\n\n请确认文件确实对应此作品及所需编制。\n确认后关联到本任务的录音，不表示已与录音同步。',parent=win):return task
            answer=messagebox.askyesnocancel('加入集中总谱库','是否复制到集中总谱库？\n“是”：复制并校验；“否”：继续引用原位置。\n原文件不会移动或删除。',parent=win)
            if answer is None:return task
            copy_to_library=answer
        finally:win.destroy()
    info=pdf_info(pdf)
    edition=next((copy.deepcopy(c) for c in task['candidates'] if c['id']==task.get('selected')),{'id':'local','title':Path(pdf).stem,'source':'本地','license':'用户提供，未审核'})
    edition.update(imported=True,rights_note='由用户确认并导入；未自动审核浏览器下载文件')
    install(lib,task,pdf,info,edition,copy_to_library)
    return attach(lib,task,notify,cancel)


def run_batch(lib,settings,browser,ids,notify,cancel):
    (lib.base/'pause').unlink(missing_ok=True)
    stopped=lambda:cancel() or (lib.base/'pause').exists()
    ids=list(dict.fromkeys(ids));tasks=[lib.task(i) for i in ids]
    browser.cancel=stopped
    browser.progress=lambda message,_:notify(message,{},0)
    for task in tasks:
        if task['status'] not in ('existing','ready'):task.update(status='queued',message='等待下载');lib.save_task(task)
    for task in tasks:
        if stopped():break
        try:
            if task.get('lookup_pending'):
                group={k:task[k] for k in ('records','work')}
                resumed=lib.search_group(group,cancel=stopped,resume=True,browser=browser)
                task.clear()
                task.update(resumed)
                if task['status'] not in ('available','existing','ready'):
                    notify('查找 IMSLP 总谱',copy.deepcopy(task),0)
                    continue
            if task.get('asset') and Path(task['asset']['path']).is_file():attach(lib,task,notify,stopped)
            else:
                candidate=next((c for c in task['candidates'] if c['id']==task['selected']),None)
                if not candidate or candidate['access']!='automatic':raise ValueError('此版本需在官网获取')
                if not settings:raise ValueError('请先设置总谱存储位置')
                via_browser=candidate['id'].startswith('imslp:file:')
                if via_browser:
                    fresh=imslp_editions.revalidate(task['work'],candidate,browser)
                elif candidate['id'].startswith(('archive:','commons:')):
                    from .public_catalog import revalidate
                    fresh=revalidate(task['work'],candidate['id'])
                    if any(fresh[k]!=candidate.get(k) for k in ('source_sha1','bytes','pages','pdf_url','license')):
                        raise ValueError('公开总谱版本发生变化，请刷新后再下载')
                else:
                    fresh=sources.detail(candidate['id'])
                if fresh.get('sha256') and (task['work'].get('public_id')!=fresh['id'] or candidate.get('sha256')!=fresh['sha256']):
                    raise ValueError('总谱匹配或版本已变化，请重新查找')
                if fresh['access']!='automatic':raise ValueError('版本许可或获取方式已改变，请前往官网')
                for k in ('composer','title','catalogue','instrumentation','partial','arrangement'):
                    if fresh[k]!=candidate[k]:raise ValueError('来源版本信息已改变，请刷新并重新确认')
                directory=Path(settings['directory']).resolve(strict=True)
                if via_browser:
                    path,info=receive_imslp(browser,fresh,task,lib,notify,stopped)
                else:
                    path,info=download(fresh,directory,task,lib.save_task,notify,stopped)
                fresh['reason']='用户选择的版本' if task.get('manual') else candidate.get('reason','')
                install(lib,task,path,info,fresh,True);attach(lib,task,notify,stopped)
        except imslp_browser.VerificationRequired:
            task.update(status='verification',message='IMSLP 待验证 · 已保留所选版本',received=0,total=None)
            lib.save_task(task)
        except InterruptedError:
            task.update(status='paused',message='已暂停，点击继续下载');lib.save_task(task);break
        except Exception as error:
            task.update(status='failed',message=str(error));lib.save_task(task)
        notify('获取总谱',copy.deepcopy(task),0)
    for task in tasks:
        if task['status']=='queued':task.update(status='paused',message='已暂停，点击继续下载');lib.save_task(task)
    return {'tasks':[lib.task(i) for i in ids],'prompted':browser.prompted}


def execute(root, request, notify, cancel):
    lib=Library(root);action=request['action'];settings=lib.load()['settings']
    if action=='acquire-state':return {'settings':settings,'tasks':lib.tasks()}
    if action=='acquire-setup':
        if request.get('api') or request.get('matching'):
            from .vision_dialog import configure
            return configure(light=request.get('light') is True,matching=request.get('matching') is True)
        return {'settings':setup(lib)}
    if action=='acquire-cache':
        from .document import prune_cache
        result=prune_cache(root,request.get('active'),0)
        return {'message':'已清理 '+str(round(result['removed']/1048576,1))+' MiB 非活跃图像；PDF 原稿保留'}
    if action in ('acquire-copy','acquire-delete'):
        from .storage import within
        doc=read(within(root,'documents/'+request['document_id']+'/document.json'))
        if action=='acquire-copy':
            with lease(lib.base/'network.lock'):
                from .score_library import key
                group=lib.groups([{'recording':request['recording'],'meta':request.get('meta',{})}])[0]
                task={**group,'id':key([group['work']['key'],[request['recording']['identity']]]),'candidates':[]}
                info=pdf_info(doc['source'])
                # An external reference must be promoted to a managed copy, not reused in place.
                previous=lib.load()['assets'].get(info['hash'])
                if previous and not previous['managed']:
                    lib.mutate(lambda s:s['assets'].pop(info['hash'],None))
                try:install(lib,task,doc['source'],info,{'id':'local','title':Path(doc['source']).stem,'source':'本地','license':'用户提供，未审核'},True)
                except Exception:
                    if previous:lib.mutate(lambda s:s['assets'].update({info['hash']:previous}))
                    raise
                attach(lib,task,notify,cancel)
                return {'message':'已复制并校验到集中总谱库；原文件保留','task':task}
        with lease(lib.base/'network.lock'):
            state=lib.load();asset=state['assets'].get(doc['fingerprint'])
            if not asset or not asset['managed']:raise ValueError('这是外部原文件，RhinE 不删除；仅管理集中总谱库中的 PDF')
            path=Path(asset['path']).resolve(strict=True);base=Path(asset['library_root']).resolve(strict=True)
            if not path.is_relative_to(base) or path.suffix.lower()!='.pdf' or digest(path)!=asset['hash']:raise ValueError('总谱文件或目录已改变，未执行删除')
            bindings=read(lib.root/'bindings.json') if (lib.root/'bindings.json').exists() else []
            linked=set(i for i,h in state['recordings'].items() if h==asset['hash'])
            affected=[]
            for b in bindings:
                p=Path(b['workspace']).resolve()
                if p.is_relative_to((lib.root/'workspaces').resolve()) and p.is_file() and read(p)['document_id']==asset['hash']:
                    linked.add(b['identity']);affected.append(b)
            from tkinter import messagebox
            win=dialogs.window()
            try:confirmed=messagebox.askyesno('删除总谱文件',f'{path}\n\n将删除此 PDF，影响 {len(linked)} 条录音关联。\n标注与其他文件不删除。是否继续？',parent=win)
            finally:win.destroy()
            if not confirmed:return {'message':'已取消删除'}
            path.unlink()
            def remove(s):
                s['assets'].pop(asset['hash'],None)
                for field in ('recordings','works'):
                    s[field]={k:v for k,v in s[field].items() if v!=asset['hash']}
            lib.mutate(remove);write(lib.root/'bindings.json',[b for b in bindings if b not in affected])
            for task in lib.tasks():
                if task.get('asset',{}).get('hash')==asset['hash']:
                    task.pop('asset',None);task.pop('opened',None);task.update(status='failed',message='总谱文件已由用户删除');lib.save_task(task)
            return {'message':'已删除总谱文件及 '+str(len(linked))+' 条关联','deleted':True}
    if action=='acquire-pause':
        (lib.base/'pause').write_text('pause');return {'paused':True}
    if action=='acquire-search':
        from . import disc_notes, match_assist
        with lease(lib.base/'network.lock'), imslp_browser.Session(
                lib.root,settings['directory'] if settings else lib.base,request.get('allow_prompt',True)) as browser:
            browser.cancel=cancel
            browser.progress=lambda message,_:notify(message,{},0)
            session=None
            error=''
            if request.get('assist') is True:
                try:session=match_assist.open_session()
                except (ValueError,OSError,KeyError,TypeError):
                    error='API 配置不可用，已使用本地识别'
            reader=disc_notes.Reader(lib.base,session,cancel,notify)
            groups=lib.groups(request['records'],reader);tasks=[]
            for i,group in enumerate(groups):
                if cancel():raise InterruptedError('已取消查找，完成的结果已保留')
                previous=lib.task(request['versions_for']) if request.get('versions_for') else None
                task=lib.search_group(group,request.get('refresh',False),cancel,
                                      quick=request.get('quick',False),browser=browser)
                if previous and previous['id']==task['id'] and previous.get('asset'):
                    # Browsing other editions leaves both the current file and recording links intact.
                    previous['candidates']=task['candidates']
                    previous['selected']=previous['asset']['edition'].get('id')
                    task=previous
                    lib.save_task(task)
                tasks.append(task)
                if task['status']=='existing' and not previous:
                    try:
                        attach(lib,task,notify,cancel)
                        if task['status']=='ready':task.update(status='existing',message='已复用本地总谱 · '+str(len(task['opened']))+' 条录音关联');lib.save_task(task)
                    except Exception as error:
                        task.update(status='failed',message='本地总谱不可用：'+str(error));lib.save_task(task)
                notify('查找总谱',{'tasks':tasks,'done':i+1,'count':len(groups)},0)
            # A verification during discovery may be valid only while this WebView is alive.
            # Preserve it for the transfer, but never start a transfer from a version preview.
            transfers=[]
            if browser.catalog_active and request.get('auto_download') and not request.get('versions_for'):
                ids=[t['id'] for t in tasks if t['status']=='available']
                if ids:
                    transfers=run_batch(lib,settings,browser,ids,notify,cancel)['tasks']
                    results={t['id']:t for t in transfers}
                    tasks=[results.get(t['id'],t) for t in tasks]
            return {'tasks':tasks,'track_count':len(request['records']),'prompted':browser.prompted,
                    'transferred':[t['id'] for t in transfers if t['status']=='ready'],
                    'matching':session.stats() if session else {'error':error}}
    if action=='acquire-query':
        task=lib.task(request['id']);meta=request['meta']
        if not isinstance(meta,dict) or not meta.get('composer') or not meta.get('work'):raise ValueError('请填写作曲家与作品')
        def aliases(state):
            for r in task['records']:state['aliases'][record_ref(r)]=copy.deepcopy(meta)
        lib.mutate(aliases)
        return execute(root,{'action':'acquire-search','records':task['records'],'refresh':True},notify,cancel)
    if action=='acquire-select':
        with lease(lib.base/'network.lock'):
            task=lib.task(request['id'])
            if request['candidate']=='imslp:search':
                if request.get('resolve') in ('composer','search'):
                    # Explicit escape routes never wait on another metadata request.
                    base=sources.handoff(task['work'])
                    for c in task['candidates']:
                        if c['id']=='imslp:search':
                            for field in ('composer_url','search_url'):c.setdefault(field,base.get(field))
                else:lib.resolve_handoffs(task,False,cancel,request.get('resolve')=='api')
            c=next((c for c in task['candidates'] if c['id']==request['candidate']),None)
            if not c:raise ValueError('版本已改变，请重新查找')
            if request.get('preview'):
                lib.save_task(task);return task
            task.update(selected=c['id'],manual=True,status='available' if c['access']=='automatic' else 'website',message='已选择版本 · '+c['title'])
            task.pop('asset',None);task.pop('opened',None)
            lib.save_task(task);return task
    if action=='acquire-import':
        if 'pdf' in request:
            # A direct local import references the selected file without moving or copying it.
            from .score_library import key
            group=lib.groups([request['record']])[0]
            task={**group,'id':key([group['work']['key'],[request['record']['recording']['identity']]]),'candidates':[]}
            return import_task(lib,task,notify,cancel,pdf=request['pdf'])
        with lease(lib.base/'network.lock'):return import_task(lib,lib.task(request['id']),notify,cancel)
    if action=='acquire-open':return attach(lib,lib.task(request['id']),notify,cancel)
    if action=='acquire-run':
        with lease(lib.base/'network.lock'), imslp_browser.Session(
                lib.root,settings['directory'] if settings else lib.base,request.get('allow_prompt',True)) as browser:
            return run_batch(lib,settings,browser,request['ids'],notify,cancel)
    raise ValueError('未知总谱获取操作')
