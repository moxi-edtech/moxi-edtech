[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
# Only on disposable CI Windows runners. Never touch a developer's installation.
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') { throw 'Disposable Windows CI required' }
Set-Location (Split-Path $PSScriptRoot -Parent)
$root=Join-Path $env:LOCALAPPDATA 'KLASSE Connect'
$app=Join-Path $root 'app'
$wizard=Join-Path $app 'KLASSE-Setup\KLASSE-Setup.exe'
$background=Join-Path $app 'KLASSE-Background\KLASSE-Background.exe'
$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$taskName="KLASSE Connect $sid"
$shortcut=Join-Path ([Environment]::GetFolderPath('Programs')) 'KLASSE Connect.lnk'
$exe=(Resolve-Path -LiteralPath 'dist/KLASSE-Connect-Setup.exe').Path
if ((Test-Path $root) -or (Test-Path $shortcut) -or (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue)) { throw 'CI account is not clean' }
function Stop-Wizard {
    # PyInstaller may have more than one process and Windows releases the
    # mapped executable asynchronously. Wait for the exact installed wizard.
    $deadline=(Get-Date).AddSeconds(20)
    do {
        $instances=@(Get-Process -Name 'KLASSE-Setup' -ErrorAction SilentlyContinue |
            Where-Object { $_.Path -eq $wizard })
        foreach ($instance in $instances) {
            if (-not $instance.HasExited) {
                Stop-Process -Id $instance.Id -Force -ErrorAction SilentlyContinue
                if (-not $instance.WaitForExit(5000)) { throw 'CI wizard did not terminate' }
            }
        }
        if ($instances.Count -eq 0) { return }
        Start-Sleep -Milliseconds 250
    } while ((Get-Date) -lt $deadline)
    throw 'CI wizard still running after shutdown'
}
function Invoke-Installer {
    $log=Join-Path $env:RUNNER_TEMP 'klasse-install-smoke.log'
    if (Test-Path -LiteralPath $log) { Remove-Item -LiteralPath $log -Force }
    $p=Start-Process -FilePath $exe -ArgumentList '--ci-install' -PassThru
    if (-not $p.WaitForExit(540000)) {
        Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
        throw 'Installer exceeded smoke timeout'
    }
    if ($p.ExitCode -ne 0) {
        if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Encoding UTF8 -Tail 60 | Write-Host }
        else { Write-Host 'Installer exited before creating the CI diagnostic.' }
        throw "Installer returned $($p.ExitCode)"
    }
    $task=Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
    if ($task.Actions.Count -ne 1 -or $task.Actions[0].Execute -ne $background -or
        $task.Principal.RunLevel -ne 'Limited' -or $task.State -eq 'Running') { throw 'Unexpected scheduled task contract' }
    if (-not (Test-Path -LiteralPath $wizard -PathType Leaf) -or
        -not (Test-Path -LiteralPath $background -PathType Leaf) -or
        -not (Test-Path -LiteralPath $shortcut -PathType Leaf)) { throw 'Incomplete installation' }
    $shell=New-Object -ComObject WScript.Shell
    if ($shell.CreateShortcut($shortcut).TargetPath -ne $wizard) { throw 'Shortcut target mismatch' }
    # Wait for the intended wizard process without interacting with any modem.
    $opened=$false
    for ($i=0; $i -lt 20; $i++) {
        if (Get-Process -Name 'KLASSE-Setup' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $wizard }) { $opened=$true; break }
        Start-Sleep -Milliseconds 500
    }
    if (-not $opened) { throw 'Wizard did not open' }
    Stop-Wizard
}
try {
    Invoke-Installer
    $sentinel=Join-Path $root 'ci-preservation.txt'
    Set-Content -LiteralPath $sentinel -Value 'preserve-on-reinstall'
    Invoke-Installer
    if ((Get-Content -LiteralPath $sentinel) -ne 'preserve-on-reinstall') { throw 'Reinstall changed local data' }
    # Upgrade a synthetic legacy installation without initiating any cloud request.
    python windows_upgrade_fixture.py seed
    if ($LASTEXITCODE -ne 0) { throw 'Synthetic DPAPI/SQLite seed failed' }
    $data=Join-Path $root 'data'
    $config=Join-Path $data 'config.dpapi'
    $ledger=Join-Path $data 'attempts.db'
    $configHash=(Get-FileHash -LiteralPath $config -Algorithm SHA256).Hash
    $ledgerHash=(Get-FileHash -LiteralPath $ledger -Algorithm SHA256).Hash
    function Assert-LocalData {
        if ((Get-FileHash -LiteralPath $config -Algorithm SHA256).Hash -ne $configHash -or
            (Get-FileHash -LiteralPath $ledger -Algorithm SHA256).Hash -ne $ledgerHash) {
            throw 'Upgrade modified credentials or attempt ledger'
        }
    }
    Remove-Item -LiteralPath (Join-Path $app 'graceful-upgrade-v1') -Force
    Invoke-Installer
    if (-not (Test-Path -LiteralPath (Join-Path $app 'graceful-upgrade-v1'))) { throw 'Different payload was not upgraded' }
    Assert-LocalData
    # Real reported failure: app and shortcut exist but the task was never registered.
    Unregister-ScheduledTask -TaskName $taskName -TaskPath '\' -Confirm:$false
    Invoke-Installer
    Assert-LocalData
    # A newer candidate must replace the orphaned older payload, not execute it.
    Unregister-ScheduledTask -TaskName $taskName -TaskPath '\' -Confirm:$false
    Remove-Item -LiteralPath (Join-Path $app 'graceful-upgrade-v1') -Force
    Remove-Item -LiteralPath $shortcut -Force
    Invoke-Installer
    if (-not (Test-Path -LiteralPath (Join-Path $app 'graceful-upgrade-v1'))) { throw 'Orphaned payload not repaired' }
    Assert-LocalData
    # A valid task with a missing executable is also recoverable.
    Stop-Wizard
    # A mapped image can remain locked briefly after exit. Retry only the CI
    # fixture mutation, never the production installer or access-denied repair.
    $deadline=(Get-Date).AddSeconds(15)
    do {
        try { Remove-Item -LiteralPath $wizard -Force -ErrorAction Stop; break }
        catch { if ((Get-Date) -ge $deadline) { throw }; Start-Sleep -Milliseconds 250 }
    } while ($true)
    Invoke-Installer
    Assert-LocalData
    # Simulated interruption immediately before the replacement is moved into place.
    Unregister-ScheduledTask -TaskName $taskName -TaskPath '\' -Confirm:$false
    $repair=Join-Path $root '.install-recovery'
    New-Item -ItemType Directory -Path $repair | Out-Null
    Move-Item -LiteralPath $app -Destination (Join-Path $repair 'previous')
    Invoke-Installer
    if (Test-Path -LiteralPath $repair) { throw 'Repair journal not cleaned' }
    Assert-LocalData
    Write-Host 'WINDOWS_PARTIAL_INSTALL_RECOVERY_OK'
    # Simulate a power cut between renames: previous payload and journal remain.
    $journal=Join-Path $root '.upgrade-state'
    New-Item -ItemType Directory -Path $journal | Out-Null
    Set-Content -LiteralPath (Join-Path $journal 'task.json') -Value '{"enabled":true,"running":false}' -Encoding Ascii
    Disable-ScheduledTask -TaskName $taskName | Out-Null
    New-Item -ItemType File -Path (Join-Path $journal 'stop') | Out-Null
    Move-Item -LiteralPath $app -Destination (Join-Path $journal 'previous')
    New-Item -ItemType Directory -Path $app | Out-Null
    Set-Content -LiteralPath (Join-Path $app 'incomplete.txt') -Value 'synthetic interrupted swap'
    Invoke-Installer
    if ((Test-Path -LiteralPath $journal) -or (Test-Path -LiteralPath (Join-Path $app 'incomplete.txt')) -or
        -not (Get-ScheduledTask -TaskName $taskName).Settings.Enabled) { throw 'Interrupted upgrade was not recovered' }
    Assert-LocalData
    python windows_upgrade_fixture.py verify
    if ($LASTEXITCODE -ne 0) { throw 'Association or ledger replay contract changed' }
    Write-Host 'WINDOWS_UPGRADE_DPAPI_LEDGER_ROLLBACK_OK'
    & "$PSScriptRoot\Uninstall.ps1"
    if ((Test-Path $app) -or (Test-Path $shortcut) -or
        (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) -or
        (Get-Content -LiteralPath $sentinel) -ne 'preserve-on-reinstall') { throw 'Uninstall contract failed' }
    Assert-LocalData
    Write-Host 'WINDOWS_INSTALL_REOPEN_UNINSTALL_OK'
} finally {
    Stop-Wizard
    if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    }
    if (Test-Path $shortcut) { Remove-Item -LiteralPath $shortcut -Force -ErrorAction SilentlyContinue }
    if (Test-Path $root) { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
}
