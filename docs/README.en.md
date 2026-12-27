# RhinE Classical

Read an orchestral score while you listen. Follow the estimated position in the music, then switch to the orchestra view to see which sections are playing.

**[Download 1.9.1 for Windows x64 · 814 MiB](https://github.com/misixipee1108/RhinE-Classical/releases/download/v1.9.1/RhinE-Classical-1.9.1.zip)** · [Releases](https://github.com/misixipee1108/RhinE-Classical/releases) · [简体中文](../README.md) · [Credits](CREDITS.md)

An independently maintained classical music theme for **64-bit foobar2000 v2**, built on [RhinE](https://github.com/ericzhang12111-cell/RhinE). The screenshots below replay the same point in the finale of Tchaikovsky’s Sixth Symphony. The reader shows an excerpt from the P. Jurgenson edition, circa 1901, IMSLP #105425.

![Orchestral sections at the current playback position](images/orchestra.png)

## Install

1. Install [foobar2000 v2, 64-bit](https://www.foobar2000.org/download) on Windows x64. Select **RhinE-Classical-1.9.1.zip** under release assets. GitHub’s source archives are for development.
2. Save your changes and exit the player. Extract the **entire** ZIP to a short local path and run `install.cmd`. Choose the folder containing `foobar2000.exe`. The installer switches layouts and replaces existing Audio Archive theme files. Save any custom edits in that folder first. Missing Columns UI and JSplitter components can be downloaded during setup.
3. Select a recording, open **05 总谱** (Score) and choose **导入 PDF** to read a local score. The reader is included. Many Classical controls use Chinese labels.

## Listen with a score

- **Find music.** Use **获取当前总谱** for the current recording or **从歌单选曲** to select tracks from a playlist. The app groups movements and reuses available PDFs. When IMSLP asks for verification, complete it in the built-in WebView2 window. Pending jobs are listed under **下载与谱库**. Access and use depend on the source and your location.
- **Read and annotate.** Full pages sit side by side. Zoom with Ctrl + mouse wheel for vertical scrolling. Select **画笔** to draw, and use Ctrl + Z to undo. Annotations are stored separately from the PDF.
- **Install optional recognition.** For playback following, install 64-bit Python 3.12 with the Python Launcher and Tcl/Tk. Select **05 总谱 → 更多 → 识谱任务 → 安装识谱组件**. The installer downloads NoteLens, Copista model weights and dependencies. Allow several GB of disk space.
- **Follow playback.** Add the score to the library. Under **识谱任务**, select the score and click **本地识谱**. Confirm uncertain movement boundaries if prompted. Play the associated track and select **开始跟随**. Right-click a measure and choose **从这里跟随播放** to correct drift. **继续跟随** resumes after manual navigation.
- **Watch the orchestra.** Open **04 信号 → ORCH → 交响乐**. Select a section to inspect the activity timeline. Highlights come from the recognized score aligned to the recording. If the result supports page timing only, the view omits section cues.

![Two score pages and a highlighted passage](images/reader.png)

One track per movement gives the clearest starting point. Poor scans, repeats, cuts and different editions can affect alignment. A–B loops and bookmarks let you revisit a passage.

## Privacy and updates

The reader, local recognition and alignment work without an API key. Online matching uses external score catalogues. Optional model requests are off by default. **API 设置** lets you choose a provider. Depending on your choices, requests may contain selected tags, booklet text or images, score excerpts or recognition summaries. Provider charges may apply. Do not include credentials, cookies or a full player profile in issue reports.

Use full packages from this project for updates. Run `uninstall.cmd` to restore the player interface. Your score library and annotations stay in the profile.

[Build from source](BUILD.md) · [MIT license](../LICENSE) · [Projects, visual references and third-party licenses](CREDITS.md) · [Report an issue](https://github.com/misixipee1108/RhinE-Classical/issues)
