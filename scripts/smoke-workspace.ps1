$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$smokeDir = Join-Path $root '.cache\smoke'
New-Item -ItemType Directory -Force -Path $smokeDir | Out-Null
$env:PRISM_PORT = '4321'
$env:PRISM_DB = Join-Path $smokeDir 'smoke.sqlite'
& node (Join-Path $root 'scripts\seed-smoke-db.mjs') $env:PRISM_DB | Out-Null
$proc = Start-Process node -ArgumentList 'server/index.mjs' -WorkingDirectory $root -PassThru -WindowStyle Hidden
try {
  Start-Sleep -Seconds 3
  $base = 'http://127.0.0.1:4321/api'
  $origin = @{ Origin = 'http://127.0.0.1:4321' }
  $jsonHeaders = @{ Origin = 'http://127.0.0.1:4321'; 'Content-Type' = 'application/json' }
  $ok = 0; $fail = 0
  function Check($name, $cond, $extra = '') {
    if ($cond) { $script:ok++; Write-Host "PASS $name $extra" } else { $script:fail++; Write-Host "FAIL $name $extra" }
  }

  $health = Invoke-RestMethod "$base/health" -Headers $origin
  Check 'health' ($health.ok -eq $true)

  $templates = Invoke-RestMethod "$base/templates" -Headers $origin
  Check 'templates' ($templates.Count -eq 6) "count=$($templates.Count)"

  $body = @{ title = 'smoke project'; goal = 'verify project workspace'; scope = 'local api only'; templateId = 'tech-selection' } | ConvertTo-Json
  $project = Invoke-RestMethod "$base/projects" -Method Post -Headers $jsonHeaders -Body $body
  Check 'create project' ($project.questions.Count -eq 3 -and $project.decisions.Count -eq 1) "questions=$($project.questions.Count)"

  $ov = Invoke-RestMethod "$base/projects/$($project.id)/overview" -Headers $origin
  Check 'overview empty' ($ov.evidence.runCount -eq 0 -and $ov.next.Count -ge 1)

  $qBody = @{ label = 'must run offline?' } | ConvertTo-Json
  $q = Invoke-RestMethod "$base/projects/$($project.id)/questions" -Method Post -Headers $jsonHeaders -Body $qBody
  Check 'add question' ($q.id.Length -gt 10)

  $qPatch = @{ status = 'in_progress'; note = 'confirm with client' } | ConvertTo-Json
  $q2 = Invoke-RestMethod "$base/projects/$($project.id)/questions/$($q.id)" -Method Patch -Headers $jsonHeaders -Body $qPatch
  Check 'patch question' ($q2.status -eq 'in_progress' -and $q2.note -eq 'confirm with client')

  $runs = Invoke-RestMethod "$base/explorations" -Headers $origin
  $eid = $runs[0].id
  Check 'seeded exploration' ($eid.Length -gt 10) "id=$eid"

  $runBody = @{ explorationId = $eid; questionId = $q.id } | ConvertTo-Json
  $afterRun = Invoke-RestMethod "$base/projects/$($project.id)/runs" -Method Post -Headers $jsonHeaders -Body $runBody
  Check 'attach run' ($afterRun.runs.Count -eq 1)

  $ov2 = Invoke-RestMethod "$base/projects/$($project.id)/overview" -Headers $origin
  Check 'overview evidence' ($ov2.evidence.claimCount -eq 1 -and $ov2.evidence.conditionKnown -eq 1) "claims=$($ov2.evidence.claimCount)"

  $decision = $project.decisions[0]
  $eval0 = Invoke-RestMethod "$base/decisions/$($decision.id)/evaluate" -Method Post -Headers $jsonHeaders -Body '{}'
  Check 'evaluate empty' ($eval0.ranking.Count -eq 0)

  $o1 = $decision.options[0].id
  $o2 = $decision.options[1].id
  $c1 = $decision.criteria[0].id
  $c2 = $decision.criteria[1].id
  $c3 = $decision.criteria[2].id
  $scores1 = @{}; $scores1[$c1] = @{ value = 3 }; $scores1[$c2] = @{ value = 4 }; $scores1[$c3] = @{ value = 5 }
  $scores2 = @{}; $scores2[$c1] = @{ value = 8 }; $scores2[$c2] = @{ value = 2 }; $scores2[$c3] = @{ value = 1 }
  $options = @(
    @{ id = $o1; name = 'option A'; note = ''; scores = $scores1 },
    @{ id = $o2; name = 'option B'; note = ''; scores = $scores2 }
  )
  $patch = @{ options = $options; decision = 'pick A first' } | ConvertTo-Json -Depth 8
  $saved = Invoke-RestMethod "$base/decisions/$($decision.id)" -Method Patch -Headers $jsonHeaders -Body $patch
  $savedScore = $saved.options[0].scores.$c1.value
  Check 'patch decision scores' ($savedScore -eq 3) "saved=$savedScore"

  $eval1 = Invoke-RestMethod "$base/decisions/$($decision.id)/evaluate" -Method Post -Headers $jsonHeaders -Body '{}'
  Check 'evaluate ranking' ($eval1.ranking.Count -eq 2 -and $eval1.ranking[0].name -eq 'option A') "winner=$($eval1.ranking[0].name) score=$($eval1.ranking[0].score)"
  Check 'evaluate coverage' ($eval1.ranking[0].coverage -eq 1)
  Check 'evaluate disclaimer' ($eval1.disclaimer.Length -gt 10)

  $artBody = @{ kind = 'memo' } | ConvertTo-Json
  $artifact = Invoke-RestMethod "$base/projects/$($project.id)/artifacts" -Method Post -Headers $jsonHeaders -Body $artBody
  Check 'create artifact' ($artifact.sections.Count -ge 6) "sections=$($artifact.sections.Count)"
  Check 'artifact cites claim' ($artifact.citations.Count -ge 1) "citations=$($artifact.citations.Count)"
  Check 'artifact uses evidence' ($artifact.citations[0].claimId -eq 'c1')

  $artPatch = @{ title = 'smoke memo edited' } | ConvertTo-Json
  $art2 = Invoke-RestMethod "$base/artifacts/$($artifact.id)" -Method Patch -Headers $jsonHeaders -Body $artPatch
  Check 'patch artifact' ($art2.title -eq 'smoke memo edited')

  $md = Invoke-WebRequest "$base/artifacts/$($artifact.id)/export" -Headers $origin -UseBasicParsing
  Check 'export artifact' ($md.StatusCode -eq 200 -and $md.Content.Contains('## ') -and $md.Content.Length -gt 300) "len=$($md.Content.Length)"

  $list = Invoke-RestMethod "$base/artifacts" -Headers $origin
  Check 'artifact list' ($list.Count -eq 1 -and $list[0].citations -ge 1)

  $replay = Invoke-RestMethod "$base/explorations/$eid/replay" -Headers $origin
  Check 'replay' ($replay.derivedFrom -eq 'stored_record' -and $replay.phases.Count -eq 6 -and $replay.totals.claims -eq 1)

  $sample = Invoke-RestMethod "$base/experience/sample" -Headers $origin
  Check 'experience sample' ($sample.sample -eq $true -and $sample.kind -eq 'fixture' -and $sample.project.questions.Count -eq 2 -and $sample.project.runs.Count -eq 1)
  Check 'experience has fixture sources' ($sample.exploration.sources[0].kind -eq 'fixture')

  $copy = Invoke-RestMethod "$base/experience/copy" -Method Post -Headers $jsonHeaders -Body '{}'
  Check 'copy structure' ($copy.projectId.Length -gt 10)
  $copied = Invoke-RestMethod "$base/projects/$($copy.projectId)" -Headers $origin
  $copiedDecision = $copied.decisions[0]
  $scoreProps = @($copiedDecision.options[0].scores.PSObject.Properties).Count
  Check 'copy has no sample scores' ($scoreProps -eq 0) "scores=$scoreProps"

  $fromBody = @{ explorationId = $eid } | ConvertTo-Json
  $from = Invoke-RestMethod "$base/projects/from-exploration" -Method Post -Headers $jsonHeaders -Body $fromBody
  Check 'project from exploration' ($from.runs.Count -eq 1 -and $from.title.Length -gt 0) "title=$($from.title)"

  $projects = Invoke-RestMethod "$base/projects" -Headers $origin
  Check 'project list counts' ($projects.Count -eq 3) "count=$($projects.Count)"

  $delRes = Invoke-RestMethod "$base/projects/$($copy.projectId)" -Method Delete -Headers $origin
  Check 'delete project' ($delRes.deleted -eq $true)

  $listAfter = Invoke-RestMethod "$base/projects" -Headers $origin
  Check 'delete cascades project list' ($listAfter.Count -eq 2)

  Write-Host "RESULT ok=$ok fail=$fail"
  if ($fail -gt 0) { exit 1 }
}
finally {
  if ($proc -and -not $proc.HasExited) { Stop-Process -Id $proc.Id -Force }
  Remove-Item (Join-Path $smokeDir 'smoke.sqlite*') -ErrorAction SilentlyContinue
}
