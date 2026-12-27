# RhinE Classical

把总谱摊在播放器里，边听边读，看看此刻是哪些乐器在演奏。

**[下载 1.9.1 安装包 · Windows x64 · 814 MiB](https://github.com/misixipee1108/RhinE-Classical/releases/download/v1.9.1/RhinE-Classical-1.9.1.zip)**　·　[发布记录](https://github.com/misixipee1108/RhinE-Classical/releases/tag/v1.9.1)　·　[安装与使用](docs/CLASSICAL_INSTALL.md)　·　[English](docs/README.en.md)

RhinE Classical 是基于 [RhinE](https://github.com/ericzhang12111-cell/RhinE) 的独立开源主题，运行于 **64 位 foobar2000 v2**。从歌单里挑一首交响曲，找到总谱，就能在听音乐时翻谱、做批注。完成识谱后，还可以跟随录音查看当前小节，切到乐团席位图观察各声部的进出。

![ORCH 交响乐模式，弦乐席位随播放位置亮起](docs/images/orchestra.png)

*柴可夫斯基《第六交响曲》第四乐章。画面来自同一录音位置的界面回放，灯光表示根据谱面估算的声部活动。*

## 安装

1. 准备 Windows x64 和 [foobar2000 v2 64 位版](https://www.foobar2000.org/download)。在 [Release](https://github.com/misixipee1108/RhinE-Classical/releases/tag/v1.9.1) 的 **Assets** 中选择 `RhinE-Classical-1.9.1.zip`。GitHub 自动生成的 `Source code` 只供开发使用。
2. 将 ZIP **完整解压**到较短的本地路径，例如 `C:\RhinE`。保存播放列表并退出播放器，双击 **`install.cmd`**，按提示选择含 `foobar2000.exe` 的文件夹。安装程序会切换界面、替换原 Audio Archive 主题文件，并提示安装缺少的 Columns UI 和 JSplitter。
3. 启动播放器，播放一首曲目，打开 **05 总谱**。已有 PDF 时直接点「导入 PDF」即可阅读，无需另装 Python 或配置 API。

> **已有 RhinE 用户**　升级请使用本项目的完整安装包。自改的主题文件和放在主题目录下的时间轴请先另存。谱库与批注存放在播放器配置目录中。恢复原界面可运行 `uninstall.cmd`。[升级与卸载说明](docs/CLASSICAL_INSTALL.md#维护)

## 从一首曲子开始

| 想做的事 | 在哪里操作 |
| --- | --- |
| 获取总谱 | 「05 总谱 → 获取当前总谱」。首次选择保存位置，遇到 IMSLP 提示时在内置窗口完成验证，需要 Microsoft Edge WebView2 Runtime。 |
| 从歌单批量找谱 | 点「从歌单选曲」，搜索「柴六」或「马四」，勾选乐章后点「获取所选」。程序会尝试把同一作品的乐章合并，复用已找到的 PDF。在「下载与谱库」查看进度、处理待验证项或换版本。 |
| 阅读和标注 | 整页模式按屏幕宽度横排多页。用 `Ctrl` 加滚轮放大后可纵向滚动。打开画笔即可在谱面上标记，`Ctrl+Z` 撤销。批注单独保存，原 PDF 保持不变。 |
| 反复听一段 | 用 A–B 循环和书签重听片段。乐团视图中点选乐器组，可查看已有的活动时间轴，跳到上一次或下一次进入。 |

![宽屏并排展示两页总谱，橙色区域标出估算的播放位置](docs/images/reader.png)

*同一时刻的阅读视图。示例为柴可夫斯基《第六交响曲》，P. Jurgenson 约 1901 年版，[IMSLP #105425](https://imslp.org/wiki/Symphony_No.6,_Op.74_(Tchaikovsky,_Pyotr))。安装包不附带谱本或录音。*

## 让总谱和乐团跟随播放

**首次使用跟随功能**需要安装本地识谱组件。准备含 Python Launcher 和 Tcl/Tk 的 [Python 3.12 x64](https://www.python.org/downloads/windows/)，预留数 GB 空间。在「05 总谱 → 更多 → 识谱任务」点「安装识谱组件」，按提示联网下载 NoteLens、模型和依赖。

1. **识谱**　把 PDF 加入谱库，勾选作品并点「本地识谱」。多乐章作品会自动分段。若提示「待分章」，点「确认乐章」核对起始页。想让后续新增总谱自动处理，可在「存储位置」勾选「导入或下载后，自动批量识谱」。
2. **跟随**　播放已关联的乐章，点「开始跟随」。首次对齐录音需要一些时间。手动翻页或批注时跟随会暂停，点「继续跟随」即可回到播放位置。偏移明显时，右键点击正在演奏的小节，选择「从这里跟随播放」。
3. **看乐团**　直接打开「04 信号 → ORCH → 交响乐」。可在「查看总谱」与「查看乐团」之间切换，播放进度保持不变。

跟随位置来自谱面识别和录音对齐。扫描件、手稿、反复和版本删节都可能影响结果。建议从**一条音轨对应一个乐章**的录音开始。只有页级定位时，界面显示「估算翻页」，不点亮缺乏依据的声部。

## 数据与可选服务

- **本机处理**　阅读、批注、本地识谱和录音对齐都可在本机完成。识谱器会生成 MusicXML，供定位和乐团高亮使用。
- **在线找谱**　查找时会访问 IMSLP 等目录，网站可能再次要求验证。请遵守来源网站的使用条件，按所在地区和谱本授权使用。[批量获取与 CD 曲目单](docs/SCORE_ACQUISITION.md)
- **API 辅助**　默认关闭。在「05 总谱 → API 设置」分别配置曲目匹配与总谱识别。启用后可按功能发送筛选后的标签、曲目单、候选页眉、谱面局部或识别摘要，可能产生费用。请勿在 Issues 中粘贴密钥、登录信息或完整播放器配置。

## 来源与致谢

- **主题与美术**　沿用 [RhinE](https://github.com/ericzhang12111-cell/RhinE) 的档案终端、瑞士排版和单色强调。设计脉络包括《明日方舟》[莱茵生命特别映像](https://www.bilibili.com/video/BV1rr4y1b7sz/)、[RhineLabUI](https://github.com/LBEILC/RhineLabUI) 和 [Rhine Music Demo](https://github.com/RonaldDeng/Rhine-Music-Demo)。乐团舞台以 Blender 分层渲染，按谱面数据驱动灯光。
- **播放器与谱面**　[foobar2000](https://www.foobar2000.org/) · [Columns UI](https://github.com/reupen/columns_ui) · [JSplitter](https://github.com/dima-lur/jsplitter) · [IMSLP](https://imslp.org/) · [PDFium](https://github.com/pypdfium2-team/pypdfium2)
- **识谱与对齐**　[NoteLens](https://github.com/2033672081-glitch/NoteLens) · [Copista-28m](https://huggingface.co/kobimusic/copista-28m) · [music21](https://www.music21.org/) · [SciPy](https://scipy.org/)

[完整致谢与第三方许可](docs/CREDITS.md)　·　[MIT 许可](LICENSE)　·　[从源码构建](docs/BUILD.md)　·　[反馈问题](https://github.com/misixipee1108/RhinE-Classical/issues)
