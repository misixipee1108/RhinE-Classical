# RhinE Classical

RhinE Classical 是一款基于 [RhinE](https://github.com/ericzhang12111-cell/RhinE) 的 foobar2000 古典音乐欣赏插件。听交响曲时，你可以跟着录音读总谱，也可以切到乐团视图，看看此刻有哪些乐器在演奏。

**[下载 1.9.1 安装包 · Windows x64 · 814 MiB](https://github.com/misixipee1108/RhinE-Classical/releases/download/v1.9.1/RhinE-Classical-1.9.1.zip)**　·　[安装指南](docs/CLASSICAL_INSTALL.md)　·　[版本记录](https://github.com/misixipee1108/RhinE-Classical/releases)　·　[English](docs/README.en.md)

![柴可夫斯基《第六交响曲》第四乐章的乐团视图](docs/images/orchestra.png)

*柴可夫斯基《第六交响曲》第四乐章。舞台前方亮起的是中提琴、大提琴和低音提琴。*

## 安装

在 Windows 上装好 [64 位 foobar2000 v2](https://www.foobar2000.org/download)，退出播放器。把下载的 ZIP 完整解压，双击 `install.cmd`，选择 `foobar2000.exe` 所在的文件夹，按提示完成安装。

从 RhinE 升级时会替换原有的主题文件。[升级与卸载说明](docs/CLASSICAL_INSTALL.md#维护)

## 从歌单里挑一首曲子

播放一个乐章，打开 **05 总谱**。手边有现成的谱子，点「导入 PDF」就能读。想在线找谱，点「获取当前总谱」，播放器会根据曲名、作曲家和专辑信息去 IMSLP 查找。

想批量找谱，点「从歌单选曲」，搜「柴六」或「马四」，勾选几个乐章，再点「获取所选」。同一部作品的乐章可以共用一份总谱。下载进度、其他版本和待验证的任务都在「下载与谱库」里。

![阅读视图并排显示两页总谱，橙色高亮标出当前小节](docs/images/reader.png)

*同一段音乐，切回总谱就能看到弦乐各声部的写法。谱例选自 P. Jurgenson 约 1901 年版，[IMSLP #105425](https://imslp.org/wiki/Symphony_No.6,_Op.74_(Tchaikovsky,_Pyotr))。*

宽屏上可以并排看几页。想看清某一行，用 `Ctrl` + 滚轮放大，谱面会自动切换到纵向滚动。点「画笔」可以随手圈几笔，按 `Ctrl+Z` 撤销。批注会自动保存，原 PDF 保持不变。

## 让总谱跟着音乐走

第一次用跟随功能，可以先挑一张按乐章分轨的专辑。

1. **安装识谱组件**　先装好 [Python 3.12 x64](https://www.python.org/downloads/windows/)，勾选 Python Launcher 和 Tcl/Tk。打开「05 总谱 → 更多 → 识谱任务」，点「安装识谱组件」。首次下载模型和依赖需要几 GB 空间。
2. **识别总谱**　如果用的是本地 PDF，先在「更多」里点「当前 PDF 加入谱库」。回到「识谱任务」，勾选作品，点「本地识谱」。看到「待分章」时，点「确认乐章」核对每个乐章从哪一页开始。
3. **跟随播放**　播放对应的乐章，点「开始跟随」。橙色高亮会跟着音乐移动，读到页尾时自动翻页。手动翻谱或做批注时，跟随会暂停。点「继续跟随」就能回到正在播放的位置。

如果高亮走快了或慢了，右键点正在演奏的小节，选择「从这里跟随播放」。遇到只能定位到页的谱本，播放器会按乐章进度估算翻页时间。

想让新谱入库后自动识别，可以在「存储位置」勾选「导入或下载后，自动批量识谱」。

## 跟着一个声部听

打开 **04 信号 → ORCH → 交响乐**，乐团席位会根据总谱和录音的对齐结果亮起。想听听圆号是怎么加入乐团的？点一下圆号席位，再选「上次进入」或「下次进入」，就能直接跳到那一刻。

遇到喜欢的片段，可以用 A–B 循环多听几遍，或者加个书签，留到下次再听。在「查看总谱」和「查看乐团」之间来回切换，音乐也不会中断。

## 更多用法

识谱和播放跟随默认在本机完成。碰到专辑标签混乱、乐章标题难辨的情况，也可以在「05 总谱 → API 设置」里选用自己的模型辅助识别。

[批量找谱和整轨 CD](docs/SCORE_ACQUISITION.md)　·　[配置 API](docs/SCORE_ACQUISITION.md#配置识谱-api)　·　[反馈问题](https://github.com/misixipee1108/RhinE-Classical/issues)

## 来源与致谢

RhinE Classical 沿用了 [RhinE](https://github.com/ericzhang12111-cell/RhinE) 的档案终端风格、瑞士排版和单色强调。视觉灵感来自《明日方舟》[莱茵生命特别映像](https://www.bilibili.com/video/BV1rr4y1b7sz/)、[RhineLabUI](https://github.com/LBEILC/RhineLabUI) 和 [Rhine Music Demo](https://github.com/RonaldDeng/Rhine-Music-Demo)。乐团舞台使用 [Blender](https://www.blender.org/) 分层渲染。

- **播放器与界面**　[foobar2000](https://www.foobar2000.org/) · [Columns UI](https://github.com/reupen/columns_ui) · [JSplitter](https://github.com/dima-lur/jsplitter)
- **总谱与识谱**　[IMSLP](https://imslp.org/) · [pypdfium2](https://github.com/pypdfium2-team/pypdfium2) · [NoteLens](https://github.com/2033672081-glitch/NoteLens) · [Copista-28m](https://huggingface.co/kobimusic/copista-28m)
- **乐谱与录音对齐**　[music21](https://www.music21.org/) · [SciPy](https://scipy.org/)

[完整致谢与第三方许可](docs/CREDITS.md)　·　[MIT 许可](LICENSE)　·　[从源码构建](docs/BUILD.md)
