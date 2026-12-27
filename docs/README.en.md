# RhinE Classical

Follow an orchestral score while you listen in foobar2000. Switch to the orchestra view and watch the sections light up as they come in.

**[Download 1.9.1 for Windows x64 · 814 MiB](https://github.com/misixipee1108/RhinE-Classical/releases/download/v1.9.1/RhinE-Classical-1.9.1.zip)** · [Releases](https://github.com/misixipee1108/RhinE-Classical/releases) · [简体中文](../README.md) · [Credits](CREDITS.md)

![The orchestra view during the finale of Tchaikovsky’s Sixth Symphony](images/orchestra.png)

*The violas, cellos and double basses are playing here in the finale of Tchaikovsky’s Sixth Symphony.*

## Install

Install [64-bit foobar2000 v2](https://www.foobar2000.org/download) on Windows, then close the player. Extract the ZIP, run `install.cmd` and select the folder containing `foobar2000.exe`. Setup will offer to install Columns UI and JSplitter if you need them.

If you already use RhinE, setup replaces the existing Audio Archive theme files. Run `uninstall.cmd` to restore your previous layout.

## Pick a recording

Play a movement and open **05 总谱** (Score). Choose **导入 PDF** to open a score you already have, or **获取当前总谱** to look it up on IMSLP.

To find scores for several tracks, choose **从歌单选曲**, select the tracks you want and click **获取所选**. Movements from the same work can share a PDF. Open **下载与谱库** to check downloads, finish verification or switch editions.

![The current measure highlighted in a two-page view](images/reader.png)

*The same passage in the score. P. Jurgenson edition, circa 1901, [IMSLP #105425](https://imslp.org/wiki/Symphony_No.6,_Op.74_(Tchaikovsky,_Pyotr)).*

Full pages sit side by side on a wide screen. Zoom in with `Ctrl` + mouse wheel to scroll vertically. Choose **画笔** to mark a passage and press `Ctrl+Z` to undo. The player saves your annotations separately from the PDF.

## Follow the score

For your first listen, try a recording with one track per movement.

1. **Set up recognition.** Install [64-bit Python 3.12](https://www.python.org/downloads/windows/) with the Python Launcher and Tcl/Tk. Open **05 总谱 → 更多 → 识谱任务** and select **安装识谱组件**. The first download takes a few GB.
2. **Process the score.** For a local file, choose **更多 → 当前 PDF 加入谱库** to add it to your library. In **识谱任务**, select the work and click **本地识谱**. If you see **待分章**, use **确认乐章** to check where each movement begins.
3. **Start listening.** Play the matching track and click **开始跟随**. The orange highlight follows the music and pages turn automatically. If you browse ahead or stop to annotate a passage, click **继续跟随** to return to the music.

If the highlight drifts, right-click the measure you hear and choose **从这里跟随播放**. When only page positions are available, the player estimates page turns from the length of the movement.

To process new scores automatically, open **存储位置** and select **导入或下载后，自动批量识谱**.

## Listen for a section

Open **04 信号 → ORCH → 交响乐**. To follow the horns, for example, click their seats and choose **上次进入** or **下次进入** to jump to their previous or next entrance. Use an A–B loop to hear a phrase again or bookmark it for later.

Recognition and alignment run locally by default. For tricky album tags or hard-to-read movement headings, you can connect your own model under **05 总谱 → API 设置**.

## Credits

RhinE Classical builds on [RhinE](https://github.com/ericzhang12111-cell/RhinE). Its visual roots include [RhineLabUI](https://github.com/LBEILC/RhineLabUI) and [Rhine Music Demo](https://github.com/RonaldDeng/Rhine-Music-Demo). Score recognition uses [NoteLens](https://github.com/2033672081-glitch/NoteLens) and [Copista-28m](https://huggingface.co/kobimusic/copista-28m).

[Projects, art references and licenses](CREDITS.md) · [MIT license](../LICENSE) · [Build from source](BUILD.md) · [Report an issue](https://github.com/misixipee1108/RhinE-Classical/issues)
