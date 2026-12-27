"""The native API panel owns all credentials. JS jobs contain only navigation flags."""
from urllib.parse import urlsplit

from . import dialogs, vision, vision_keys
from .notelens import RUNTIME
from .storage import read, write


SCORE = RUNTIME/'vision/settings.json'
MATCHING = RUNTIME/'vision/matching.json'


def profiles():
    score = read(SCORE) if SCORE.is_file() else {}
    common = dict(url=score.get('url',vision.DEEPSEEK), model=score.get('model',vision.FLASH),
                  limit=score.get('limit',5))
    matching = read(MATCHING) if MATCHING.is_file() else {}
    return {'score':dict(common,chapters=score.get('chapters') is True), 'matching':{**common,'enabled':False,'images':False,**matching}}


def _config(values):
    url = vision.endpoint(values['url'].strip())
    model = vision.account_model(values['model'].strip())
    limit = str(values['limit']).strip()
    if not limit.isdecimal() or len(limit)>6 or not 1<=int(limit)<=vision.MAX_CALLS:
        raise vision.VisionError(f'每批请求数可设为 1 至 {vision.MAX_CALLS}')
    return dict(url=url,model=model,limit=int(limit))


def save_profiles(changes):
    """Validate edited tabs together. Only an endpoint-bound encrypted store receives keys."""
    configs, keys = {}, {}
    for name,values in changes.items():
        config = _config(values)
        if name=='score':
            config['chapters']=values.get('chapters') is True
        if name=='matching':
            config.update(enabled=values['enabled'],images=values['images'])
        address, secret = config['url'], values.get('key','').strip()
        if secret:
            if keys.setdefault(address,secret)!=secret:
                raise vision.VisionError('同一 API 地址共用一把密钥，请只在一处填写')
        configs[name]=config
    for name,config in configs.items():
        url=config['url']
        if ((name=='score' or config['enabled']) and urlsplit(url).scheme=='https'
                and url not in keys and not vision_keys.credential_path(url).is_file()):
            raise vision.VisionError(('总谱识别' if name=='score' else '曲目匹配')+'需要 API 密钥，请填写后再保存')
    for url,secret in keys.items():
        vision_keys.save(url,secret)
    for name,config in configs.items():
        write(SCORE if name=='score' else MATCHING,config)


def start_batch(values,keep):
    from .vision_assist import Session
    config = _config(values)
    url = config['url']
    secret = values.get('key','').strip()
    if not secret and (urlsplit(url).scheme=='https' or vision_keys.credential_path(url).is_file()):
        secret=vision_keys.load(url)
    if keep and values.get('key','').strip():
        vision_keys.save(url,secret)
    old = profiles()['score']
    write(SCORE,dict(config,chapters=old['chapters'] and url==old['url'] and config['model']==old['model']))
    return Session(url,config['model'],secret,config['limit'])


def chapter_session():
    """Only opt-in automatic batches may send title strips. Keep local mode usable without a key."""
    from contextlib import suppress
    from .vision_assist import Session
    with suppress(ValueError, OSError, KeyError, TypeError):
        settings = profiles()['score']
        if settings['chapters']:
            config = _config(settings)
            url = config['url']
            secret = vision_keys.load(url) if urlsplit(url).scheme=='https' or vision_keys.credential_path(url).is_file() else ''
            return Session(url,config['model'],secret,config['limit'])
    return None


