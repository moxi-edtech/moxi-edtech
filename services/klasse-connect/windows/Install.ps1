# Pilot package: install as current user, never elevate.
[CmdletBinding()]
param([switch]$AllowUnsignedPilot)
$ErrorActionPreference = 'Stop'
if (-not $AllowUnsignedPilot) { throw 'Unsigned pilot. Explicit approval required.' }
$root = Join-Path $env:LOCALAPPDATA 'KLASSE Connect'
$app = Join-Path $root 'app'
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$taskName = "KLASSE Connect $sid"
if (Test-Path $app) { throw 'Existing installation. Stop and uninstall first (data retained).' }
$src = Join-Path $PSScriptRoot 'app'
if (-not (Test-Path (Join-Path $src 'KLASSE-Connect\KLASSE-Connect.exe'))) { throw 'Incomplete package' }
if (-not (Test-Path (Join-Path $src 'KLASSE-Background\KLASSE-Background.exe'))) { throw 'Incomplete package' }
New-Item -ItemType Directory -Path $root -Force | Out-Null
Copy-Item -LiteralPath $src -Destination $app -Recurse
$console = Join-Path $app 'KLASSE-Connect\KLASSE-Connect.exe'
$background = Join-Path $app 'KLASSE-Background\KLASSE-Background.exe'
Write-Host "Configure: $console configure"
Write-Host 'Only start after association; no automatic SMS until cloud pilot flags are enabled.'
$action = New-ScheduledTaskAction -Execute $background -WorkingDirectory $app
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $sid
$principal = New-ScheduledTaskPrincipal -UserId $sid -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
Write-Host "After configuring, run: Start-ScheduledTask -TaskName '$taskName'"
