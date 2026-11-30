[CmdletBinding(SupportsShouldProcess)]
param()
$ErrorActionPreference='Stop'
$root=Join-Path $env:LOCALAPPDATA 'KLASSE Connect'
$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$name="KLASSE Connect $sid"
if ($PSCmdlet.ShouldProcess($name,'Stop and uninstall KLASSE Connect; preserve data')) {
    if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
        Stop-ScheduledTask -TaskName $name
        Unregister-ScheduledTask -TaskName $name -Confirm:$false
    }
    $shortcut=Join-Path ([Environment]::GetFolderPath('Programs')) 'KLASSE Connect.lnk'
    if (Test-Path $shortcut) { Remove-Item -LiteralPath $shortcut -Force }
    $app=Join-Path $root 'app'
    if (Test-Path $app) { Remove-Item -LiteralPath $app -Recurse -Force }
    Write-Host 'Local ledger and encrypted configuration retained. Revoke gateway in KLASSE before decommissioning.'
}
