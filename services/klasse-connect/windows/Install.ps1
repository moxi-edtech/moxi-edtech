# Current-user installation. Never elevate or bypass execution policy.
[CmdletBinding()]
param([switch]$AllowUnsignedPilot)
$ErrorActionPreference = 'Stop'
# Signed releases require trusted signatures; unsigned pilot is explicitly selected by the embedded launcher.
$src = Join-Path $PSScriptRoot 'app'
$executables = @('KLASSE-Connect\KLASSE-Connect.exe','KLASSE-Background\KLASSE-Background.exe','KLASSE-Setup\KLASSE-Setup.exe')
function Assert-ReleaseSignature([string]$Path,[string]$Subject) {
    $sig=Get-AuthenticodeSignature -LiteralPath $Path
    if ($sig.Status -ne 'Valid' -or -not $sig.TimeStamperCertificate -or
        ($Subject -and $sig.SignerCertificate.Subject -cne $Subject)) { throw 'Assinatura digital invalida.' }
    return $sig.SignerCertificate.Subject
}
if (-not $AllowUnsignedPilot) {
    $publisher = Assert-ReleaseSignature $PSCommandPath ''
    foreach ($exe in $executables) {
        $null = Assert-ReleaseSignature (Join-Path $src $exe) $publisher
    }
}
$root = Join-Path $env:LOCALAPPDATA 'KLASSE Connect'
$app = Join-Path $root 'app'
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$taskName = "KLASSE Connect $sid"
$wizard = Join-Path $app 'KLASSE-Setup\KLASSE-Setup.exe'
$background = Join-Path $app 'KLASSE-Background\KLASSE-Background.exe'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'KLASSE Connect.lnk'
$mutex = New-Object System.Threading.Mutex($false, ("Local\KLASSEConnectInstall-" + $sid))
$held = $false
try {
    try { $held = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $held = $true }
    if (-not $held) { throw 'Outra instalacao esta em andamento.' }
if (Test-Path $app) {
    if ((Test-Path $wizard) -and (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue)) {
        # Reopening is safe only for the same complete payload, including DLLs.
        $expected=@(Get-ChildItem -LiteralPath $src -Recurse -File -Force)
        $actual=@(Get-ChildItem -LiteralPath $app -Recurse -File -Force)
        if ($expected.Count -ne $actual.Count) { throw 'Actualizacao requer homologacao; dados preservados.' }
        foreach ($file in $expected) {
            $relative=$file.FullName.Substring($src.Length+1)
            $installedPath=Join-Path $app $relative
            if (-not (Test-Path -LiteralPath $installedPath -PathType Leaf) -or
                (Get-FileHash -LiteralPath $installedPath -Algorithm SHA256).Hash -ne
                (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash) {
                throw 'Actualizacao requer homologacao; dados preservados.'
            }
        }
        Start-Process -FilePath $wizard
        return
    }
    throw 'Instalacao anterior incompleta. Contacte o suporte KLASSE; os dados foram preservados.'
}
if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) { throw 'Tarefa anterior encontrada. Contacte o suporte KLASSE.' }
if (Test-Path $shortcut) { throw 'Atalho anterior encontrado. Contacte o suporte KLASSE.' }
$src = Join-Path $PSScriptRoot 'app'
foreach ($exe in @('KLASSE-Connect\KLASSE-Connect.exe','KLASSE-Background\KLASSE-Background.exe','KLASSE-Setup\KLASSE-Setup.exe')) {
    if (-not (Test-Path (Join-Path $src $exe) -PathType Leaf)) { throw 'Pacote incompleto.' }
}
New-Item -ItemType Directory -Path $root -Force | Out-Null
$staging = Join-Path $root ('.install-' + [Guid]::NewGuid().ToString('N'))
$installed = $false
$registered = $false
$shortcutCreated = $false
try {
    Copy-Item -LiteralPath $src -Destination $staging -Recurse
    Move-Item -LiteralPath $staging -Destination $app
    $installed = $true
    $action = New-ScheduledTaskAction -Execute $background -WorkingDirectory $app
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $sid
    $principal = New-ScheduledTaskPrincipal -UserId $sid -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
    $registered = $true
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut($shortcut)
    $link.TargetPath = $wizard
    $link.WorkingDirectory = $app
    $link.Description = 'Configurar KLASSE Connect'
    $link.Save()
    $shortcutCreated = $true
} catch {
    if ($shortcutCreated) { Remove-Item -LiteralPath $shortcut -Force -ErrorAction SilentlyContinue }
    if ($registered) { Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue }
    if ($installed) { Remove-Item -LiteralPath $app -Recurse -Force -ErrorAction SilentlyContinue }
    throw
} finally {
    if (Test-Path $staging) { Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue }
}
# Wizard starts the existing worker only after confirmed pairing. No test SMS.
Start-Process -FilePath $wizard
Write-Host 'KLASSE Connect instalado. Conclua a associacao no assistente.'

} finally {
    if ($held) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