class ApiPanel:
    def __init__(self,win,*,light=False,matching=False,number=None):
        from tkinter import ttk
        self.win=win
        self.number=number
        self.result=None
        self.forms={}
        self.initial={}
        self.refresh=[]
        self.tabs=None
        win.title('RhinE   /   API 设置' if number is None else 'RhinE   /   API 辅助识谱')
        win.bind('<Escape>',lambda e:win.destroy())
        self.bg,self.fg,self.sub,self.paper,self.line,self.accent=(
            ('#f5eee1','#251b15','#755942','#fffaf1','#cebaa0','#f39a3c') if light else
            ('#160e09','#f6e8d3','#c6a889','#271d16','#69513e','#f39a3c'))
        win.configure(bg=self.bg)
        font=(dialogs.CJK,10)
        style=ttk.Style(win)
        style.theme_use('clam')
        style.configure('.',font=font,background=self.bg,foreground=self.fg)
        style.configure('TLabel',background=self.bg)
        style.configure('TFrame',background=self.bg)
        style.configure('TNotebook',borderwidth=0,tabmargins=0)
        style.configure('TNotebook.Tab',padding=(20,7),borderwidth=0,background=self.paper,foreground=self.sub)
        style.map('TNotebook.Tab',background=[('selected',self.fg),('active',self.line)],
                  foreground=[('selected',self.bg),('active',self.fg)])
        style.configure('TEntry',fieldbackground=self.paper,foreground=self.fg,insertcolor=self.fg,
                        bordercolor=self.line,lightcolor=self.paper,darkcolor=self.paper,padding=6)
        style.map('TEntry',bordercolor=[('focus',self.accent)])
        style.configure('TButton',bordercolor=self.line,lightcolor=self.paper,darkcolor=self.paper,
                        background=self.paper,padding=(9,6),width=0)
        style.map('TButton',background=[('pressed',self.line),('active',self.line)],
                  bordercolor=[('focus',self.accent),('active',self.accent)])
        style.configure('Primary.TButton',background=self.accent,foreground='#211208',
                        lightcolor=self.accent,darkcolor=self.accent,bordercolor=self.accent)
        style.map('Primary.TButton',background=[('pressed','#dd8327'),('active','#ffb257')])
        style.configure('TCheckbutton',indicatorbackground=self.paper,indicatorforeground=self.fg)
        style.map('TCheckbutton',background=[('active',self.paper)],indicatorbackground=[('selected',self.accent)],
                  foreground=[('disabled',self.sub)])
        outer=ttk.Frame(win,padding=(20,16))
        outer.pack(fill='both',expand=True)
        caption='API 设置' if number is None else f'API 辅助识谱   /   {number} 份总谱'
        ttk.Label(outer,text=caption,font=(dialogs.CJK,15,'bold')).pack(anchor='w',pady=(0,12))
        data=profiles()
        if number is None:
            self.tabs=ttk.Notebook(outer)
            self.tabs.pack(fill='x')
            for name,title in [('score','总谱识别'),('matching','曲目匹配')]:
                tab=ttk.Frame(self.tabs,padding=(4,10,4,0))
                self.tabs.add(tab,text=title)
                self._page(tab,name,data[name])
            self.tabs.select(1 if matching else 0)
        else:
            tab=ttk.Frame(outer)
            tab.pack(fill='x')
            self._page(tab,'score',data['score'])
        bar=ttk.Frame(outer)
        bar.pack(fill='x',pady=(12,0))
        self.save=ttk.Button(bar,text='保存设置' if number is None else '同意并开始',
                             style='Primary.TButton',command=self.submit)
        self.save.pack(side='right')
        if number is None:
            self.tasks=ttk.Button(bar,text='保存并打开识谱任务',command=lambda:self.submit(True))
            self.tasks.pack(side='right',padx=8)
        ttk.Button(bar,text='取消',command=win.destroy).pack(side='left')

    def _page(self,parent,name,config):
        import tkinter as tk
        from tkinter import ttk,messagebox
        matching=name=='matching'
        spec=('获取总谱时，辅助识别不明确的标签和 CD 曲目单。' if matching else
              '本地识谱后，用视觉模型复核乐器名称和小节内的音符数量。')
        parent.columnconfigure(1,weight=1)
        ttk.Label(parent,text=spec,foreground=self.sub).grid(row=0,columnspan=3,sticky='w',pady=(0,10))
        fields=self.forms[name]={k:tk.StringVar(parent,value=config[k]) for k in ('url','model','limit')}
        fields['key']=tk.StringVar(parent)
        def preset(source=None):
            for k,v in (source or dict(url=vision.DEEPSEEK,model=vision.FLASH)).items():
                if k in ('url','model','limit') and fields[k].get()!=v:fields[k].set(v)
        for row,(key,title) in enumerate([('url','API 地址'),('model','匹配模型' if matching else '视觉模型'),
                                          ('key','API 密钥'),('limit','每批请求上限')],1):
            ttk.Label(parent,text=title).grid(row=row,column=0,sticky='w',padx=(0,14),pady=4)
            entry=ttk.Entry(parent,textvariable=fields[key],font=(dialogs.latin,10),width=43 if key=='url' else 23,
                            show='*' if key=='key' else '')
            entry.grid(row=row,column=1,columnspan=2 if key=='url' else 1,sticky='ew',pady=3)
        ttk.Button(parent,text='DeepSeek 预设',command=preset).grid(row=2,column=2,sticky='ew',padx=(8,0))
        status=tk.StringVar(parent)
        def refresh(*args):
            if args:fields['key'].set('')
            try:
                url=vision.endpoint(fields['url'].get().strip())
                present=vision_keys.credential_path(url).is_file()
                status.set('已加密保存密钥，留空即可复用' if present else
                           '本机服务可不填密钥' if urlsplit(url).scheme=='http' else '请填写此地址的密钥')
            except ValueError:
                status.set('请填写 HTTPS 地址或本机回环地址')
        def forget():
            try:
                path=vision_keys.credential_path(fields['url'].get().strip())
                if not path.is_file():
                    return messagebox.showinfo('API 设置','此地址没有已保存的密钥。',parent=self.win)
                if messagebox.askyesno('移除密钥','识谱和匹配共用此地址的密钥，确定从当前 Windows 账户移除？',parent=self.win):
                    path.unlink()
                    for update in self.refresh:update()
            except (ValueError,OSError):
                messagebox.showerror('无法移除','请检查地址和本机存储',parent=self.win)
        self.refresh.append(refresh)
        fields['url'].trace_add('write',refresh)
        refresh()
        ttk.Button(parent,text='移除已存密钥',command=forget).grid(row=3,column=2,sticky='ew',padx=(8,0))
        ttk.Label(parent,text=f'1 至 {vision.MAX_CALLS} 次',foreground=self.sub).grid(row=4,column=2,sticky='w',padx=(10,0))
        ttk.Label(parent,textvariable=status,foreground=self.sub).grid(row=5,columnspan=3,sticky='w',pady=(4,8))
        if matching:
            for key in ('enabled','images'):
                fields[key]=tk.BooleanVar(parent,value=config[key])
            self.copy=ttk.Button(parent,text='沿用总谱识别配置',command=lambda:preset(
                {k:self.forms['score'][k].get() for k in ('url','model','limit')}))
            self.copy.grid(row=6,column=2,sticky='e',padx=(8,0))
            images=ttk.Checkbutton(parent,text='允许发送 CD 曲目页图片（需视觉模型）',variable=fields['images'])
            def sync():images.configure(state='normal' if fields['enabled'].get() else 'disabled')
            ttk.Checkbutton(parent,text='获取总谱时启用 API 匹配',variable=fields['enabled'],command=sync).grid(
                row=6,columnspan=2,sticky='w')
            images.grid(row=7,columnspan=3,sticky='w')
            sync()
            note='开启后会发送必要标签和曲目单文字，可能产生费用。\n同一地址共用密钥。关闭匹配后仅在本机处理。'
        elif self.number is None:
            fields['chapters']=tk.BooleanVar(parent,value=config['chapters'])
            ttk.Checkbutton(parent,text='自动识谱时，用 API 核对不明确的乐章标题',
                            variable=fields['chapters']).grid(row=6,columnspan=3,sticky='w')
            note=('仅发送候选页眉局部，每份最多一次，计入每批上限，可能产生费用。\n'
                  '关闭时自动识谱只用本机。需要校对音符时，在任务中选择「API 辅助识谱」。')
        else:
            self.keep=tk.BooleanVar(parent,value=False)
            ttk.Checkbutton(parent,text='用当前 Windows 账户加密保存新密钥',variable=self.keep).grid(
                row=6,columnspan=3,sticky='w')
            note=('确认后将发送候选页眉、局部谱表、乐器名称栏和音符计数，可能产生费用。\n'
                  '不会发送整份 PDF、录音或文件路径。模型不可用时保留本地结果。')
        ttk.Label(parent,text=note,foreground=self.sub,justify='left',wraplength=520).grid(
            row=8,columnspan=3,sticky='w',pady=(8,0))
        self.initial[name]=self.values(name)

    def values(self,name):
        return {k:v.get() for k,v in self.forms[name].items()}

    def submit(self,open_tasks=False):
        from tkinter import messagebox
        try:
            if self.number is None:
                changes={k:values for k in self.forms if (values:=self.values(k))!=self.initial[k]}
                current=('score','matching')[self.tabs.index('current')]
                if not changes:changes[current]=self.values(current)
                save_profiles(changes)
                self.result=dict(saved=True,open_tasks=open_tasks,enabled=self.forms['matching']['enabled'].get())
            else:
                self.result=start_batch(self.values('score'),self.keep.get())
            self.win.destroy()
        except vision.VisionError as exc:
            messagebox.showerror('请检查配置',str(exc),parent=self.win)
        except (ValueError,OSError):
            messagebox.showerror('保存失败','请检查设置和项目目录权限',parent=self.win)


def _show(**kwargs):
    win=dialogs.window()
    panel=ApiPanel(win,**kwargs)
    win.update_idletasks()
    x=max(0,(win.winfo_screenwidth()-win.winfo_reqwidth())//2)
    y=max(0,(win.winfo_screenheight()-win.winfo_reqheight())//2)
    win.geometry(f'+{x}+{y}')
    win.deiconify()
    win.mainloop()
    return panel.result


def configure(*,light=False,matching=False):
    return _show(light=light,matching=matching) or dict(saved=False,open_tasks=False,enabled=None)


def authorize(number):
    return _show(number=number)
