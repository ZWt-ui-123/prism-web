$ErrorActionPreference='Continue'
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$dir=Join-Path $PSScriptRoot '..\data\kb-docs'
New-Item -ItemType Directory -Force -Path $dir | Out-Null

$targets=@(
  @{file='cs-learning-path.md';urls=@('https://raw.githubusercontent.com/ossu/computer-science/main/README.md','https://raw.githubusercontent.com/ossu/computer-science/master/README.md');max=60000},
  @{file='developer-roadmap.md';urls=@('https://raw.githubusercontent.com/kamranahmedse/developer-roadmap/master/README.md','https://raw.githubusercontent.com/kamranahmedse/developer-roadmap/main/README.md');max=60000},
  @{file='awesome-index.md';urls=@('https://raw.githubusercontent.com/sindresorhus/awesome/main/readme.md','https://raw.githubusercontent.com/sindresorhus/awesome/master/readme.md','https://raw.githubusercontent.com/sindresorhus/awesome/main/README.md');max=40000},
  @{file='hello-algo.md';urls=@('https://raw.githubusercontent.com/krahets/hello-algo/main/README.md','https://raw.githubusercontent.com/krahets/hello-algo/master/README.md');max=40000}
)

$ok=0
foreach($t in $targets){
  $done=$false
  foreach($u in $t.urls){
    if($done){break}
    try{
      $r=Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 40
      $text=[string]$r.Content
      if($text.Length -lt 2000){throw 'too short'}
      if($text.Length -gt $t.max){$text=$text.Substring(0,$t.max)}
      $path=Join-Path $dir $t.file
      $header='# Source: '+$u+"`n`n"
      [IO.File]::WriteAllText($path,($header+$text),[Text.Encoding]::UTF8)
      Write-Host ('DOWNLOADED: '+$t.file+' '+[math]::Round($text.Length/1KB,1)+'KB')
      $ok++;$done=$true
    }catch{
      Write-Host ('  failed: '+$u)
    }
  }
}
Write-Host ('RESULT: '+$ok+'/'+$targets.Count)
