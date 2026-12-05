$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$bundled = Join-Path $env:LOCALAPPDATA 'codar-runtimes\codar-primary-runtime\dependencies\node\bin\node.exe'
$node = if (Test-Path -LiteralPath $bundled) { $bundled } else { (Get-Command node -ErrorAction Stop).Source }
if (-not (Test-Path -LiteralPath 'dist\index.html')) { throw 'Missing build. Run npm install and npm run build in this project first.' }
Write-Host 'Prism Web: http://127.0.0.1:4318' -ForegroundColor Cyan
Write-Host 'Open the URL in your browser. Keep this terminal open. Ctrl+C stops the server.'
Write-Host 'Only this standalone project is used. The reference project is not touched.'
& $node server/index.mjs
$code = $LASTEXITCODE
exit $code
