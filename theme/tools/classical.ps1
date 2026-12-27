# Used by the installer and the isolated package test. No machine-specific paths.
function Test-ClassicalPackage([string]$SourceRoot) {
    $manifest = Join-Path $SourceRoot 'manifest.json'
    if (!(Test-Path -LiteralPath $manifest -PathType Leaf)) {throw 'Missing manifest.json. Extract the complete Classical release.'}
    $entries = Get-Content -Raw -Encoding UTF8 -LiteralPath $manifest | ConvertFrom-Json
    foreach ($required in @('columns/audio-archive.fcl','tools/fonts.ps1','js/stage.js','js/lib/classical-score-acquisition.js',
        'assets/fonts/GeistMono-Regular.ttf','assets/fonts/Oxanium-Regular.ttf','assets/fonts/ChakraPetch-Regular.ttf',
        'reader/python/python.exe','reader/score_reader/worker.py','reader/score_reader/dialogs.py',
        'reader/runtime/score-browser/RhinE.ScoreBrowser.exe','reader/install-recognition.cmd')) {
        if (!$entries.PSObject.Properties[$required]) {throw "Missing required entry: $required"}
    }
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        foreach ($entry in $entries.PSObject.Properties) {
            if ($entry.Name -match '(^/|:|\\|(^|/)\.\.(/|$))') {throw "Invalid path: $($entry.Name)"}
            $stream = [IO.File]::OpenRead((Join-Path $SourceRoot $entry.Name))
            try { $hash = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','') }
            finally { $stream.Dispose() }
            if ($hash -ne $entry.Value) {throw "File verification failed: $($entry.Name)"}
        }
    } finally { $sha.Dispose() }
}

function Copy-ClassicalFiles([string]$SourceRoot,[string]$ProfileRoot) {
    # The user library, saved keys and optional models are outside the replaceable theme.
    $themeDir=Join-Path $ProfileRoot 'themes\audio-archive'
    $readerDir=Join-Path $ProfileRoot 'audio-archive-classical'
    New-Item -ItemType Directory -Path $themeDir,$readerDir -Force | Out-Null
    foreach ($part in 'js','tokens','columns','assets','README.md','LICENSE','VERSION') {
        Copy-Item -LiteralPath (Join-Path $SourceRoot $part) -Destination $themeDir -Recurse -Force
    }
    Get-ChildItem -LiteralPath (Join-Path $SourceRoot 'reader') | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination $readerDir -Recurse -Force
    }
    $config = [ordered]@{
        schema_version=1
        reader_only=$true
        python=Join-Path $readerDir 'python\python.exe'
        worker=Join-Path $readerDir 'score_reader\worker.py'
        recognition_setup=Join-Path $readerDir 'install-recognition.cmd'
    }
    & $config.python -B -c "import tkinter, ssl, PIL.Image, pypdfium2; assert str(pypdfium2.PYPDFIUM_INFO.version)=='5.14.0'"
    if ($LASTEXITCODE -ne 0) {throw 'Score runtime verification failed'}
    [IO.File]::WriteAllText((Join-Path $ProfileRoot 'audio-archive-score-runtime.json'),($config | ConvertTo-Json),[Text.UTF8Encoding]::new($false))
}
