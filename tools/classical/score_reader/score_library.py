"""Acquisition catalogue; originals are separate from Profile and never cache-evicted."""
from contextlib import contextmanager
from pathlib import Path
import copy
import hashlib
import json
import os
import re
import time
from .storage import read, write, digest, within
from . import acquisition_sources as sources
from . import edition_rank, imslp_browser, imslp_catalog, imslp_editions

CATALOG_VERSION=4


def key(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def record_ref(item):
    identity=item['recording']['identity']
    if not item.get('section'):return identity
    return key(['cd',identity,[track['number'] for track in item['disc_tracks']]])


def split_record(item,reader,aliases):
    """Keep foobar's physical recording intact and scope edition choices to CD tracks."""
    override=aliases.get(record_ref(item))
    if override or not reader or item.get('disc_tracks') or item.get('source'):
        return [dict(item,meta=override or item.get('meta',{}))]
    parts={}
    for meta,n,source in reader.expand(item):
        work=sources.work(meta)
        token=work['key'] if work['certain'] else (work['key'],n)
        row=parts.setdefault(token,{'recording':item['recording'],'meta':meta})
        if source:row['source']=source
        if n:row.setdefault('disc_tracks',[]).append({'number':n,'title':meta.get('title','')})
    numbers=sorted(t['number'] for row in parts.values() for t in row.get('disc_tracks',[]))
    gaps=numbers!=list(range(1,len(numbers)+1))
    if len(parts)>1 or gaps:
        for row in parts.values():
            row['section']=True
            if gaps:row['source']+='（轨号不连续）'
            row['meta']=aliases.get(record_ref(row),row['meta'])
    return list(parts.values())


@contextmanager
def lease(path):
    """Process-owned nonblocking lock, including after abnormal worker termination."""
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    with path.open('a+b') as stream:
        stream.seek(0,2)
        if not stream.tell():stream.write(b'0');stream.flush()
        stream.seek(0)
        try:
            if os.name=='nt':
                import msvcrt
                msvcrt.locking(stream.fileno(),msvcrt.LK_NBLCK,1)
            else:
                import fcntl
                fcntl.flock(stream,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except OSError:raise ValueError('另一个总谱任务正在操作，请稍后重试') from None
        try:yield
        finally:
            stream.seek(0)
            if os.name=='nt':msvcrt.locking(stream.fileno(),msvcrt.LK_UNLCK,1)
            else:fcntl.flock(stream,fcntl.LOCK_UN)


class Library:
    def __init__(self, root):
        self.root=Path(root);self.base=self.root/'acquisition';self.base.mkdir(parents=True,exist_ok=True)

    def load(self):
        path=self.base/'library.json'
        value=read(path) if path.exists() else {'schema_version':1,'settings':None,'assets':{},'recordings':{},'works':{},'aliases':{}}
        if value.get('schema_version')!=1 or any(not isinstance(value.get(k),dict) for k in ('assets','recordings','works','aliases')):
            raise ValueError('总谱库索引损坏，未覆盖原文件')
        if value['settings']:value['settings'].pop('region',None)
        return value

    def mutate(self, fn):
        with lease(self.base/'catalog.lock'):
            data=self.load();result=fn(data);write(self.base/'library.json',data)
            return result

    def tasks(self):
        tasks=sorted([read(p) for p in (self.base/'tasks').glob('*.json')],key=lambda t:t.get('updated',0),reverse=True)
        # A new successful match supersedes old, unresolved per-movement prompts.
        seen=set();result=[]
        for task in tasks:
            ids={record_ref(r) for r in task.get('records',[])}
            if task.get('work',{}).get('certain'):seen.update(ids)
            elif ids and ids<=seen and task.get('status')=='confirm' and not task.get('asset'):continue
            result.append(task)
        return result

    def task(self, task_id):
        if not re.fullmatch('[a-f0-9]{64}',task_id):raise ValueError('任务编号无效')
        return read(self.base/'tasks'/f'{task_id}.json')

    def save_task(self, task):
        task['updated']=time.time();write(self.base/'tasks'/f'{task["id"]}.json',task)

    def resolve_handoffs(self, task, refresh=False, cancel=lambda:False, prefer_api=False):
        from .imslp_catalog import resolve, VERSION
        for i,c in enumerate(task['candidates']):
            if c.get('id')!='imslp:search':continue
            if refresh or prefer_api or c.get('resolver_version')!=VERSION or time.time()-c.get('resolved_at',0)>7*86400:
                task['candidates'][i]=resolve(task['work'],self.base/'imslp',refresh,cancel,prefer_api)
        if task.get('status')=='website':
            c=next((c for c in task['candidates'] if c.get('id')=='imslp:search'),{})
            task['message']=self.missing_score(c)
        return task

    @staticmethod
    def missing_score(link):
        if link.get('link_kind')=='work':
            return '已找到 IMSLP 作品页，暂未找到可确认的完整总谱 PDF，可查看其他版本'
        if link.get('lookup_notes'):
            return 'IMSLP 目录暂未响应，已保存作品信息，可稍后重试'
        return 'IMSLP 和其他公开来源暂未找到匹配的总谱 PDF，可核对作品或导入本地文件'

    def groups(self, records, reader=None):
        from .worker import verify_recording
        state=self.load();groups={}
        if not isinstance(records,list) or not 0<len(records)<=10000:raise ValueError('请选择 1 至 10000 条本地录音')
        for item in records:
            recording=item['recording'];verify_recording(recording)
            for row in split_record(item,reader,state['aliases']):
                w=sources.work(row['meta'])
                if row.get('source'):w['evidence']=[row['source']]
                ref=record_ref(row)
                # Missing identities never merge unrelated tracks, even with identical titles.
                group_key=w['key'] if w['certain'] else key([w['key'],ref])
                group=groups.setdefault(group_key,{'work':w,'records':{}})
                if ref not in group['records']:
                    group['records'][ref]=copy.deepcopy(row)
                    group['records'][ref]['meta'].pop('cuesheet',None)
                    if 'local_names' in group['records'][ref]['meta']:
                        from .score_metadata import composers
                        stored=group['records'][ref]['meta']
                        stored['local_names']=[v for v in stored['local_names'] if composers(v)]
        # Preserve explicit edition choices when the same work already has multiple editions.
        result=[]
        for group in groups.values():
            assigned={state['recordings'].get(ref) for ref in group['records']}
            group['records']=list(group['records'].values())
            assigned.discard(None)
            if len(assigned)<=1:result.append(group);continue
            for asset_id in sorted(assigned)+[None]:
                rows=[r for r in group['records'] if state['recordings'].get(record_ref(r))==asset_id]
                if rows:result.append({'work':copy.deepcopy(group['work']),'records':rows})
        return result

    def local(self, group):
        state=self.load();identities=[record_ref(r) for r in group['records']]
        chosen={state['recordings'][i] for i in identities if i in state['recordings']}
        if len(chosen)>1:return None  # Explicitly different editions stay different.
        asset_id=next(iter(chosen),None)
        if not asset_id and group['work']['certain']:asset_id=state['works'].get(group['work']['key'])
        asset=state['assets'].get(asset_id)
        if asset and Path(asset['path']).is_file():return asset
        # Existing reader bindings stay readable without migration.
        path=self.root/'bindings.json'
        bindings=read(path) if path.exists() else []
        found=[]
        for b in bindings:
            if b['identity'] not in identities:continue
            workspace=Path(b['workspace']).resolve()
            if not workspace.is_relative_to((self.root/'workspaces').resolve()) or not workspace.is_file():continue
            data=read(workspace);doc=read(within(self.root,'documents/'+data['document_id']+'/document.json'))
            if Path(doc['source']).is_file():found.append(doc)
        if found and len({d['fingerprint'] for d in found})==1:
            d=found[0]
            return {'hash':d['fingerprint'],'path':d['source'],'managed':False,'edition':{'title':'用户已有 PDF','source':'本地','license':'用户提供，未审核'},'work_key':group['work']['key']}
        return None

    def editions(self,work,refresh,cancel,browser=None):
        """Keep the work-page link separate from specific files. One unavailable source cannot mask another."""
        from .public_catalog import discover
        rows=[]
        errors=[]
        handoff=sources.handoff(work)
        try:
            folder=self.base/'imslp'
            handoff=imslp_catalog.resolve(work,folder,refresh,cancel,browser=browser)
            if imslp_editions.supported(work):
                rows.extend(imslp_editions.discover(work,handoff,folder,refresh,cancel,browser))
        except InterruptedError:raise
        except (ValueError,OSError,KeyError) as error:
            errors.append('IMSLP '+str(error)[:140])
        if cancel():raise InterruptedError('已取消查找')
        if rows and imslp_browser.installed() and not refresh and not work.get('preferences'):
            return rows+[handoff]
        if work.get('public_id'):
            rows.append(sources.detail(work['public_id']))
            if not refresh and not work.get('preferences'):
                if errors:handoff.setdefault('lookup_notes',[]).extend(errors)
                return rows+[handoff]
        rows.extend(discover(work,None if refresh else self.base/'public',cancel))
        if not rows or refresh:
            try:
                rows.extend(c for c in sources.search(work,cancel)
                            if c['id']!='imslp:search' and not c['id'].startswith('public:'))
            except InterruptedError:raise
            except (ValueError,OSError,KeyError) as error:
                errors.append('Mutopia '+str(error)[:140])
        if errors:
            handoff['lookup_notes']=handoff.get('lookup_notes',[])+errors
        rows.append(handoff)
        return rows

    def search_group(self, group, refresh=False, cancel=lambda:False, quick=False, resume=False, browser=None):
        public_id=group['work'].get('public_id')
        task_id=key([group['work']['key'],sorted(record_ref(r) for r in group['records'])])
        old_path=self.base/'tasks'/f'{task_id}.json'
        old=read(old_path) if not refresh and not resume and old_path.exists() else None
        if old:
            if old['status'] in ('queued','downloading','paused','verification'):return old
            if old['status']=='ready' and Path(old.get('asset',{}).get('path','')).is_file():
                state=self.load()
                if all(state['recordings'].get(record_ref(r))==old['asset']['hash'] for r in group['records']):
                    return old
        task={'id':task_id,**copy.deepcopy(group),'candidates':[],'selected':None,'status':'searching','message':'','received':0,'total':None}
        local=None if refresh else self.local(group)
        if local:
            task.update(status='existing',asset=local,message='已有总谱，可离线打开');self.save_task(task);return task
        if not group['work']['certain']:
            task.update(status='confirm',message=group['work'].get('problem') or '请核对作品信息',candidates=[sources.handoff(group['work'])]);self.save_task(task);return task
        settings=self.load()['settings']
        if not settings:raise ValueError('请先设置总谱存储位置')
        task['catalog_version']=CATALOG_VERSION
        cache=self.base/'queries'/f'{group["work"]["key"]}.json'
        cached=read(cache) if cache.exists() else None
        ttl=7*86400 if cached and len(cached.get('candidates',[]))>1 else 86400
        try:
            if (not refresh and cached and cached.get('version')==CATALOG_VERSION
                  and time.time()-cached['time']<ttl):
                candidates=cached['candidates']
            elif quick:
                task.update(quick=True,status='website',message='等待从 IMSLP 查找完整总谱',
                            candidates=[sources.handoff(group['work'])])
                self.save_task(task);return task
            else:
                candidates=self.editions(group['work'],refresh,cancel,browser)
                if not candidates[-1].get('lookup_notes'):
                    write(cache,{'version':CATALOG_VERSION,'time':time.time(),'candidates':candidates})
            if not imslp_browser.installed():
                for c in candidates:
                    if c['id'].startswith('imslp:file:'):
                        c.update(access='website',recommended=False,reason='安装 RhinE 专用窗口后可自动下载，或前往官网')
            automatic=edition_rank.rank(group['work'],candidates)
            task['candidates']=candidates
            if automatic:
                best=automatic[0]
                task.update(status='available',selected=best['id'],message='已自动选版 · '+best['reason'])
            elif len(candidates)>1:task.update(status='confirm',message='请核对版本、编制和完整范围')
            else:task.update(status='website',selected='imslp:search',message=self.missing_score(candidates[-1]))
        except imslp_browser.VerificationRequired:
            task.update(status='verification',lookup_pending=True,message='IMSLP 需要验证，完成后继续查找并下载本批总谱')
        except InterruptedError:raise
        except (ValueError,OSError,KeyError):
            if public_id:
                task.update(status='available',message='其他来源暂不可用 · 可下载已核对版本',
                            candidates=[sources.detail(public_id),sources.handoff(group['work'])],selected=public_id)
            else:
                task.update(status='failed',message='目录暂未返回结果，已保留作品信息，可重新匹配',
                            candidates=[sources.handoff(group['work'])],selected='imslp:search')
        self.save_task(task);return task

    def register(self, task, asset):
        def update(state):
            previous=state['assets'].get(asset['hash'])
            if previous and Path(previous['path']).is_file():asset.update(path=previous['path'],managed=previous['managed'])
            asset['automatic']=bool((state['settings'] or {}).get('auto_recognize'))
            state['assets'][asset['hash']]=asset
            for r in task['records']:state['recordings'][record_ref(r)]=asset['hash']
            # Changing this recording's version never silently changes other bindings/defaults.
            if task['work']['certain']:state['works'].setdefault(task['work']['key'],asset['hash'])
        self.mutate(update)
        task.update(asset=asset,status='ready',message='已校验并加入总谱库');self.save_task(task)


def filename(value):
    clean=re.sub(r'[<>:"/\\|?*\x00-\x1f]','_',str(value)).strip(' .')[:70] or '未知'
    if re.match(r'^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)',clean,re.I):clean='_'+clean
    return clean
