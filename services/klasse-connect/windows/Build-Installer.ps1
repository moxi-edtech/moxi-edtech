[CmdletBinding()]
param([ValidateSet('Payload','Installer')][string]$Phase)
$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if ($Phase -eq 'Payload') {
    foreach ($entry in @(
        @{Name='KLASSE-Connect'; Source='windows_app.py'; Gui=$false},
        @{Name='KLASSE-Background'; Source='windows_background.py'; Gui=$true},
        @{Name='KLASSE-Setup'; Source='windows_setup.py'; Gui=$true}
    )) {
        $argsList=@('--noconfirm','--clean','--onedir','--name',$entry.Name)
        if ($entry.Gui) { $argsList += '--windowed' }
        $argsList += @('--hidden-import','pystray._win32')
        python -m PyInstaller @argsList $entry.Source
        if ($LASTEXITCODE -ne 0) { throw 'Payload build failed' }
    }
    if (Test-Path 'installer-payload') { Remove-Item 'installer-payload' -Recurse -Force }
    New-Item -ItemType Directory -Path 'installer-payload/app' -Force | Out-Null
    Copy-Item dist/KLASSE-Connect,dist/KLASSE-Background,dist/KLASSE-Setup -Destination 'installer-payload/app' -Recurse
    Set-Content -LiteralPath 'installer-payload/app/graceful-upgrade-v1' -Value '1' -Encoding Ascii
    Copy-Item windows/Install.ps1 -Destination installer-payload
    $smoke=Start-Process dist/KLASSE-Setup/KLASSE-Setup.exe -ArgumentList '--self-test' -Wait -PassThru
    if ($smoke.ExitCode -ne 0) { throw 'Setup smoke failed' }
    $tray=Start-Process dist/KLASSE-Background/KLASSE-Background.exe -ArgumentList '--tray-self-test' -Wait -PassThru
    if ($tray.ExitCode -ne 0) { throw 'Tray backend packaging smoke failed' }
    & dist/KLASSE-Connect/KLASSE-Connect.exe --help
    if ($LASTEXITCODE -ne 0) { throw 'CLI smoke failed' }
} else {
    if (-not (Test-Path 'installer-payload/Install.ps1')) { throw 'Missing payload' }
    python -m PyInstaller --noconfirm --clean --onefile --windowed --name KLASSE-Connect-Setup --add-data 'installer-payload:payload' windows_installer.py
    if ($LASTEXITCODE -ne 0) { throw 'Installer build failed' }
    $smoke=Start-Process dist/KLASSE-Connect-Setup.exe -ArgumentList '--self-test' -Wait -PassThru
    if ($smoke.ExitCode -ne 0) { throw 'Embedded payload smoke failed' }
}
