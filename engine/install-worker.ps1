# ClaudeOdds engine for a Windows VPS. Run in PowerShell as Administrator:
#   powershell -ExecutionPolicy Bypass -File install-worker.ps1
$ErrorActionPreference = "Stop"
$dir = $PSScriptRoot
Set-Location $dir

$py = $null
foreach ($c in @("py -3.13", "py -3.12", "py -3.11", "python")) {
  $p = $c.Split(" ")
  try { $v = & $p[0] ($p[1..9] | Where-Object { $_ }) -c "import sys;print('%d.%d' % sys.version_info[:2])" 2>$null } catch { continue }
  if ($LASTEXITCODE -eq 0 -and [version]$v -ge [version]"3.11") { $py = $p; break }
}
if (-not $py) { Write-Host "Install Python 3.12 from python.org first (tick 'Add to PATH'), then run this again." -ForegroundColor Yellow; exit 1 }

if (-not (Test-Path "$dir\venv")) { & $py[0] ($py[1..9] | Where-Object { $_ }) -m venv "$dir\venv" }
& "$dir\venv\Scripts\python.exe" -m pip install --quiet --upgrade pip
& "$dir\venv\Scripts\python.exe" -m pip install --quiet -r "$dir\requirements.txt"
if ($LASTEXITCODE -ne 0) { throw "Could not install the Python packages" }

if (-not (Test-Path "$dir\.env")) {
  $site = Read-Host "Your site address (example https://claudeodds.com)"
  $key = Read-Host "Paste the key from Admin > Engine"
  [IO.File]::WriteAllText("$dir\.env", "CLAUDEODDS_SITE=$($site.Trim().TrimEnd('/'))`nCLAUDEODDS_WORKER_TOKEN=$($key.Trim())`n")
}

# Starts with Windows, restarts by itself if it stops. Does not touch MT5.
$name = "ClaudeOdds Engine"
$act = New-ScheduledTaskAction -Execute "$dir\venv\Scripts\pythonw.exe" -Argument "-m claudeodds run" -WorkingDirectory $dir
$trg = New-ScheduledTaskTrigger -AtStartup
$set = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -Priority 7
$who = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount
Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue | Stop-ScheduledTask -ErrorAction SilentlyContinue
Register-ScheduledTask -TaskName $name -Action $act -Trigger $trg -Settings $set -Principal $who -Force | Out-Null
Start-ScheduledTask -TaskName $name
Write-Host "Done. The first start gets the results and learns, so give it 20 to 40 minutes." -ForegroundColor Green
Write-Host "Watch it in Admin > Engine, or open $dir\data\engine.log"
