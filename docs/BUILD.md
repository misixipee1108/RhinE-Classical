# 从源码构建 RhinE Classical 1.9.1

[安装与使用](CLASSICAL_INSTALL.md) · [依赖和许可](CREDITS.md)

普通用户请直接下载 [Windows 安装包](https://github.com/misixipee1108/RhinE-Classical/releases/download/v1.9.1/RhinE-Classical-1.9.1.zip)。GitHub 自动生成的源码压缩包不含嵌入式 Python、编译好的浏览器组件或原主题的整套渲染资源。

## 源码范围

本仓库提供 1.9.1 的公开源码快照。包含主题脚本、Classical 舞台与布局、阅读器、识谱接入、音频对齐、WebView2 组件源码、安装及打包脚本。个人录音索引为空。其余基础资源取自 [RhinE 1.9.1 上游提交](https://github.com/ericzhang12111-cell/RhinE/tree/13a5d0875eaba441dba201c057cdcaed8b38cdb3)。

原始发布构建的提交标识为 `393a9ceb26c4d2c52cd4c77cc45482c64925ca38`，功能基线为 `240a9b2`。公开快照去除了本地测试记录和个人路径，使用单独的 Git 历史。构建脚本把当前提交号写入 ZIP 注释，文件时间取自当前提交，因此从公开仓库重新构建时整个压缩包的摘要会变化。可以比较包内的 `manifest.json` 核对载荷。

## Windows x64 构建环境

准备 Git、PowerShell、含 Tcl/Tk 的 CPython 3.14 x64 和 .NET Framework x64 编译器。正式包使用 Python 3.14.6。请在较短的工作路径中操作，下面示例会创建两个并列的源码目录。

```powershell
git clone --branch v1.9.1 https://github.com/misixipee1108/RhinE-Classical.git
git clone https://github.com/ericzhang12111-cell/RhinE.git
git -C RhinE checkout --detach 13a5d0875eaba441dba201c057cdcaed8b38cdb3
Set-Location RhinE-Classical
py -3.14 -m venv tools/classical/.venv
$python = './tools/classical/.venv/Scripts/python.exe'
& $python -m pip install -r tools/classical/requirements.txt -r tools/classical/score_reader/requirements.txt Pillow==13.0.0
./tools/classical/setup-score-browser.ps1
```

浏览器构建脚本从 NuGet 下载固定版本的 WebView2 SDK。可传入 `-PackagePath` 使用本地 SDK 包。不同位置的基础主题可通过打包命令的 `--base` 参数指定，路径应指向含 `VERSION` 的 `theme` 目录。

## 测试与打包

```powershell
$env:TEMP = $env:TMP = (New-Item -ItemType Directory -Force .classical-test).FullName
& $python -B -X utf8 -m unittest discover -s tools/classical -p 'test_*.py'
& $python -B -X utf8 tools/classical/package_release.py
& $python -B -X utf8 tools/classical/test_release_package.py
```

产物位于 `dist/`。安装包测试使用独立配置，检查清单、字体、API 设置窗口、PDF 导入与渲染、WebView2 和空录音索引。需要在本机安装 WebView2 Runtime。自动测试没有登录 IMSLP 或调用付费模型。

[识谱组件安装脚本](../tools/classical/install-recognition.cmd)供用户按需使用。它在独立的 Python 3.12 环境中安装 [NoteLens 及模型](../tools/classical/setup_notelens.py)。常规打包无需下载模型。

## 运行路径

- `theme/js/stage.js` 加载主题，`theme/js/concert.js` 和 `theme/js/lib/classical-hall-*.js` 绘制乐团。
- `theme/js/lib/classical-score-*.js` 负责选曲、阅读和跟随，`tools/classical/score_reader/worker.py` 执行本地任务。
- `tools/classical/score-browser/` 提供 IMSLP 验证窗口。请勿提交个人播放器配置、会话目录、API 密钥、录音或私有谱本。
