"""Offline release check. Extract the actual ZIP, install to an empty profile and use its Python."""
from hashlib import file_digest
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import zipfile


def smoke(profile):
    import tkinter.font
    import pypdfium2 as pdfium
    config=json.loads((profile/'audio-archive-score-runtime.json').read_bytes())
    reader=profile/'audio-archive-classical'
    assert Path(sys.executable)==Path(config['python'])
    assert Path(config['recognition_setup']).is_file()
    assert Path(pdfium.__file__).is_relative_to(reader)
    sys.path.insert(0,str(reader))
    from score_reader import dialogs, imslp_browser, notelens, vision_dialog
    assert notelens.packaged() and not notelens.installed()
    assert imslp_browser.installed()
    subprocess.run([str(imslp_browser.HELPER),'--version'],check=True,timeout=15)
    for name in ('Geist Mono','Oxanium','Chakra Petch'):
        dialogs.use_theme(profile,dict(name=name,file=name.replace(' ','')))
        window=dialogs.window()
        try:
            panel=vision_dialog.ApiPanel(window)
            assert len(panel.tabs.tabs())==2
            assert tkinter.font.nametofont('TkDefaultFont',window).actual('family')==dialogs.CJK
            actual=tkinter.font.Font(window,family=dialogs.latin).actual('family')
            assert actual==name,(name,actual)
        finally:
            window.destroy()
    root=profile/'audio-archive-scores'
    jobs=root/'jobs'
    jobs.mkdir(parents=True)
    def job(action,**values):
        (jobs/(action+'.request.json')).write_text(json.dumps(dict(action=action,**values)),encoding='utf-8')
        proc=subprocess.run([sys.executable,config['worker'],'--root',str(root),'--job',action],timeout=30)
        response=json.loads((jobs/(action+'.result.json')).read_bytes())
        assert proc.returncode==0 and response['ok'],response
        return response['result']
    assert not job('acquire-state')['tasks']
    assert not job('convert-state')['installed']
    pdf=profile/'空白样张.pdf'
    with pdfium.PdfDocument.new() as doc:
        doc.new_page(200,300).close()
        doc.save(str(pdf))
    document=job('prepare',pdf=str(pdf))
    source=profile/'跟随测试.wav'
    source.write_bytes(b'test')
    ident=[str(source),0,4,10]
    recording=dict(identity=json.dumps(ident),path=str(source),size=4,duration=10)
    assert job('follow',document_id=document['fingerprint'],recording=recording)['status']=='pending'
    page=job('render',document_id=document['fingerprint'],pages=[1],width=640)[0]
    assert page['width']==640 and Path(page['path']).is_file()
    print('PASS: embedded Python, fonts, API tabs, WebView2 helper, empty queues, PDF import and render')


INSTALL=r"""
$ErrorActionPreference='Stop'
$source=$env:TEST_SOURCE
foreach ($part in 'install.ps1','uninstall.ps1','tools\fonts.ps1','tools\classical.ps1') {
    $errors=$null
    [Management.Automation.Language.Parser]::ParseFile((Join-Path $source $part),[ref]$null,[ref]$errors) | Out-Null
    if ($errors) {throw $errors[0]}
}
. (Join-Path $source 'tools\classical.ps1')
Test-ClassicalPackage $source
Copy-ClassicalFiles $source $env:TEST_PROFILE
"""


def verify(archive):
    digest,filename=archive.with_suffix('.zip.sha256').read_text().split()
    assert filename==archive.name
    with archive.open('rb') as stream:
        assert file_digest(stream,'sha256').hexdigest()==digest
    with tempfile.TemporaryDirectory(dir=archive.parent,prefix='check-') as work:
        profile=Path(work)/'空白 用户'
        source=Path(work)/archive.stem
        with zipfile.ZipFile(archive) as z:
            entries=json.loads(z.read(archive.stem+'/manifest.json'))
            assert len(z.namelist())==len(entries)+1
            assert {archive.stem+'/'+s for s in [*entries,'manifest.json']}==set(z.namelist())
            version=z.read(archive.stem+'/VERSION').decode('utf-8-sig').strip()
            assert archive.stem=='RhinE-Classical-'+version
            assert re.fullmatch(rb'[0-9a-f]{40}',z.comment)
            assert {'install.cmd','uninstall.cmd','README.md','LICENSE','js/concert.js',
                    'js/lib/classical-score-follow.js','reader/score_reader/movements.py',
                    'reader/score_reader/follow.py','reader/score_reader/section_activity.py',
                    'reader/parse_score.py','reader/align_score.py','reader/setup_notelens.py',
                    'reader/requirements.txt','reader/score_reader/requirements.txt',
                    'reader/requirements-notelens.txt'}<=entries.keys()
            assert not any(k in n.lower() for n in entries for k in ('.dpapi','/runtime/vision/','/jobs/','.flac'))
            assert {n for n in entries if n.startswith('assets/classical/timelines/')}=={
                'assets/classical/timelines/recordings.json','assets/classical/timelines/test-events.json'}
            assert not any(Path(n).name.lower() in ('cookies','cookies-journal','login data') for n in entries)
            z.extractall(work)
        js=source/'js'
        for script in js.rglob('*.js'):
            for name in re.findall(r'include\(fb.ProfilePath \+ "themes\\\\audio-archive\\\\js\\\\([^"]+)"',script.read_text('utf-8-sig')):
                assert (js/name).is_file(),name
        assert not json.loads((source/'assets/classical/timelines/recordings.json').read_bytes())['recordings']
        subprocess.run(['powershell.exe','-NoProfile','-ExecutionPolicy','Bypass','-Command',INSTALL],
                       cwd=work,env=dict(os.environ,TEST_SOURCE=str(source),TEST_PROFILE=str(profile)),check=True)
        python=profile/'audio-archive-classical/python/python.exe'
        subprocess.run([str(python),'-B','-X','utf8',str(Path(__file__).resolve()),'--smoke',str(profile)],cwd=work,check=True)
        print('PASS: SHA256, manifest, no private state, PowerShell installer, isolated profile')


if __name__=='__main__':
    if sys.argv[1:2]==['--smoke']:
        smoke(Path(sys.argv[2]))
    else:
        from package_release import ROOT,RELEASE
        verify(Path(sys.argv[1]).resolve() if len(sys.argv)>1 else ROOT/'dist'/(RELEASE+'.zip'))
