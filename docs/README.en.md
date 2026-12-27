# RhinE Classical

RhinE Classical is a classical music extension for foobar2000, distributed as a complete [RhinE](https://github.com/ericzhang12111-cell/RhinE) theme. It aligns a recording with the measures in an orchestral score. The score reader follows playback, while the orchestra view highlights the sections playing at the current position.

**[Download 1.9.1 for Windows x64 · 814.2 MiB](https://github.com/misixipee1108/RhinE-Classical/releases/download/v1.9.1/RhinE-Classical-1.9.1.zip)** · [Releases](https://github.com/misixipee1108/RhinE-Classical/releases) · [Installation guide in Chinese](CLASSICAL_INSTALL.md) · [Report an issue](https://github.com/misixipee1108/RhinE-Classical/issues) · [简体中文](../README.md)

## Features

| Feature | Description |
| --- | --- |
| Score acquisition | Match tracks to IMSLP scores using composer, catalogue number, track title and album metadata. Download selected works or an entire playlist. Multiple movements can share a single PDF. |
| Reading and annotation | Read PDF pages side by side, zoom in for continuous vertical scrolling and annotate individual passages. Annotations are stored separately from the PDF. |
| Optical music recognition (OMR) | Detect staves, measures and notes, then generate MusicXML for each movement. Process batches locally or configure an optional model API. |
| Score synchronization | Highlight the estimated current measure, turn pages automatically and reposition the highlight after seeking. Manual calibration adjusts the offset. |
| Synchronized orchestra highlighting | See active instrument sections in the ORCH seating plan. Use the section timeline to navigate between entrances, set an A–B loop or save a passage as a bookmark. |

## Requirements

| Component | Requirement |
| --- | --- |
| System and player | Windows 10 or 11 x64 and [64-bit foobar2000 v2](https://www.foobar2000.org/download). Standard and portable installations are supported. |
| Interface | Columns UI and JSplitter. If either component is missing, setup offers to download Columns UI 3.7.0 and JSplitter 3.9.4 as needed. |
| Online score acquisition | Internet access. The embedded IMSLP verification window requires Microsoft Edge WebView2 Runtime. |
| Recognition and synchronization | Generating alignment data from PDFs requires [64-bit Python 3.12](https://www.python.org/downloads/windows/) with the Python Launcher and Tcl/Tk. The PDF reader is included. |
| Free disk space | Allow **3 GB** for the base installation or **8 GB total** with recognition, including dependencies, models and installation caches. Your score library and subsequent processing caches require additional space. |

These estimates assume the ZIP, extraction folder and player profile are on the same drive. The ZIP is 814.2 MiB, the extracted folder is 852.1 MiB and setup copies approximately 851.6 MiB to the player profile.

## Installation

1. Install 64-bit foobar2000 v2 and close the player. Download and extract the entire `RhinE-Classical-1.9.1.zip` archive.
2. Run `install.cmd`. If prompted, select the folder containing `foobar2000.exe`. Follow the prompts to install components and import the layout. Upgrading from RhinE replaces the existing Audio Archive theme files.
3. For local recognition, install Python as specified above. Open **05 总谱 → 更多 → 识谱任务 → 安装识谱组件** and confirm the download of the dependencies and models.

## Usage

### Import or download a score

Play a recording and open **05 总谱**. Select **导入 PDF** to associate a local file or **获取当前总谱** to search IMSLP. For a batch, open **从歌单选曲**, select the tracks and click **获取所选**. The **下载与谱库** view lists downloads, pending verification requests and available editions. If IMSLP requests verification, complete it in the embedded window to resume the queue.

Use the left and right arrow keys to turn pages and `Ctrl` + mouse wheel to zoom. Select **画笔** to annotate a page and press `Ctrl+Z` to undo.

### Recognition and score synchronization

1. Add an imported PDF to the library with **更多 → 当前 PDF 加入谱库**. Downloaded scores are added automatically.
2. Open **更多 → 识谱任务**, select the work and choose **本地识谱**. If the status is **待分章**, use **确认乐章** to check the first page of each movement.
3. Play the corresponding movement as a separate track. Click **开始跟随** in the task list or **跟随播放** in the reader. The first synchronization analyzes the recording locally and caches the alignment.
4. To correct drift, right-click the measure currently playing and select **从这里跟随播放**. Manual page turns and annotations pause automatic following. Select **继续跟随** to resume.

Enable **导入或下载后，自动批量识谱** under **存储位置** to process new scores automatically. Recognition runs locally by default. **05 总谱 → API 设置** provides separate options for track matching and assisted score recognition.

### Synchronized orchestra highlighting

Play a recording linked to a recognized score and open **04 信号 → ORCH → 交响乐**. Select a section to display its timeline, then use **上次进入** or **下次进入** to seek to its previous or next entrance. Switching between **查看总谱** and **查看乐团** preserves the playback position.

Scan quality, repeats and differences between editions and performances affect synchronization. If only the page range is available, the reader estimates page turns from the movement duration and leaves section highlighting off.

[Batch acquisition and CD images](SCORE_ACQUISITION.md) · [API settings](SCORE_ACQUISITION.md#配置识谱-api) · [Upgrades and removal](CLASSICAL_INSTALL.md#维护) · [Build from source](BUILD.md)

## Credits

The interface follows [RhinE](https://github.com/ericzhang12111-cell/RhinE)'s archive terminal design, Swiss grid typography and single accent color. Visual references include the [Arknights Rhine Lab feature](https://www.bilibili.com/video/BV1rr4y1b7sz/), [RhineLabUI](https://github.com/LBEILC/RhineLabUI) and [Rhine Music Demo](https://github.com/RonaldDeng/Rhine-Music-Demo). The orchestra stage uses layered [Blender](https://www.blender.org/) renders.

- **Player and interface** — [foobar2000](https://www.foobar2000.org/), [Columns UI](https://github.com/reupen/columns_ui), [JSplitter](https://github.com/dima-lur/jsplitter)
- **Scores and recognition** — [IMSLP](https://imslp.org/), [pypdfium2](https://github.com/pypdfium2-team/pypdfium2), [NoteLens](https://github.com/2033672081-glitch/NoteLens), [Copista-28m](https://huggingface.co/kobimusic/copista-28m)
- **Score alignment** — [music21](https://www.music21.org/), [SciPy](https://scipy.org/)

[Full credits and third-party licenses](CREDITS.md) · [MIT license](../LICENSE)
