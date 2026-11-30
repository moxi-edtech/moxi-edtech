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
    paths = payload(root)
    env = dict(os.environ, KLASSE_SETUP_EXE=str(installer), KLASSE_INSTALL_SCRIPT=str(paths[0]))
    command = r"""
$ErrorActionPreference='Stop'
$a=Get-AuthenticodeSignature -LiteralPath $env:KLASSE_SETUP_EXE
$b=Get-AuthenticodeSignature -LiteralPath $env:KLASSE_INSTALL_SCRIPT
if ($a.Status -ne 'Valid' -or $b.Status -ne 'Valid' -or
    -not $a.TimeStamperCertificate -or -not $b.TimeStamperCertificate -or
    $a.SignerCertificate.Subject -ne $b.SignerCertificate.Subject) { exit 1 }
exit 0
"""
    result = run([str(powershell()), "-NoProfile", "-NonInteractive", "-Command", command],
                 env=env, shell=False, capture_output=True, timeout=90,
                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if result.returncode:
        raise OSError("A assinatura digital do instalador não é válida.")

def install(root, installer, *, run=subprocess.run):
    verify(root, installer, run=run)
    result = run([str(powershell()), "-NoProfile", "-NonInteractive", "-File", str(root / "Install.ps1")],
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
            "Não foi possível concluir a instalação. Utilize o instalador oficial assinado e contacte o suporte KLASSE se o problema persistir.",
            "KLASSE Connect", 0x10)
        return 1

if __name__ == "__main__":
    raise SystemExit(main())
