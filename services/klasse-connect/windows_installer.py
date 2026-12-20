"""Single-file Windows installer entry point; no elevation or policy bypass."""
import os
import ntpath
from pathlib import Path
import subprocess
import tempfile
import traceback
import re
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

def diagnostic_line(path, message):
    """Diagnostics must never prevent installation or contain credentials."""
    if path is not None:
        try:
            with path.open("a", encoding="utf-8") as stream:
                stream.write(message + "\n")
        except OSError:
            pass

def diagnostic_output(path, data, *, sanitized=False):
    if path is not None and isinstance(data, bytes):
        # Keep raw child output only in the disposable CI fixture.
        decoded = data[:8192].decode("utf-8", errors="replace")
        if not sanitized:
            diagnostic_line(path, decoded)
            return
        for line in decoded.splitlines():
            if re.fullmatch(r"KLASSE_INSTALL_ERROR stage=[a-z_]+ category=[A-Za-z]+ line=\d+ hresult=-?\d+", line.strip()):
                diagnostic_line(path, line.strip())

def production_diagnostic():
    # Unique file in the current user's temp folder; no overwriting an existing path.
    try:
        fd, name = tempfile.mkstemp(prefix="klasse-connect-install-", suffix=".log")
        os.close(fd)
        return Path(name)
    except OSError:
        return None

def child_environment():
    env = dict(os.environ)
    if getattr(sys, "frozen", False):
        env["PYINSTALLER_RESET_ENVIRONMENT"] = "1"
        # Do not leak the one-file Tcl/Tk bundle paths to the installed wizard.
        for name in ("TCL_LIBRARY", "TK_LIBRARY"):
            env.pop(name, None)
    if sys.platform == "win32":
        # A process launched from pwsh 7 can inherit its PSModulePath and
        # module analysis cache. Windows PowerShell 5.1 cannot load those
        # .NET modules. This installer uses only the inbox Windows modules.
        # Keep the parent environment untouched and do not search user modules.
        system_root = os.environ.get("SystemRoot", r"C:\Windows")
        system32 = ntpath.join(system_root, "System32")
        ps_home = ntpath.join(system32, "WindowsPowerShell", "v1.0")
        for name in tuple(env):
            if name.upper() in ("PSMODULEPATH", "PSMODULEANALYSISCACHEPATH", "PATH"):
                env.pop(name)
        env["PSModulePath"] = ntpath.join(ps_home, "Modules")
        env["PATH"] = ";".join((system32, system_root, ntpath.join(system32, "Wbem"), ps_home))
    return env

def run_external(args, **kwargs):
    # PyInstaller sets the process DLL search directory to the frozen bundle.
    # Windows PowerShell must load its own system libraries, not bundled ones.
    if sys.platform != "win32" or not getattr(sys, "frozen", False):
        return subprocess.run(args, **kwargs)
    import ctypes
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    set_directory = kernel.SetDllDirectoryW
    set_directory.argtypes = [ctypes.c_wchar_p]
    set_directory.restype = ctypes.c_int
    if not set_directory(None):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return subprocess.run(args, **kwargs)
    finally:
        set_directory(str(sys._MEIPASS))

def verify(root, installer, *, run=run_external, diagnostic=None, sanitized=False):
    """Return True for unsigned pilot; reject invalid or mixed signatures."""
    paths = payload(root)
    env = dict(child_environment(), KLASSE_SETUP_EXE=str(installer), KLASSE_INSTALL_SCRIPT=str(paths[0]),
               KLASSE_PAYLOAD_ROOT=str(root))
    diagnostic_line(diagnostic, "stage=signature_verification")
    command = r"""
$ErrorActionPreference='Stop'
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1" -ErrorAction Stop
$a=Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $env:KLASSE_SETUP_EXE
$files=@($env:KLASSE_INSTALL_SCRIPT)
foreach ($name in @('KLASSE-Connect','KLASSE-Background','KLASSE-Setup')) {
    $files += Join-Path $env:KLASSE_PAYLOAD_ROOT "app\$name\$name.exe"
}
$sigs=@($a)
foreach ($file in $files) { $sigs += Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $file }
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
    diagnostic_line(diagnostic, "signature_exit=" + str(result.returncode))
    diagnostic_output(diagnostic, getattr(result, "stdout", None), sanitized=sanitized)
    diagnostic_output(diagnostic, getattr(result, "stderr", None), sanitized=sanitized)
    if result.returncode not in (0, 10):
        raise OSError("Assinatura digital inválida ou inconsistente.")
    return result.returncode == 10

class UpgradeBusy(OSError):
    pass

def install(root, installer, *, run=run_external, diagnostic=None, sanitized=False):
    diagnostic_line(diagnostic, "stage=payload")
    unsigned = verify(root, installer, run=run, diagnostic=diagnostic, sanitized=sanitized)
    args = [str(powershell()), "-NoProfile", "-NonInteractive", "-File", str(root / "Install.ps1")]
    if unsigned:
        args.append("-AllowUnsignedPilot")
    # Redirect to files, not pipes: a GUI child may inherit the handles.
    # Waiting for PowerShell must not wait for the opened setup window to exit.
    diagnostic_line(diagnostic, "stage=install_script")
    with tempfile.TemporaryFile() as output:
        try:
            result = run(args, shell=False, env=child_environment(), stdout=output,
                         stderr=subprocess.STDOUT, timeout=420,
                         creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            diagnostic_line(diagnostic, "install_exit=" + str(result.returncode))
        finally:
            if diagnostic is not None:
                output.seek(0)
                diagnostic_output(diagnostic, output.read(8192), sanitized=sanitized)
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
    diagnostic = (Path(os.environ.get("RUNNER_TEMP") or tempfile.gettempdir()) /
                  "klasse-install-smoke.log") if ci_smoke else production_diagnostic()
    diagnostic_line(diagnostic, "stage=gui_start")
    try:
        return show_install(root, Path(sys.executable), ci_smoke=ci_smoke, diagnostic=diagnostic)
    except Exception:
        if diagnostic is not None:
            diagnostic_line(diagnostic, traceback.format_exc(limit=8) if ci_smoke else "error=gui_failure")
            return 1
        raise

def show_install(root, executable, *, ci_smoke=False, diagnostic=None):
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
            install(root,executable,diagnostic=diagnostic,sanitized=not ci_smoke)
            result.put(0)
        except UpgradeBusy:
            result.put(20)
        except Exception as exc:
            try:
                if diagnostic is not None:
                    diagnostic_line(diagnostic, traceback.format_exc(limit=8) if ci_smoke else "error="+type(exc).__name__)
            finally:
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
            message.set("O agente anterior está activo. A instalação foi preservada." if code==20 else "Não foi possível concluir a instalação. Pode tentar novamente sem perder os seus dados.")
            if diagnostic is not None:
                def copy_diagnostic():
                    try:
                        window.clipboard_clear()
                        window.clipboard_append(diagnostic.read_text(encoding="utf-8")[:4096])
                        window.update()
                    except OSError:
                        message.set("Diagnóstico local indisponível.")
                ttk.Button(panel,text="Copiar diagnóstico",command=copy_diagnostic).pack(side="left")
            ttk.Button(panel,text="Fechar",command=window.destroy).pack(side="right")
            window.protocol("WM_DELETE_WINDOW",window.destroy)
    window.protocol("WM_DELETE_WINDOW",lambda:None)
    threading.Thread(target=perform,daemon=True).start()
    window.after(100,poll)
    window.mainloop()
    return code

if __name__ == "__main__":
    raise SystemExit(main())
