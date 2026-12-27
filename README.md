# RhinE Classical

RhinE Classical 是基于 [RhinE](https://github.com/ericzhang12111-cell/RhinE) 的 foobar2000 古典音乐欣赏插件，以完整主题包的形式发布。

插件通过乐谱识别和录音对齐实现**曲谱同步**与**乐团同步高亮**。播放时，总谱标出当前小节，乐团座次图显示正在演奏的乐器组。

**[下载 RhinE Classical 1.9.1（Windows x64，814.2 MiB）](https://github.com/misixipee1108/RhinE-Classical/releases/download/v1.9.1/RhinE-Classical-1.9.1.zip)** · [版本记录](https://github.com/misixipee1108/RhinE-Classical/releases) · [安装指南](docs/CLASSICAL_INSTALL.md) · [问题反馈](https://github.com/misixipee1108/RhinE-Classical/issues) · [English](docs/README.en.md)

## 主要功能

| 功能 | 说明 |
| --- | --- |
| 总谱获取与管理 | 根据作曲家、作品号、曲名和专辑等信息从 IMSLP 匹配总谱。支持批量选曲、整张歌单下载，以及同一作品的多个乐章共用一份总谱。 |
| 总谱阅读与批注 | 支持本地 PDF 导入、横向多页排版、放大后纵向滚动和手写批注。批注单独保存，保留原始 PDF。 |
| 光学乐谱识别（OMR） | 识别总谱中的谱表、小节和音符，按乐章生成 MusicXML。支持本地批量识谱，也可配置模型 API 辅助识别。 |
| 曲谱同步 | 根据录音与总谱的对齐结果高亮当前小节、自动翻页。拖动播放进度时重新定位，支持手动校准。 |
| 乐团同步高亮 | 在 ORCH 乐团座次图中标示当前演奏的乐器组。可通过声部时间轴定位上一次或下一次进入，设置 A–B 循环并保存片段书签。 |

## 安装要求

| 项目 | 要求 |
| --- | --- |
| 操作系统与播放器 | Windows 10 或 11 x64，[foobar2000 v2 64 位](https://www.foobar2000.org/download)，支持标准安装和便携安装。 |
| 界面组件 | Columns UI 和 JSplitter。安装程序按需下载 Columns UI 3.7.0 和 JSplitter 3.9.4。 |
| 在线获取总谱 | 需要网络连接。IMSLP 的内置验证窗口使用 Microsoft Edge WebView2 Runtime。 |
| 本地识谱与同步 | 从 PDF 生成同步数据需另装 [Python 3.12 x64](https://www.python.org/downloads/windows/)，安装时勾选 Python Launcher 和 Tcl/Tk。PDF 阅读器已随包提供。 |
| 可用磁盘空间 | 基础安装建议预留 **3 GB**。同时安装识谱组件建议共预留 **8 GB**，含依赖、模型和安装缓存。个人谱库及后续识谱缓存另计。 |

以上空间按安装包、解压目录和播放器配置目录位于同一磁盘估算。分盘安装时，参见[磁盘空间说明](docs/CLASSICAL_INSTALL.md#磁盘空间)。

## 安装步骤

1. 安装 64 位 foobar2000 v2，退出播放器。下载并完整解压 `RhinE-Classical-1.9.1.zip`。
2. 双击解压目录中的 `install.cmd`。如需指定安装位置，选择包含 `foobar2000.exe` 的文件夹，按提示安装组件并导入界面布局。从 RhinE 升级会替换原有的 Audio Archive 主题文件。
3. 启用本地识谱时，先安装上述 Python 环境，再进入 **05 总谱 → 更多 → 识谱任务 → 安装识谱组件**，确认联网下载依赖与模型。

## 使用方法

### 导入或下载总谱

播放录音，进入 **05 总谱**。选择「导入 PDF」关联本地文件，或选择「获取当前总谱」从 IMSLP 查找。批量获取时，进入「从歌单选曲」，勾选曲目后点击「获取所选」。「下载与谱库」集中显示下载进度、待验证任务和可用版本。IMSLP 要求验证时，在内置窗口完成验证后，下载会自动继续。

阅读时使用左右方向键翻页，按住 `Ctrl` 滚动鼠标滚轮缩放。选择「画笔」添加批注，按 `Ctrl+Z` 撤销。

### 识谱与曲谱同步

1. **加入谱库**　本地导入的总谱可通过「更多 → 当前 PDF 加入谱库」添加。在线下载的总谱自动入库。
2. **识别乐章**　在「更多 → 识谱任务」中勾选作品，点击「本地识谱」。若任务显示「待分章」，点击「确认乐章」核对各乐章的起始页。
3. **开始同步**　播放对应乐章的独立音轨。在「识谱任务」中点击「开始跟随」，或在阅读页点击「跟随播放」。首次同步时，插件在本机分析录音并缓存对齐结果。
4. **校准位置**　若高亮与演奏进度有偏差，右键点击当前演奏的小节，选择「从这里跟随播放」。手动翻页或批注会暂停页面跟随，点击「继续跟随」可恢复。

在「存储位置」中勾选「导入或下载后，自动批量识谱」可自动处理新入库的总谱。默认使用本地识谱，曲目匹配和辅助识谱可在「05 总谱 → API 设置」中分别配置。

### 乐团同步高亮

播放已完成识谱并关联总谱的录音，进入 **04 信号 → ORCH → 交响乐**。点击乐器组查看声部时间轴，选择「上次进入」或「下次进入」跳转到相应位置。通过「查看总谱」和「查看乐团」切换视图时，播放进度保持不变。

小节定位与声部高亮的精度受扫描质量、反复段落和演奏版本影响。仅能确定乐章页段时，插件按乐章时长估算翻页时间，此模式下不生成声部高亮。

[批量获取与整轨 CD](docs/SCORE_ACQUISITION.md) · [API 配置](docs/SCORE_ACQUISITION.md#配置识谱-api) · [升级与卸载](docs/CLASSICAL_INSTALL.md#维护) · [从源码构建](docs/BUILD.md)

## 项目来源与致谢

RhinE Classical 沿用 [RhinE](https://github.com/ericzhang12111-cell/RhinE) 的档案终端风格、瑞士网格排版和单色强调。视觉设计参考《明日方舟》[莱茵生命特别映像](https://www.bilibili.com/video/BV1rr4y1b7sz/)、[RhineLabUI](https://github.com/LBEILC/RhineLabUI) 和 [Rhine Music Demo](https://github.com/RonaldDeng/Rhine-Music-Demo)。乐团舞台使用 [Blender](https://www.blender.org/) 分层渲染。

- **播放器与界面**　[foobar2000](https://www.foobar2000.org/) · [Columns UI](https://github.com/reupen/columns_ui) · [JSplitter](https://github.com/dima-lur/jsplitter)
- **总谱与识谱**　[IMSLP](https://imslp.org/) · [pypdfium2](https://github.com/pypdfium2-team/pypdfium2) · [NoteLens](https://github.com/2033672081-glitch/NoteLens) · [Copista-28m](https://huggingface.co/kobimusic/copista-28m)
- **乐谱与录音对齐**　[music21](https://www.music21.org/) · [SciPy](https://scipy.org/)

[完整致谢与第三方许可](docs/CREDITS.md) · [MIT 许可](LICENSE)
