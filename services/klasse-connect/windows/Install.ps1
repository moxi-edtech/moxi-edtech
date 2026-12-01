# Current-user installation. Never elevate or bypass execution policy.
[CmdletBinding()]
param([switch]$AllowUnsignedPilot)
$ErrorActionPreference = 'Stop'
$installStage='preflight'
# Stable diagnostics only; no path, token, SID or exception text in this record.
trap {
    $category=[string]$_.CategoryInfo.Category
    $line=[int]$_.InvocationInfo.ScriptLineNumber
    Write-Output ("KLASSE_INSTALL_ERROR stage={0} category={1} line={2} hresult={3}" -f $installStage,$category,$line,$_.Exception.HResult)
    exit 1
}
# Use inbox Windows PowerShell modules, never inherited PowerShell 7/user modules.
Import-Module "$PSHOME\Modules\ScheduledTasks\ScheduledTasks.psd1" -ErrorAction Stop
# Signed releases require trusted signatures; unsigned pilot is explicitly selected by the embedded launcher.
$src = Join-Path $PSScriptRoot 'app'
$executables = @('KLASSE-Connect\KLASSE-Connect.exe','KLASSE-Background\KLASSE-Background.exe','KLASSE-Setup\KLASSE-Setup.exe')
function Assert-ReleaseSignature([string]$Path,[string]$Subject) {
    $sig=Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $Path
    if ($sig.Status -ne 'Valid' -or -not $sig.TimeStamperCertificate -or
        ($Subject -and $sig.SignerCertificate.Subject -cne $Subject)) { throw 'Assinatura digital invalida.' }
    return $sig.SignerCertificate.Subject
}
if (-not $AllowUnsignedPilot) {
    Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1" -ErrorAction Stop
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
$journal = Join-Path $root '.upgrade-state'
$backup = Join-Path $journal 'previous'
$candidate = Join-Path $journal 'candidate'
$stopFile = Join-Path $journal 'stop'
$metadata = Join-Path $journal 'task.json'
$committed = Join-Path $journal 'committed'

function Test-SamePayload([string]$Left,[string]$Right) {
    if (-not (Test-Path -LiteralPath $Left -PathType Container) -or
        -not (Test-Path -LiteralPath $Right -PathType Container)) { return $false }
    $expected=@(Get-ChildItem -LiteralPath $Left -Recurse -File -Force)
    $actual=@(Get-ChildItem -LiteralPath $Right -Recurse -File -Force)
    if ($expected.Count -ne $actual.Count) { return $false }
    foreach ($file in $expected) {
        $relative=$file.FullName.Substring($Left.Length+1)
        $other=Join-Path $Right $relative
        if (-not (Test-Path -LiteralPath $other -PathType Leaf) -or
            (Get-FileHash -LiteralPath $other -Algorithm SHA256).Hash -ne
            (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash) { return $false }
    }
    return $true
}
function Get-ConnectTask([switch]$AllowMissing) {
    try {
        $task=Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction Stop
    } catch {
        # Only the CIM query's explicit no-match result is absence. Access denied,
        # a stopped scheduler, module failure or other errors must fail closed.
        if ($AllowMissing -and $_.FullyQualifiedErrorId -like 'CmdletizationQuery_NotFound*') { return $null }
        throw
    }
    if (@($task).Count -ne 1) { throw 'Tarefa inesperada. Dados preservados.' }
    if ($task.Actions.Count -ne 1 -or $task.Actions[0].Execute -ne $background -or
        $task.Actions[0].Arguments -or $task.Actions[0].WorkingDirectory -ne $app -or
        $task.Principal.RunLevel -ne 'Limited' -or $task.Principal.LogonType -ne 'Interactive') {
        throw 'Tarefa existente inesperada. Dados preservados.'
    }
    $principalSid=if ($task.Principal.UserId -match '^S-1-') { $task.Principal.UserId } else {
        ([System.Security.Principal.NTAccount]::new([string]$task.Principal.UserId)).Translate([System.Security.Principal.SecurityIdentifier]).Value
    }
    if ($principalSid -ne $sid) { throw 'Tarefa de outro utilizador.' }
    if ($task.Triggers.Count -ne 1 -or $task.Triggers[0].CimClass.CimClassName -ne 'MSFT_TaskLogonTrigger') {
        throw 'Gatilho de arranque inesperado. Dados preservados.'
    }
    $triggerUser=[string]$task.Triggers[0].UserId
    $triggerSid=if ($triggerUser -match '^S-1-') { $triggerUser } else {
        ([System.Security.Principal.NTAccount]::new($triggerUser)).Translate([System.Security.Principal.SecurityIdentifier]).Value
    }
    if ($triggerSid -ne $sid) { throw 'Gatilho de outro utilizador.' }
    return $task
}
function Get-AppProcesses([string[]]$Names) {
    foreach ($name in $Names) {
        $expectedPath=Join-Path $app "$name\$name.exe"
        Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $expectedPath }
    }
}
function Test-AgentActive {
    $task=Get-ConnectTask
    return ($task.State -eq 'Running' -or @(Get-AppProcesses @('KLASSE-Background')).Count -gt 0)
}
function Close-SetupWindow {
    foreach ($process in @(Get-AppProcesses @('KLASSE-Setup'))) {
        $null=$process.CloseMainWindow()
    }
    $deadline=[DateTime]::UtcNow.AddSeconds(8)
    while (@(Get-AppProcesses @('KLASSE-Setup','KLASSE-Connect')).Count -gt 0) {
        if ([DateTime]::UtcNow -ge $deadline) { throw 'Feche a configuração em curso antes de actualizar.' }
        Start-Sleep -Milliseconds 250
    }
}
function Open-WorkerLock {
    $data=Join-Path $root 'data'
    New-Item -ItemType Directory -Path $data -Force | Out-Null
    $path=Join-Path $data 'worker.lock'
    $stream=[System.IO.File]::Open($path,[System.IO.FileMode]::OpenOrCreate,[System.IO.FileAccess]::ReadWrite,[System.IO.FileShare]::ReadWrite)
    try { $stream.Lock(0,1); return $stream }
    catch { $stream.Dispose(); throw 'Agente ocupado. Nenhuma actualização aplicada.' }
}
function Restore-Task($state) {
    if (Test-Path -LiteralPath $stopFile) { Remove-Item -LiteralPath $stopFile -Force }
    if ($state.enabled) {
        Enable-ScheduledTask -TaskName $taskName -TaskPath '\' | Out-Null
        if ($state.running -and -not (Test-AgentActive)) { Start-ScheduledTask -TaskName $taskName -TaskPath '\' }
    } else {
        Disable-ScheduledTask -TaskName $taskName -TaskPath '\' | Out-Null
    }
}
function Recover-Upgrade {
    if (-not (Test-Path -LiteralPath $journal)) { return }
    if (-not (Test-Path -LiteralPath $metadata -PathType Leaf)) {
        # No task or executable change occurs before metadata is durable.
        if ((Test-Path -LiteralPath $backup) -or -not (Test-Path -LiteralPath $app)) {
            throw 'Actualização interrompida; recuperação requer suporte.'
        }
        Remove-Item -LiteralPath $journal -Recurse -Force
        return
    }
    $state=Get-Content -LiteralPath $metadata -Raw | ConvertFrom-Json
    if ($state.enabled -isnot [bool] -or $state.running -isnot [bool]) { throw 'Estado de recuperação inválido.' }
    $null=Get-ConnectTask
    if (Test-Path -LiteralPath $committed) {
        if (-not (Test-Path -LiteralPath $wizard) -or -not (Test-Path -LiteralPath $background)) {
            throw 'Actualização incompleta; dados preservados.'
        }
        Restore-Task $state
    } else {
        if (Test-Path -LiteralPath $backup) {
            Disable-ScheduledTask -TaskName $taskName -TaskPath '\' | Out-Null
            if (Test-AgentActive) { throw 'Agente ocupado durante recuperação.' }
            Close-SetupWindow
            $lock=Open-WorkerLock
            try {
                if (Test-Path -LiteralPath $app) { Remove-Item -LiteralPath $app -Recurse -Force }
                Move-Item -LiteralPath $backup -Destination $app
            } finally { $lock.Dispose() }
        }
        if (-not (Test-Path -LiteralPath $wizard) -or -not (Test-Path -LiteralPath $background)) {
            throw 'Versão anterior incompleta; dados preservados.'
        }
        Restore-Task $state
    }
    # Delete payloads before metadata; a crash during cleanup remains recoverable.
    foreach ($path in @($backup,$candidate)) {
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force }
    }
    Remove-Item -LiteralPath $journal -Recurse -Force
}
function Assert-PlainPath([string]$Path,[switch]$Tree) {
    if (-not (Test-Path -LiteralPath $Path)) { return }
    $item=Get-Item -LiteralPath $Path -Force
    if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { throw 'Caminho redireccionado. Dados preservados.' }
    if ($Tree -and $item.PSIsContainer) {
        # Walk one level at a time; never recurse through a junction.
        foreach ($child in @(Get-ChildItem -LiteralPath $Path -Force)) { Assert-PlainPath $child.FullName -Tree }
    }
}
function Assert-Shortcut {
    if (-not (Test-Path -LiteralPath $shortcut)) { return }
    Assert-PlainPath $shortcut
    $shell=New-Object -ComObject WScript.Shell
    $link=$shell.CreateShortcut($shortcut)
    if ($link.TargetPath -ne $wizard -or $link.Arguments -or $link.WorkingDirectory -ne $app) {
        throw 'Atalho existente inesperado. Dados preservados.'
    }
}
function Ensure-Shortcut {
    Assert-Shortcut
    if (-not (Test-Path -LiteralPath $shortcut)) {
        $shell=New-Object -ComObject WScript.Shell
        $link=$shell.CreateShortcut($shortcut)
        $link.TargetPath=$wizard
        $link.WorkingDirectory=$app
        $link.Description='Configurar KLASSE Connect'
        $link.Save()
    }
    if (-not (Test-Path -LiteralPath $shortcut -PathType Leaf)) { throw 'Atalho não criado.' }
    Assert-Shortcut
}
function Register-ConnectTask {
    $action=New-ScheduledTaskAction -Execute $background -WorkingDirectory $app
    $trigger=New-ScheduledTaskTrigger -AtLogOn -User $sid
    $principal=New-ScheduledTaskPrincipal -UserId $sid -LogonType Interactive -RunLevel Limited
    $settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    # Do not use -Force: a foreign task created concurrently must not be overwritten.
    Register-ScheduledTask -TaskName $taskName -TaskPath '\' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -ErrorAction Stop | Out-Null
    $null=Get-ConnectTask
}
$repair=Join-Path $root '.install-recovery'
$repairBackup=Join-Path $repair 'previous'
$repairCandidate=Join-Path $repair 'candidate'

# Validate paths before any recovery or removal; keep the data directory intact.
Assert-PlainPath $root
Assert-PlainPath $app -Tree
Assert-PlainPath $journal -Tree
Assert-PlainPath $repair -Tree
Assert-PlainPath (Join-Path $root 'data')
Assert-PlainPath (Join-Path $root 'data\worker.lock')
Assert-Shortcut
foreach ($exe in $executables) {
    if (-not (Test-Path -LiteralPath (Join-Path $src $exe) -PathType Leaf)) { throw 'Pacote incompleto.' }
}
$installStage='recover_upgrade'
Recover-Upgrade
$installStage='inspect_task'
$task=Get-ConnectTask -AllowMissing
# A missing task or missing app is recoverable, including interrupted first installs.
# Never execute old orphaned binaries: replace them with the verified incoming payload.
if ($null -eq $task -or -not (Test-Path -LiteralPath $app) -or (Test-Path -LiteralPath $repair) -or
    @($executables | Where-Object { -not (Test-Path -LiteralPath (Join-Path $app $_) -PathType Leaf) }).Count -gt 0) {
    $installStage='repair_payload'
    # Only the known KLASSE payload layout may be moved into the recovery journal.
    # An unrelated folder is never adopted or recursively deleted.
    if (Test-Path -LiteralPath $app) {
        $known=@('KLASSE-Connect','KLASSE-Background','KLASSE-Setup','graceful-upgrade-v1')
        if (@(Get-ChildItem -LiteralPath $app -Force | Where-Object { $_.Name -notin $known }).Count -gt 0) {
            throw 'Pasta de aplicação inesperada. Dados preservados.'
        }
    }
    if ($task -and $task.State -eq 'Running') { exit 20 }
    if (@(Get-AppProcesses @('KLASSE-Background')).Count -gt 0) { exit 20 }
    Close-SetupWindow
    New-Item -ItemType Directory -Path $root -Force | Out-Null
    $lock=Open-WorkerLock
    try {
        if ($task) { Disable-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction Stop | Out-Null }
        if (-not (Test-Path -LiteralPath $repair)) { New-Item -ItemType Directory -Path $repair | Out-Null }
        # A partially copied candidate is disposable; the installed and previous
        # payload are not removed until the new files and registration validate.
        if (Test-Path -LiteralPath $repairCandidate) { Remove-Item -LiteralPath $repairCandidate -Recurse -Force }
        if (-not (Test-SamePayload $src $app)) {
            if ((Test-Path -LiteralPath $app) -and (Test-Path -LiteralPath $repairBackup)) {
                throw 'Recuperação de outra versão pendente. Dados preservados.'
            }
            Copy-Item -LiteralPath $src -Destination $repairCandidate -Recurse
            if (-not (Test-SamePayload $src $repairCandidate)) { throw 'Cópia incompleta.' }
            if (Test-Path -LiteralPath $app) { Move-Item -LiteralPath $app -Destination $repairBackup }
            Move-Item -LiteralPath $repairCandidate -Destination $app
        }
        if (-not (Test-SamePayload $src $app)) { throw 'Verificação do pacote falhou.' }
        $installStage='shortcut'
        Ensure-Shortcut
        $installStage='register_task'
        if ($null -eq $task) { Register-ConnectTask }
        $task=Get-ConnectTask
        if (-not $task.Settings.Enabled) { Enable-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction Stop | Out-Null }
        $task=Get-ConnectTask
        if (-not $task.Settings.Enabled) { throw 'Arranque não confirmado.' }
        # At this point the exact new payload, shortcut and limited task are present.
        Remove-Item -LiteralPath $repair -Recurse -Force
    } finally { $lock.Dispose() }
    $installStage='launch_wizard'
    Start-Process -FilePath $wizard -ErrorAction Stop
    Write-Host 'KLASSE Connect instalado. Conclua a associação no assistente.'
    return
}
if (Test-Path -LiteralPath $app) {
    if (-not (Test-Path -LiteralPath $wizard) -or -not (Test-Path -LiteralPath $background)) { throw 'Instalação anterior incompleta. Dados preservados.' }
    $installStage='validate_existing'
    $task=Get-ConnectTask
    Ensure-Shortcut
    if (Test-SamePayload $src $app) {
        Start-Process -FilePath $wizard
        return
    }
    $installStage='upgrade_payload'
    $graceful=Test-Path -LiteralPath (Join-Path $app 'graceful-upgrade-v1') -PathType Leaf
    $running=Test-AgentActive
    # The original 0.1.0 worker cannot drain on demand. Never kill it.
    if ($running -and -not $graceful) { exit 20 }
    Close-SetupWindow
    New-Item -ItemType Directory -Path $journal | Out-Null
    try {
        $state=@{enabled=[bool]$task.Settings.Enabled;running=[bool]$running}
        $tmp=Join-Path $journal 'task.tmp'
        $state | ConvertTo-Json -Compress | Set-Content -LiteralPath $tmp -Encoding Ascii
        Move-Item -LiteralPath $tmp -Destination $metadata
        Copy-Item -LiteralPath $src -Destination $candidate -Recurse
        if (-not (Test-SamePayload $src $candidate)) { throw 'Pacote copiado não corresponde à origem.' }
        Disable-ScheduledTask -TaskName $taskName -TaskPath '\' | Out-Null
        New-Item -ItemType File -Path $stopFile | Out-Null
        if (-not $graceful -and (Test-AgentActive)) { throw 'Agente anterior ainda activo.' }
        $deadline=[DateTime]::UtcNow.AddSeconds(150)
        while (Test-AgentActive) {
            if ([DateTime]::UtcNow -ge $deadline) { throw 'O agente ainda está a concluir uma operação.' }
            Start-Sleep -Milliseconds 500
        }
        Close-SetupWindow
        $lock=Open-WorkerLock
        try {
            Move-Item -LiteralPath $app -Destination $backup
            Move-Item -LiteralPath $candidate -Destination $app
            if (-not (Test-SamePayload $src $app)) { throw 'Verificação da actualização falhou.' }
            New-Item -ItemType File -Path $committed | Out-Null
        } finally { $lock.Dispose() }
        Recover-Upgrade
    } catch {
        Recover-Upgrade
        throw
    }
    Start-Process -FilePath $wizard
    Write-Host 'KLASSE Connect actualizado. Dados locais preservados.'
    return
}
throw 'Estado de instalação inesperado. Dados preservados.'

} finally {
    if ($held) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
