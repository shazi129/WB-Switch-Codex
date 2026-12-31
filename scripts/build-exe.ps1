[CmdletBinding()]
param([switch]$Check)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$compiler = Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
    throw 'Install .NET Framework 4.8 with csc.exe to build this launcher.'
}

$dist = Join-Path $root 'dist'
[void][IO.Directory]::CreateDirectory($dist)
$exe = Join-Path $dist 'WB-Switch-Codex.exe'
$manifest = Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$manifest.main = './entry.js'
$manifest | Add-Member -NotePropertyName activationEvents -NotePropertyValue @('onStartupFinished') -Force
$manifest.PSObject.Properties.Remove('scripts')
$temp = [IO.Path]::GetTempFileName()
try {
    [IO.File]::WriteAllText($temp, ($manifest | ConvertTo-Json -Depth 20), [Text.UTF8Encoding]::new($false))
    $options = @('/nologo', '/target:winexe', '/platform:anycpu', '/optimize+', '/codepage:65001',
        '/reference:System.Windows.Forms.dll', "/out:$exe", "/resource:$temp,payload/package.json")

    # Explicit inclusion only. No local profiles, credentials, test output or source tree archives.
    $files = @('src/add.js', 'src/bridge.js', 'src/catalog.js', 'src/codex.js',
        'src/extension.js', 'src/gateway.js', 'src/panel.js', 'src/responses.js',
        'doc/models.snapshot.json', 'doc/probe/package.json', 'doc/probe/index.js',
        'launcher/entry.js', 'launcher/check.js')
    foreach ($file in $files) {
        $source = Join-Path $root $file
        if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "Missing file: $file" }
        $target = $file -replace '^launcher/', ''
        $options += "/resource:$source,payload/$target"
    }
    & $compiler @options (Join-Path $root 'launcher\Program.cs')
    if ($LASTEXITCODE -ne 0) { throw "csc failed with exit code $LASTEXITCODE" }
} finally {
    Remove-Item -LiteralPath $temp -ErrorAction SilentlyContinue
}
Write-Host "Built $exe"
if ($Check) {
    $process = Start-Process -FilePath $exe -ArgumentList '--check' -PassThru -WindowStyle Hidden
    if (-not $process.WaitForExit(120000)) { throw 'Packaged VS Code test timed out.' }
    if ($process.ExitCode -ne 0) { throw "Packaged VS Code test failed: $($process.ExitCode)" }
    Write-Host 'PASS: packaged VS Code extension, isolated Codex, mock WorkBuddy'
}
