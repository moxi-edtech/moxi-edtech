[CmdletBinding()]
param([Parameter(Mandatory)][string[]]$Paths,[Parameter(Mandatory)][string]$PublisherSubject)
$ErrorActionPreference='Stop'
if ([string]::IsNullOrWhiteSpace($PublisherSubject)) { throw 'Publisher identity required' }
foreach ($path in $Paths) {
    $s=Get-AuthenticodeSignature -LiteralPath (Resolve-Path -LiteralPath $path).Path
    if ($s.Status -ne 'Valid' -or -not $s.TimeStamperCertificate -or $s.SignerCertificate.Subject -cne $PublisherSubject) {
        throw "Signature, timestamp or publisher validation failed: $path"
    }
}
