"""One cancellable, low priority local job. Called by the JSplitter score host."""
import argparse
import hashlib
import json
import os
import sys
import time
import traceback
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from score_reader.storage import read, write, within, digest
from score_reader.model import validate


def verify_recording(recording):
    identity=json.loads(recording['identity'])
    path=Path(recording['path']).resolve(strict=True)
    if (len(identity)!=4 or not os.path.samefile(identity[0], path)
            or identity[1]!=recording.get('subsong',0) or identity[2]!=path.stat().st_size
            or identity[2]!=recording['size'] or abs(identity[3]-recording['duration'])>1e-6):
        raise ValueError('录音身份不匹配，请重新选择录音')


def execute(root, request, notify, cancel):
    action = request['action']
    from score_reader import dialogs
    if request.get('font'):dialogs.use_theme(Path(root).parent,request['font'])
    if action == 'follow':
        from score_reader.follow import execute as follow
        verify_recording(request['recording'])
        return follow(root, request, notify, cancel)
    if action.startswith('convert-'):
        from score_reader.conversion import execute as convert
        return convert(root, request, notify, cancel)
    if action.startswith('acquire-'):
        from score_reader.acquisition import execute as acquire
        return acquire(root, request, notify, cancel)
    if action in ('choose', 'prompt'):
        from tkinter import filedialog, simpledialog
        window = dialogs.window()
        try:
            if action == 'prompt':
                return {'text':simpledialog.askstring(str(request['title']),str(request['message']),
                                                      initialvalue=str(request.get('value','')),parent=window)}
            return {'pdf':filedialog.askopenfilename(parent=window,title='导入 PDF 总谱',filetypes=[('PDF 总谱','*.pdf')])}
        finally:
            window.destroy()
    if action == 'bind':
        target = Path(request['workspace']).resolve()
        if not target.is_relative_to((root/'workspaces').resolve()):
            raise ValueError('工作区路径无效')
        data = validate(read(target))
        index = root/'bindings.json'
        expected = digest(index) if index.exists() else ''
        rows = read(index) if index.exists() else []
        if not isinstance(rows,list):
            raise ValueError('关联文件无效')
        if any(r.get('identity') == data['recording']['identity'] and r.get('workspace') == str(target) for r in rows):
            return rows
        rows = [r for r in rows if r['identity'] != data['recording']['identity']]
        rows.append({'identity':data['recording']['identity'],'workspace':str(target)})
        write(index,rows,expected)
        return rows
    if action == 'load':
        target = Path(request['workspace']).resolve()
        if not target.is_relative_to((Path(root)/'workspaces').resolve()):
            raise ValueError('工作区路径无效')
        return {'workspace':str(target),'data':validate(read(target)),'hash':digest(target)}
    if action == 'open':
        doc = read(within(root, 'documents/' + request['document_id'] + '/document.json'))
        recording = request['recording']
        verify_recording(recording)
        key = hashlib.sha256((doc['fingerprint'] + recording['identity']).encode('utf-8')).hexdigest()
        target = within(root, f'workspaces/{key}.json')
        if target.exists():
            data = validate(read(target))
        else:
            data = {'schema_version':1,'revision':0,'document_id':doc['fingerprint'],'recording':recording,
                    'pages':doc['pages'],'measures':[],'occurrences':[],'annotations':[],'issues':[],
                    'guide_refs':[],'manual_anchors':[],'movement':request.get('movement','')}
            write(target, validate(data))
        return {'workspace':str(target),'data':data,'hash':digest(target)}
    if action == 'prepare':
        from score_reader.document import prepare
        return prepare(request['pdf'], root, notify, cancel)
    if action == 'render':
        from score_reader.document import render
        doc = read(within(root, 'documents/' + request['document_id'] + '/document.json'))
        return render(doc, root, request['pages'], request.get('width', 1800), cancel)
    if action == 'recognize':
        from score_reader.omr import recognize, geometry
        from score_reader.sync import align
        doc = read(within(root, 'documents/' + request['document_id'] + '/document.json'))
        if digest(doc['source']) != doc['fingerprint']:
            raise ValueError('原 PDF 已改变')
        pages = request['pages']
        if (not pages or any(type(p) is not int or p<1 or p>len(doc['pages']) for p in pages)
                or pages != list(range(pages[0], pages[-1]+1))):
            raise ValueError('请选择有效的连续乐章页码')
        recording = request['recording']
        verify_recording(recording)
        if recording.get('subsong',0) != 0:
            raise ValueError('此录音为 SubSong，请先提供独立音轨文件后匹配')
        key = hashlib.sha256((doc['fingerprint'] + recording['identity']).encode('utf-8')).hexdigest()
        destination = within(root, f'workspaces/{key}.json')
        initial_hash = digest(destination) if destination.exists() else ''
        run_dir = within(root, f'recognition/{key}/{request["job_id"]}')
        source = doc['source']
        if request.get('project'):
            source = Path(request['project']).resolve(strict=True)
            if not source.is_relative_to((root/'recognition').resolve()) or source.suffix.lower()!='.omr':
                raise ValueError('识谱工程路径无效')
        result = recognize(request['audiveris'], source, pages, run_dir, cancel, notify, request.get('tessdata'))
        measures, issues = geometry(result['project']) if result['project'] else ([], [])
        measures = [m for m in measures if m['page'] in pages]
        data = {'schema_version': 1, 'revision': 0, 'document_id': doc['fingerprint'], 'recording': recording,
                'pages': [p for p in doc['pages'] if p['number'] in pages], 'measures': measures,
                'occurrences': [], 'issues': issues, 'annotations': [], 'guide_refs': [],
                'movement': request.get('movement',''), 'processing': result, 'manual_anchors': []}
        if result['exit_code'] == 0 and result['musicxml'] and measures:
            notify('匹配录音', 0, 1)
            try:
                occurrences, anchors, report = align(result['musicxml'], recording['path'], measures, recording, request.get('repeats','written'), reference=request.get('reference'))
                data.update(occurrences=occurrences, anchors=anchors, alignment=report)
                by_id = {m['id']:m for m in measures}
                data['issues'].extend({'kind':'alignment','page':by_id[o['measure_id']]['page'],'measure_id':o['measure_id'],
                                       'message':f"小节 {by_id[o['measure_id']]['label']}：{o['reason']}"} for o in occurrences if o['status']=='blocked')
            except Exception as error:
                data['issues'].append({'kind':'alignment','message':str(error)})
        else:
            data['issues'].append({'kind':'recognition','message':'识谱未完成，未启用跟随；可阅读原谱或在识谱工具中校正后重试'})
        if cancel():
            raise InterruptedError('已取消匹配')
        notify('检查结果', 1, 1)
        validate(data)
        # A re-import never clobbers any annotations or corrections. It becomes an explicit candidate.
        candidate = destination.exists() and (read(destination)['revision'] > 0 or digest(destination) != initial_hash)
        if candidate:
            destination = within(root, f'workspaces/{key}-candidate-{request["job_id"]}.json')
        write(destination, data, '' if candidate else initial_hash)
        return {'workspace': str(destination), 'data': data, 'hash': digest(destination), 'candidate': candidate}
    if action == 'save':
        target = Path(request['workspace']).resolve()
        if not target.is_relative_to((Path(root)/'workspaces').resolve()):
            raise ValueError('工作区路径无效')
        data = validate(request['data'])
        previous = read(target)
        if request.get('previous') != previous:
            raise ValueError('工作区已改变，请重新载入后重试')
        if (data['document_id'] != previous['document_id'] or data['recording'] != previous['recording']
                or data['revision'] <= previous['revision']):
            raise ValueError('录音身份或修订号冲突')
        return {'hash': write(target, data, request['expected'])}
    raise ValueError('未知总谱操作')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, required=True)
    parser.add_argument('--job', required=True)
    parser.add_argument('--execute', action='store_true', help=argparse.SUPPRESS)
    args = parser.parse_args()
    import re
    if not re.fullmatch(r'[a-zA-Z0-9_-]{1,80}',args.job):
        parser.error('Invalid job ID')
    root = args.root.resolve()
    request_path = within(root, f'jobs/{args.job}.request.json')
    response_path = within(root, f'jobs/{args.job}.result.json')
    progress_path = within(root, f'jobs/{args.job}.progress.json')
    cancel = lambda: within(root, f'jobs/{args.job}.cancel').exists()
    if not args.execute:
        import subprocess
        flags=(subprocess.CREATE_NO_WINDOW|subprocess.BELOW_NORMAL_PRIORITY_CLASS) if os.name=='nt' else 0
        python=sys.executable
        action = read(request_path).get('action','')
        if action.startswith('convert-') or action == 'follow':
            from score_reader import notelens
            if notelens.packaged() and notelens.installed():
                python=str(notelens.PYTHON)
        command=[python,str(Path(__file__).resolve()),'--root',str(root),'--job',args.job,'--execute']
        child=subprocess.Popen(command,creationflags=flags)
        while child.poll() is None:
            if cancel():
                if os.name=='nt':
                    subprocess.run(['taskkill','/PID',str(child.pid),'/T','/F'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=subprocess.CREATE_NO_WINDOW)
                else:
                    child.terminate()
                child.wait()
                if not response_path.exists():write(response_path,{'ok':False,'cancelled':True,'error':'已取消总谱任务，原数据保留'})
                return 1
            time.sleep(.25)
        if not response_path.exists():write(response_path,{'ok':False,'error':'总谱工作进程意外退出，请重试'})
        return child.returncode
    last = [0, '']
    def notify(stage, current, total):
        if time.monotonic()-last[0]>.5 or stage!=last[1]:
            write(progress_path, {'stage':stage,'current':current,'total':total})
            last[:]=[time.monotonic(),stage]
    try:
        request = read(request_path)
        request['job_id']=args.job
        result = execute(root, request, notify, cancel)
        write(response_path, {'ok':True,'result':result})
    except BaseException as error:
        write(response_path, {'ok':False,'cancelled':isinstance(error,InterruptedError),'error':str(error)})
        (root/'jobs'/f'{args.job}.log').write_text(traceback.format_exc(),encoding='utf-8')
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
