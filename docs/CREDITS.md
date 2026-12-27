# 项目来源、设计参考与第三方组件

[返回主页](../README.md) · [安装说明](CLASSICAL_INSTALL.md) · [English](README.en.md)

RhinE Classical 是独立维护的社区项目。以下分别列出沿用的代码与美术、视觉参考、资料来源和运行依赖。文中项目名称、商标及作品归各自权利人所有。

## 从哪里开始

本项目基于 [ericzhang12111-cell / RhinE — An Audio Archive](https://github.com/ericzhang12111-cell/RhinE/tree/13a5d0875eaba441dba201c057cdcaed8b38cdb3)。保留了原主题的档案陈列、播放列表、歌词、信号与外观系统，并沿用其字体、图形资源和安装流程。Classical 分支增加总谱获取、批注、识谱、跟随播放、乐团座次与片段聆听。

感谢原作者和 [RhinE 贡献者](https://github.com/ericzhang12111-cell/RhinE/graphs/contributors)，包括 [CocytusChen](https://github.com/CocytusChen)、[Xuduxiu](https://github.com/Xuduxiu) 和 [RiBunsyou](https://github.com/RiBunsyou)。上游[设计与署名](https://github.com/ericzhang12111-cell/RhinE/blob/13a5d0875eaba441dba201c057cdcaed8b38cdb3/README.md)及[组件说明](https://github.com/ericzhang12111-cell/RhinE/blob/13a5d0875eaba441dba201c057cdcaed8b38cdb3/GUIDE.md#credits-and-licence)保留了各项工作的出处。

## 视觉设计

- **档案终端的视觉脉络**　鹰角网络《明日方舟》特别映像[《莱茵生命：访问》](https://www.bilibili.com/video/BV1rr4y1b7sz/)、[路北路陈 · RhineLabUI](https://github.com/LBEILC/RhineLabUI) 与 [Ronald没有魔杖 · Rhine Music Demo](https://github.com/RonaldDeng/Rhine-Music-Demo) 是上游列出的设计参考。这里将它们作为灵感来源列出，播放器无需安装这些项目。
- **排版与色彩**　沿用 RhinE 的瑞士风格网格、编号导航与低彩度界面。总谱里用强调色同时标记播放位置和可操作的主按钮，舞台用同一套配色表现声部进入。英文字体为 [Geist Mono](https://github.com/vercel/geist-font)、[Oxanium](https://github.com/sevmeyer/oxanium)、[Chakra Petch](https://github.com/m4rc1e/Chakra-Petch)，中文沿用系统回退。三套字体的 SIL Open Font License 文本随包位于 `assets/fonts/`。
- **乐团舞台**　使用 [Blender](https://www.blender.org/) 制作分层的弧形舞台、木质承台和座席，播放器根据活动时间轴绘制灯光。分组和排布参考 [St. Louis Symphony Orchestra 座次图](https://www.slso.org/globalassets/education/instrument-playground-online/200325_j_ip-online-orch-seating-chart-v4_blank.pdf)、[Des Moines Symphony 教学指南第 3 页](https://dmsymphony.org/upl/downloads/library/youth-concerts-2026-teachers-resource-guide.pdf#page=3) 和 [Detroit Symphony Orchestra 教学资料第 12 页](https://res.cloudinary.com/detroit-symphony-orchestra/image/upload/v1580937211/Uploads/pdfs/17-18_ECS_2_Around_the_World_in_45_Minutes_Resource_Guide.pdf#page=12)。示意座次不代表某一场演出的实际安排。

## 技术与资源

| 用途 | 项目及贡献 |
| --- | --- |
| 播放与界面 | [foobar2000](https://www.foobar2000.org/) 提供播放、录音标签和播放列表。[Columns UI](https://github.com/reupen/columns_ui) 负责布局，[JSplitter](https://github.com/dima-lur/jsplitter) 承载脚本面板。播放器另装，安装程序会按需获取对应组件。 |
| 总谱目录与网页 | 优先查找 [IMSLP](https://imslp.org/)，也可从 [Wikimedia Commons](https://commons.wikimedia.org/) 和 [Internet Archive](https://archive.org/) 查找可用谱本。验证窗口使用 [Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)。 |
| 阅读与图像处理 | 安装包包含 [CPython](https://www.python.org/)、[Tcl/Tk](https://www.tcl-lang.org/)、[pypdfium2 / PDFium](https://github.com/pypdfium2-team/pypdfium2) 和 [Pillow](https://python-pillow.org/)，用于 PDF 渲染、图片处理和设置窗口。 |
| 可选本地识谱 | [NoteLens v1.0.4](https://github.com/2033672081-glitch/NoteLens/releases/tag/v1.0.4) 提供管弦乐识谱流程及适配代码。[KobiMusic / Copisteria](https://github.com/kobimusic/copisteria) 和 [Copista-28m 权重](https://huggingface.co/kobimusic/copista-28m) 用于从谱页识别音乐记号。识谱环境还使用 [RapidOCR](https://github.com/RapidAI/RapidOCR)、[ONNX Runtime](https://onnxruntime.ai/)、[PyTorch](https://pytorch.org/)、[OpenCV](https://opencv.org/) 等。 |
| 录音对齐 | [MusicXML](https://www.w3.org/2021/06/musicxml40/) 描述乐谱。[music21](https://www.music21.org/) 处理声部、小节和反复，[SoundFile](https://python-soundfile.readthedocs.io/)、[NumPy](https://numpy.org/) 和 [SciPy](https://scipy.org/) 用于读取音频和处理特征。项目以音高类别特征和动态时间规整估算录音位置。 |
| 可选模型 | 提供 [DeepSeek](https://www.deepseek.com/) 预设和自定义兼容接口。图像请求需要所选模型支持视觉输入，费用与数据处理由用户选择的服务决定。 |
| 原主题歌词功能 | 沿用上游的 [LRCLIB](https://lrclib.net/) 与[网易云音乐](https://music.163.com/) 在线歌词来源。 |

## 许可与示例

本仓库主题及项目代码沿用 [MIT 许可](../LICENSE)，保留原作者版权声明。第三方软件、字体、模型及谱本分别适用各自的许可。阅读器组件的许可文件随安装包放在 `reader/python/` 和 `reader/runtime/score-browser/` 等目录。

[NoteLens 的许可](https://github.com/2033672081-glitch/NoteLens/blob/v1.0.4/LICENSE)为 AGPL-3.0。可选安装脚本从固定版本获取所需源码，并保留 [NoteLens 所含 Copisteria 许可](https://github.com/2033672081-glitch/NoteLens/blob/v1.0.4/vendor/copisteria/LICENSE)。下载地址、版本和模型校验见 [setup_notelens.py](../tools/classical/setup_notelens.py) 及 [notelens.py](../tools/classical/score_reader/notelens.py)。发布 ZIP 内不含 NoteLens 源码和模型权重。

主页中的两幅界面图来自本版本的模拟回放。阅读图展示柴可夫斯基《第六交响曲》第四乐章，P. Jurgenson 约 1901 年版，IMSLP 文件编号 [105425](https://imslp.org/wiki/Symphony_No.6,_Op.74_(Tchaikovsky,_Pyotr))。示例录音与完整 PDF 未随项目分发。
