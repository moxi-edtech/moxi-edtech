"""Single-file Windows installer entry point; no elevation or policy bypass."""
import os
from pathlib import Path
import subprocess
import sys

REQUIRED = (
    "Install.ps1",
    "app/KLASSE-Connect/KLASSE-Connect.exe",
    "app/KLASSE-Background/KLASSE-Background.exe",
    "app/KLASSE-Setup/KLASSE-Setup.exe",
)

def payload(root):
    paths = [root / name for name in REQUIRED]
    if not all(p.is_file() for p in paths):
        raise OSError("Pacote incompleto.")
    return paths

def powershell():
    return Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32/WindowsPowerShell/v1.0/powershell.exe"

def verify(root, installer, *, run=subprocess.run):
    """Return True for unsigned pilot; reject invalid or mixed signatures."""
    paths = payload(root)
    env = dict(os.environ, KLASSE_SETUP_EXE=str(installer), KLASSE_INSTALL_SCRIPT=str(paths[0]),
               KLASSE_PAYLOAD_ROOT=str(root))
    command = r"""
$ErrorActionPreference='Stop'
$a=Get-AuthenticodeSignature -LiteralPath $env:KLASSE_SETUP_EXE
$files=@($env:KLASSE_INSTALL_SCRIPT)
foreach ($name in @('KLASSE-Connect','KLASSE-Background','KLASSE-Setup')) {
    $files += Join-Path $env:KLASSE_PAYLOAD_ROOT "app\$name\$name.exe"
}
$sigs=@($a)
foreach ($file in $files) { $sigs += Get-AuthenticodeSignature -LiteralPath $file }
if (@($sigs | Where-Object { $_.Status -ne 'NotSigned' }).Count -eq 0) { exit 10 }
foreach ($sig in $sigs) {
    if ($sig.Status -ne 'Valid' -or -not $sig.TimeStamperCertificate -or
        $sig.SignerCertificate.Subject -cne $a.SignerCertificate.Subject) { exit 1 }
}
exit 0
"""
    result = run([str(powershell()), "-NoProfile", "-NonInteractive", "-Command", command],
                 env=env, shell=False, capture_output=True, timeout=90,
                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if result.returncode not in (0, 10):
        raise OSError("Assinatura digital inválida ou inconsistente.")
    return result.returncode == 10

def install(root, installer, *, run=subprocess.run):
    unsigned = verify(root, installer, run=run)
    args = [str(powershell()), "-NoProfile", "-NonInteractive", "-File", str(root / "Install.ps1")]
    if unsigned:
        args.append("-AllowUnsignedPilot")
    result = run(args,
                 shell=False, capture_output=True, timeout=180,
                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if result.returncode:
        raise OSError("Não foi possível instalar. Os dados existentes foram preservados. Contacte o suporte KLASSE.")

def main():
    root = Path(getattr(sys, "_MEIPASS", Path(__file__).parent)) / "payload"
    if sys.argv[1:] == ["--self-test"]:
        try:
            payload(root)
            return 0
        except OSError:
            return 1
    if sys.platform != "win32" or not getattr(sys, "frozen", False) or sys.argv[1:]:
        return 1
    try:
        install(root, Path(sys.executable))
        return 0
    except (OSError, subprocess.SubprocessError):
        import ctypes
        ctypes.windll.user32.MessageBoxW(None,
            "Não foi possível concluir a instalação. Utilize o instalador oficial e contacte o suporte KLASSE se o problema persistir.",
            "KLASSE Connect", 0x10)
        return 1

if __name__ == "__main__":
    raise SystemExit(main())
