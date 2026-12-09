$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
function Run-Git {
    & git @args
    if ($LASTEXITCODE -ne 0) { throw 'Git failed. Stopped; resolve the reported error before retrying.' }
}
if (git status --porcelain --untracked-files=no) { throw 'Tracked files have changes. Save them before merging.' }
Run-Git fetch origin
Run-Git switch main
Run-Git merge --ff-only origin/main
Run-Git merge --no-edit tv2-trang
Run-Git merge --no-edit origin/tv2-trang
& npm.cmd ci
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
& node --test tests/unit/*.test.js
if ($LASTEXITCODE -ne 0) { throw 'Unit tests failed; main was not pushed.' }
& node scripts/setup-main-database.cjs
if ($LASTEXITCODE -ne 0) { throw 'Database/setup checks failed; main was not pushed. Inspect the upgrade state and backup before retrying; DDL is not transactional.' }
Run-Git add -- scripts/finish-tv2-main.ps1 scripts/setup-main-database.cjs
& git diff --cached --quiet
if ($LASTEXITCODE -eq 1) { Run-Git commit -m 'chore: unify TV2 main setup and database verification' }
elseif ($LASTEXITCODE -ne 0) { throw 'Cannot inspect staged changes.' }
Run-Git push origin main
Write-Host 'Completed: main pushed, database configured and smoke checks passed.'
Write-Host 'Use this folder only: D:\Code\WEB\n01sport ; run npm run dev.'
