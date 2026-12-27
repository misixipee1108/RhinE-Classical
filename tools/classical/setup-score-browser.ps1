# Builds the local WinForms helper. No changes to the player or the system browser.
param([string]$PackagePath)
$ErrorActionPreference='Stop'
$version='1.0.3912.50'
$expected='8DD696301D8E5AD8389F26B636329BBF35754B793974E82168B1F6DDA234EB07'
$runtime=Join-Path $PSScriptRoot 'runtime'
$folder=Join-Path $runtime 'score-browser'
$src=Join-Path $PSScriptRoot 'score-browser'
$compiler=Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $compiler)) {throw 'The x64 .NET Framework compiler is required.'}
New-Item -ItemType Directory -Path $folder -Force | Out-Null
if (!$PackagePath) {
    $PackagePath=Join-Path $runtime "webview2.$version.nupkg"
    if (!(Test-Path -LiteralPath $PackagePath)) {
        Invoke-WebRequest -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $PackagePath -TimeoutSec 150
    }
}
if ((Get-FileHash -LiteralPath $PackagePath -Algorithm SHA256).Hash -ne $expected) {throw 'WebView2 SDK checksum mismatch'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $PackagePath).Path)
try {
    foreach ($entry in @('lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll','runtimes/win-x64/native/WebView2Loader.dll','LICENSE.txt')) {
        $target=Join-Path $folder ([IO.Path]::GetFileName($entry))
        [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry($entry),$target,$true)
    }
} finally { $zip.Dispose() }
$exe=Join-Path $folder 'RhinE.ScoreBrowser.exe'
& $compiler /nologo /target:exe /platform:x64 /optimize+ /codepage:65001 "/out:$exe" "/reference:$folder\Microsoft.Web.WebView2.Core.dll" "/reference:$folder\Microsoft.Web.WebView2.WinForms.dll" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll "/resource:$src\landing.js,landing.js" "/resource:$src\catalog.js,catalog.js" "$src\ScoreBrowser.cs"
if($LASTEXITCODE -ne 0) {throw 'Score browser build failed'}
& $exe --version
if($LASTEXITCODE -ne 0) {throw 'Install Microsoft Edge WebView2 Runtime (x64), then retry.'}
Write-Output "Ready: $exe"
