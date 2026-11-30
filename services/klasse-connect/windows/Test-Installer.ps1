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
    Get-Process -Name 'KLASSE-Setup' -ErrorAction SilentlyContinue |
      Where-Object { $_.Path -eq $wizard } | Stop-Process -Force -ErrorAction Stop
}
function Invoke-Installer {
    $p=Start-Process -FilePath $exe -PassThru
    if (-not $p.WaitForExit(120000)) {
        Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
        throw 'Installer exceeded smoke timeout'
    }
    if ($p.ExitCode -ne 0) { throw "Installer returned $($p.ExitCode)" }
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
    & "$PSScriptRoot\Uninstall.ps1"
    if ((Test-Path $app) -or (Test-Path $shortcut) -or
        (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) -or
        (Get-Content -LiteralPath $sentinel) -ne 'preserve-on-reinstall') { throw 'Uninstall contract failed' }
    Write-Host 'WINDOWS_INSTALL_REOPEN_UNINSTALL_OK'
} finally {
    Stop-Wizard
    if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    }
    if (Test-Path $shortcut) { Remove-Item -LiteralPath $shortcut -Force -ErrorAction SilentlyContinue }
    if (Test-Path $root) { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
}
