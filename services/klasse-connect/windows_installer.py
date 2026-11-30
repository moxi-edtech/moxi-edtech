"""Single-file Windows installer entry point; no elevation or policy bypass."""
import os
from pathlib import Path
import subprocess
import tempfile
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

class UpgradeBusy(OSError):
    pass

def install(root, installer, *, run=subprocess.run, diagnostic=None):
    unsigned = verify(root, installer, run=run)
    args = [str(powershell()), "-NoProfile", "-NonInteractive", "-File", str(root / "Install.ps1")]
    if unsigned:
        args.append("-AllowUnsignedPilot")
    # Redirect to files, not pipes: a GUI child may inherit the handles.
    # Waiting for PowerShell must not wait for the opened setup window to exit.
    with tempfile.TemporaryFile() as output:
        result = run(args, shell=False, stdout=output, stderr=subprocess.STDOUT, timeout=420,
                     creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if diagnostic is not None:
            output.seek(0)
            diagnostic.write_bytes(output.read(8192))
    if result.returncode == 20:
        raise UpgradeBusy('legacy agent active')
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
    ci_smoke = (sys.argv[1:] == ["--ci-install"] and
                os.environ.get("GITHUB_ACTIONS") == "true" and os.environ.get("RUNNER_OS") == "Windows")
    if sys.platform != "win32" or not getattr(sys, "frozen", False) or (sys.argv[1:] and not ci_smoke):
        return 1
    return show_install(root, Path(sys.executable), ci_smoke=ci_smoke)

def show_install(root, executable, *, ci_smoke=False):
    import tkinter as tk
    from tkinter import ttk
    import threading
    import queue
    window = tk.Tk()
    window.title("KLASSE Connect — Instalação")
    window.geometry("460x265")
    window.resizable(False, False)
    window.configure(bg="#FFFFFF")
    panel = tk.Frame(window, bg="#FFFFFF", padx=28, pady=26)
    panel.pack(fill="both", expand=True)
    tk.Label(panel,text="KLASSE Connect",bg="#FFFFFF",fg="#1F6B3B",
             font=("Segoe UI",22,"bold")).pack(anchor="w")
    message = tk.StringVar(value="A instalar o KLASSE Connect…")
    tk.Label(panel,textvariable=message,bg="#FFFFFF",fg="#334155",
             font=("Segoe UI",11),wraplength=400,justify="left").pack(anchor="w",pady=16)
    style=ttk.Style(window)
    style.theme_use("clam")
    style.configure("Install.Horizontal.TProgressbar",background="#E3B23C",troughcolor="#E2E8F0")
    progress=ttk.Progressbar(panel,mode="indeterminate",style="Install.Horizontal.TProgressbar")
    progress.pack(fill="x")
    progress.start(12)
    result=queue.Queue()
    code=1
    def perform():
        try:
            diagnostic = Path(os.environ["RUNNER_TEMP"]) / "klasse-install-smoke.log" if ci_smoke else None
            install(root,executable,diagnostic=diagnostic)
            result.put(0)
        except UpgradeBusy:
            result.put(20)
        except Exception:
            result.put(1)
    def poll():
        nonlocal code
        try:
            code=result.get_nowait()
        except queue.Empty:
            window.after(100,poll)
            return
        progress.stop()
        if code==0 or ci_smoke:
            window.destroy()
        else:
            progress.pack_forget()
            message.set("O agente anterior está activo. Contacte o administrador da escola para actualizar sem interromper SMS." if code==20 else "Não foi possível concluir a instalação. Utilize o instalador oficial ou contacte o suporte KLASSE.")
            ttk.Button(panel,text="Fechar",command=window.destroy).pack(anchor="e")
            window.protocol("WM_DELETE_WINDOW",window.destroy)
    window.protocol("WM_DELETE_WINDOW",lambda:None)
    threading.Thread(target=perform,daemon=True).start()
    window.after(100,poll)
    window.mainloop()
    return code

if __name__ == "__main__":
    raise SystemExit(main())
