"""Shared styling for the score worker's native windows. Each worker handles one job."""
import os
import re
from pathlib import Path

CJK = 'Microsoft YaHei UI'
latin = 'Geist Mono'


def use_theme(profile,face):
    """Use the active RhinE family and its bundled font privately for this process."""
    global latin
    name=face.get('name','')
    stem=face.get('file','')
    if not (re.fullmatch('[A-Za-z ]{1,48}',name) and re.fullmatch('[A-Za-z]{1,48}',stem)):
        return
    folder=Path(profile)/'themes/audio-archive/assets/fonts'
    path=folder/(stem+'-Regular.ttf')
    if os.name=='nt' and path.is_file():
        import ctypes
        ctypes.windll.gdi32.AddFontResourceExW(str(path),0x10,None)
    latin=name


def window(title=''):
    import tkinter as tk
    from tkinter import font
    win=tk.Tk()
    win.withdraw()
    if title:win.title(title)
    win.attributes('-topmost',True)
    win.resizable(False,False)
    for label in ('TkDefaultFont','TkTextFont','TkMenuFont','TkHeadingFont','TkCaptionFont'):
        font.nametofont(label,root=win).configure(family=CJK)
    return win


def range_dialog(pdf, initial, automatic, first_number, candidates, light=False, finale=None):
    """Review printed openings before spending time on the wrong pages."""
    import tkinter as tk
    from PIL import ImageTk
    from .movements import parse_ranges, ranges_text
    win = window('总谱 · 确认乐章范围')
    paper,fg,accent = ('#f4e6d0','#281b11','#a34b00') if light else ('#170e09','#f4e6d0','#ffa23b')
    win.configure(bg=paper)
    def label(text, **kw):
        return tk.Label(win,text=text,bg=paper,fg=fg,anchor='w',**kw)
    def button(text,cmd,primary=False):
        return tk.Button(win,text=text,command=cmd,relief='flat',cursor='hand2',padx=8,pady=4,
                         bg=accent if primary else fg,fg=paper,activebackground=accent,activeforeground=paper)
    page = tk.StringVar(win,str(initial[0][0]))
    spec = tk.StringVar(win,ranges_text(initial))
    first = tk.StringVar(win,str(first_number))
    error = tk.StringVar(win,'')
    result = []
    width = min(780,int(win.winfo_screenwidth()*.64))
    preview = tk.Canvas(win,width=width,height=int(width*.31),bg=paper,highlightthickness=0)
    def show(n):
        n = max(1,min(len(pdf),n))
        page.set(str(n))
        p = pdf[n-1]
        scale = width/p.get_width()
        crop = max(0,p.get_height()-.31*p.get_width())
        bitmap = p.render(scale=scale,crop=(0,crop,0,0))
        preview.photo = ImageTk.PhotoImage(bitmap.to_pil(),master=win)
        preview.delete('all')
        preview.create_image(0,0,anchor='nw',image=preview.photo)
        bitmap.close()
        p.close()
    def number():
        return max(1,min(len(pdf),int(page.get()))) if page.get().isdecimal() else 1
    def mark():
        n = number()
        show(n)
        segments = []
        for a,b,t,u in parse_ranges(spec.get(),len(pdf)):
            if a<n<=b:
                segments.extend([[a,n-1,t,100],[n,b,0,u]])
            else:
                segments.append([a,b,t,u])
        spec.set(ranges_text(segments))
    def save():
        segments = parse_ranges(spec.get(),len(pdf))
        if not first.get().isdecimal() or not 1<=int(first.get())<=99:
            error.set('请填写首个乐章编号')
            return
        result.append({'ranges':ranges_text(segments),'start':int(first.get())})
        win.destroy()
    def invalid(_,exc,tb):
        error.set(str(exc) if isinstance(exc,ValueError) else '请检查页码并重试')
    win.report_callback_exception=invalid
    row = dict(padx=8,pady=5,sticky='ew')
    label('核对页眉，选择新乐章开始的页面',font=(CJK,12,'bold')).grid(row=0,columnspan=6,**row)
    preview.grid(row=1,columnspan=6,padx=10,pady=4)
    button('上一页',lambda:show(number()-1)).grid(row=2,column=0,**row)
    entry = tk.Entry(win,textvariable=page,width=6,justify='center')
    entry.grid(row=2,column=1,**row)
    entry.bind('<Return>',lambda _:show(number()))
    button('跳转  /  '+str(len(pdf)),lambda:show(number())).grid(row=2,column=2,**row)
    button('下一页',lambda:show(number()+1)).grid(row=2,column=3,**row)
    button('下个候选页',lambda:show(next((n for n in candidates if n>number()),candidates[0]))).grid(row=2,column=4,**row)
    button('从此页分章',mark).grid(row=2,column=5,**row)
    label('首个乐章编号').grid(row=3,column=0,**row)
    tk.Entry(win,textvariable=first,width=5,justify='center').grid(row=3,column=1,**row)
    label('对应 PDF 页段，按乐章顺序排列').grid(row=3,column=2,columnspan=4,**row)
    tk.Entry(win,textvariable=spec).grid(row=4,columnspan=6,**row)
    label('可直接改页段，例如 1-20, 21-50。同页分章可填 1-20@42, 20@42-50。').grid(row=5,columnspan=6,**row)
    label('',textvariable=error).grid(row=6,columnspan=3,**row)
    def reset():
        spec.set(ranges_text(automatic))
        first.set('1')
        show(automatic[0][0])
    button('本地分章',reset).grid(row=6,column=3,**row)
    button('取消',win.destroy).grid(row=6,column=4,**row)
    button('确认并识谱',save,True).grid(row=6,column=5,**row)
    if finale and initial==automatic:
        def set_finale():
            n = number()
            if n>automatic[-1][1]:
                error.set('起始页超过正文范围')
                return
            first.set(str(finale))
            spec.set(f'{n}-{automatic[-1][1]}')
            show(n)
        button(f'只识别第 {finale} 乐章 · 从此页到正文末尾',set_finale).grid(row=7,columnspan=6,**row)
    win.bind('<Escape>',lambda _:win.destroy())
    show(number())
    win.update_idletasks()
    win.geometry(f'+{max(0,(win.winfo_screenwidth()-win.winfo_reqwidth())//2)}+{max(0,(win.winfo_screenheight()-win.winfo_reqheight())//2)}')
    win.deiconify()
    win.mainloop()
    return result[0] if result else None
