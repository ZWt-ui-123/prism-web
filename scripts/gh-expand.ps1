$ErrorActionPreference='Continue'
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$dir=Join-Path $PSScriptRoot '..\data\kb-docs'
New-Item -ItemType Directory -Force -Path $dir | Out-Null

# Authoritative open-source project docs, for Zhihu-style knowledge coverage
$targets=@(
  @{name='react';urls=@('https://raw.githubusercontent.com/facebook/react/main/README.md');max=30000},
  @{name='vue';urls=@('https://raw.githubusercontent.com/vuejs/core/main/README.md');max=30000},
  @{name='nodejs';urls=@('https://raw.githubusercontent.com/nodejs/node/main/README.md');max=30000},
  @{name='typescript';urls=@('https://raw.githubusercontent.com/microsoft/TypeScript/main/README.md');max=30000},
  @{name='kubernetes';urls=@('https://raw.githubusercontent.com/kubernetes/kubernetes/master/README.md');max=30000},
  @{name='postgresql';urls=@('https://raw.githubusercontent.com/postgres/postgres/master/README');max=30000},
  @{name='spark';urls=@('https://raw.githubusercontent.com/apache/spark/master/README.md');max=30000},
  @{name='tensorflow';urls=@('https://raw.githubusercontent.com/tensorflow/tensorflow/master/README.md');max=30000},
  @{name='pytorch';urls=@('https://raw.githubusercontent.com/pytorch/pytorch/main/README.md');max=30000},
  @{name='langchain';urls=@('https://raw.githubusercontent.com/langchain-ai/langchain/main/README.md');max=30000},
  @{name='transformers';urls=@('https://raw.githubusercontent.com/huggingface/transformers/main/README.md');max=30000},
  @{name='cs-notes-cn';urls=@('https://raw.githubusercontent.com/CyC2018/CS-Notes/master/README.md');max=50000},
  @{name='rust';urls=@('https://raw.githubusercontent.com/rust-lang/rust/master/README.md');max=30000},
  @{name='golang';urls=@('https://raw.githubusercontent.com/golang/go/master/README.md');max=30000},
  @{name='redis';urls=@('https://raw.githubusercontent.com/redis/redis/unstable/README.md','https://raw.githubusercontent.com/redis/redis/master/README.md');max=30000}
)

$ok=0
foreach($t in $targets){
  foreach($u in $t.urls){
    try{
      $r=Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 35
      $text=[string]$r.Content
      if($text.Length -lt 1500){throw 'too short'}
      if($text.Length -gt $t.max){$text=$text.Substring(0,$t.max)}
      $path=Join-Path $dir ('gh2-'+$t.name+'.md')
      $header='# Authoritative source: '+$u+"`n`n"
      [IO.File]::WriteAllText($path,($header+$text),[Text.Encoding]::UTF8)
      Write-Host ('OK '+$t.name+' '+[math]::Round($text.Length/1KB,1)+'KB')
      $ok++
      break
    }catch{
      Write-Host ('FAIL '+$t.name)
    }
  }
}
Write-Host ('DOWNLOADED '+$ok+'/'+$targets.Count)
