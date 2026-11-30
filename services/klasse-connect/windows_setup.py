"""Native, current-user setup UI. No direct SMS submission or network changes."""
import os
from pathlib import Path
import queue
import subprocess
import sys
import threading

from agent import TOKEN, Unauthorized
from hardware import fingerprint
from setup_wizard import select_modem
from windows_app import exclusive, prepare_configuration, recover_pairing, complete_pairing
from windows_store import data_dir, load
from windows_status import MESSAGES, read_status


def devices(ports):
    groups = {}
    for p in ports:
        if all(type(v) is int and 0 <= v <= 65535 for v in (p.vid, p.pid)):
            groups.setdefault((p.vid, p.pid), []).append(p)
    if len(groups) > 32:
        return []
    result = []
    for key, members in sorted(groups.items()):
        ids = {fingerprint(p) for p in members}
        if None in ids or len(ids) != 1 or len(members) > 4:
            continue
        # Descriptions are local UI only; never logged or transmitted.
        description = " ".join(str(getattr(members[0], "description", "") or "").split())[:72]
        result.append((key, next(iter(ids)), description or "Dispositivo USB", len(members)))
    return result


def qualify(root, choice, *, enumerate_ports, serial_open, route_check=None):
    # Serialize qualification with the worker, not just credential writes.
    with exclusive(root):
        if (root/"config.dpapi").exists():
            raise ValueError("existing association")
        return _qualify(root,choice,enumerate_ports,serial_open,route_check)


def _qualify(root, choice, enumerate_ports, serial_open, route_check):
    # Bind user selection to identity, not to a changing COM number or list index.
    snapshot = list(enumerate_ports())
    key, expected, _, _ = choice
    matches = [p for p in snapshot if (p.vid, p.pid) == key]
    if not matches or {fingerprint(p) for p in matches} != {expected}:
        raise ValueError("device changed")
    groups = sorted({(p.vid,p.pid) for p in snapshot
        if all(type(v) is int and 0 <= v <= 65535 for v in (p.vid,p.pid))})
    answers = iter([str(groups.index(key)+1), "s"])
    initial = True

    def enumerate_checked():
        nonlocal initial
        if initial:
            initial = False
            return snapshot
        return list(enumerate_ports())

    messages = []
    kwargs = {} if route_check is None else {"route_check":route_check}
    selected = select_modem(enumerate_ports=enumerate_checked, serial_open=serial_open,
        read=lambda _:next(answers), show=messages.append, **kwargs)
    if selected is None or selected.fingerprint != expected:
        raise ValueError("modem not qualified")
    cfg = prepare_configuration(root, selected)
    if cfg["fingerprint"] != selected.fingerprint:
        raise ValueError("existing association")
    # Only the human-readable network observation; no raw identifiers or command output.
    warning = next((line for line in messages if line.startswith("Atenção") or
        line.startswith("Rota") or line.startswith("Não foi possível verificar")), "")
    return cfg["fingerprint"], warning


def inspect(root):
    if not (root/"config.dpapi").exists():
        return "new", ""
    cfg = load(root)
    if cfg["paired"]:
        return "paired", ""
    with exclusive(root):
        cfg = load(root)
        if recover_pairing(root,cfg):
            return "paired", ""
        return "pending", cfg["fingerprint"]


def associate(root, code):
    if not TOKEN.fullmatch(code):
        raise ValueError("invalid code")
    with exclusive(root):
        cfg = load(root)
        # Recover a lost pairing response before consuming another code.
        if not recover_pairing(root,cfg):
            complete_pairing(root,cfg,code,automatic_modem=True)
    return True


def start_task(*, run=subprocess.run):
    # Fixed command, no external input; use the same current-user task as installer.
    exe = Path(os.environ.get("SystemRoot", r"C:\Windows"))/"System32"/"WindowsPowerShell"/"v1.0"/"powershell.exe"
    command = "Start-ScheduledTask -TaskName ('KLASSE Connect ' + [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value) -ErrorAction Stop"
    result = run([str(exe),"-NoProfile","-NonInteractive","-Command",command],
        shell=False, capture_output=True, timeout=15,
        creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
    if result.returncode != 0:
        raise OSError("task start failed")


def main(*, self_test=False):
    import tkinter as tk
    from tkinter import ttk

    window = tk.Tk()
    window.title("KLASSE Connect")
    window.minsize(400, 360)
    window.geometry("560x580")
    style = ttk.Style(window)
    style.theme_use("clam")
    window.configure(background="#FFFFFF")
    style.configure("TFrame", background="#FFFFFF")
    style.configure("TLabel", background="#FFFFFF", foreground="#334155", font=("Segoe UI", 10))
    style.configure("Brand.TLabel", foreground="#1F6B3B", font=("Segoe UI", 22, "bold"))
    style.configure("Primary.TButton", background="#E3B23C", foreground="#020617", padding=(16,10), font=("Segoe UI", 10, "bold"))
    style.map("Primary.TButton", background=[("active","#D5A32D"),("disabled","#E2E8F0")])
    style.configure("Heading.TLabel", font=("Segoe UI", 13, "bold"))
    style.configure("TButton", padding=(12,8))
    panel = ttk.Frame(window, padding=24)
    panel.pack(fill="both", expand=True)
    ttk.Label(panel, text="KLASSE Connect", style="Brand.TLabel").pack(anchor="w")
    ttk.Label(panel, text="Configuração do computador da escola").pack(anchor="w", pady=(0,20))
    viewport = ttk.Frame(panel)
    viewport.pack(fill="both", expand=True)
    canvas = tk.Canvas(viewport,highlightthickness=0,background=style.lookup("TFrame","background") or "#f0f0f0")
    scrollbar = ttk.Scrollbar(viewport,orient="vertical",command=canvas.yview)
    canvas.configure(yscrollcommand=scrollbar.set)
    scrollbar.pack(side="right",fill="y")
    canvas.pack(side="left",fill="both",expand=True)
    body = ttk.Frame(canvas)
    frame_id=canvas.create_window((0,0),window=body,anchor="nw")
    body.bind("<Configure>",lambda _:canvas.configure(scrollregion=canvas.bbox("all")))
    canvas.bind("<Configure>",lambda event:canvas.itemconfigure(frame_id,width=event.width))
    def scroll(event):
        canvas.yview_scroll(-int(event.delta/120),"units")
    window.bind("<MouseWheel>",scroll,add="+")
    feedback = tk.StringVar()
    ttk.Label(panel,textvariable=feedback,wraplength=500).pack(anchor="w",fill="x",pady=(8,0))
    events = queue.Queue()
    busy = False
    root = None

    def clear():
        for child in body.winfo_children():
            child.destroy()
        feedback.set("")
        canvas.yview_moveto(0)

    def text(value, heading=False):
        label=ttk.Label(body,text=value,style="Heading.TLabel" if heading else "TLabel",
            wraplength=max(250,canvas.winfo_width()-12),justify="left")
        label.pack(anchor="w",fill="x",pady=(0,10))
        label.bind("<Configure>",lambda event:label.configure(wraplength=max(250,event.width-4)))

    def button(label, action, primary=False):
        control = ttk.Button(body,text=label,command=action,style="Primary.TButton" if primary else "TButton")
        control.pack(anchor="w",pady=(3,3))
        return control

    def task(action, success, failure, on_error=None):
        nonlocal busy
        if busy:
            return
        busy = True
        feedback.set("Aguarde…")
        def work():
            try:
                result = action()
                events.put((success,result,None))
            except (Exception, SystemExit):
                # Never display exception text, device token, raw network data or subprocess output.
                events.put((on_error,None,failure))
        threading.Thread(target=work,daemon=True).start()

    def poll():
        nonlocal busy
        try:
            callback,result,error = events.get_nowait()
            busy = False
            feedback.set(error or "")
            if callback:
                callback(result)
                if error:
                    feedback.set(error)
        except queue.Empty:
            pass
        window.after(100,poll)

    def start():
        task(start_task,lambda _:ready(True),
            "Não foi possível iniciar o agente. Tente novamente.")

    def ready(started=False):
        clear()
        text("Computador associado",True)
        status_title = ttk.Label(body,style="Heading.TLabel")
        status_title.pack(anchor="w",pady=(6,4))
        status_detail = ttk.Label(body,wraplength=420,justify="left")
        status_detail.pack(anchor="w",fill="x",pady=(0,16))
        def refresh_status():
            if not status_title.winfo_exists():
                return
            state = read_status(root) if root is not None else "stale"
            label, detail = MESSAGES[state]
            status_title.configure(text=label,foreground="#1F6B3B" if state=="ready" else "#92400E")
            status_detail.configure(text=detail)
            if state in ("stale","starting","offline"):
                restart.state(["!disabled"])
            else:
                restart.state(["disabled"])
            window.after(2000,refresh_status)
        text("O envio de SMS é gerido na Central de SMS do KLASSE.")
        restart = button("Iniciar agente",start)
        button("Fechar e manter em segundo plano",lambda:None if busy else window.destroy(),True)
        refresh_status()

    def code_page(hw, warning=""):
        clear()
        text("2. Associar à escola",True)
        text("Modem identificado automaticamente. Na Central de SMS, autorize este computador e copie o código temporário.")
        if warning:
            text(warning)
        text("Código temporário do computador")
        code = ttk.Entry(body,show="•")
        code.pack(fill="x")
        def submit():
            value=code.get().strip().lower()
            if not TOKEN.fullmatch(value):
                feedback.set("Introduza o código completo da Central de SMS.")
                return
            def paired(_):
                code.delete(0,"end")
                ready()
                start()
            task(lambda:associate(root,value),paired,
                "Associação não confirmada. Verifique a internet ou gere um novo código. Pode repetir sem perder a credencial.")
        button("Associar e iniciar",submit,True)
        code.bind("<Return>",lambda _:submit())
        code.focus_set()

    def list_page():
        clear()
        text("1. Ligar o modem",True)
        text("Ligue o modem USB com o cartão SIM. Utilize a internet da escola.")
        select = tk.Listbox(body,height=5,exportselection=False)
        select.pack(fill="x",pady=(0,8))
        options = []
        def refresh():
            def read():
                from serial.tools import list_ports
                return devices(list_ports.comports())
            def display(rows):
                options[:] = rows
                select.delete(0,"end")
                for _,_,label,count in rows:
                    select.insert("end",f"{label} ({count} porta(s))")
                if len(rows)==1:
                    select.selection_set(0)
                feedback.set("" if rows else "Nenhum modem identificável. Ligue o modem e actualize.")
            task(read,display,"Não foi possível detectar os dispositivos. Verifique a ligação USB.")
        def verify():
            indices=select.curselection()
            if len(indices)!=1:
                feedback.set("Seleccione o modem da escola.")
                return
            choice=options[indices[0]]
            def run():
                import serial
                from serial.tools import list_ports
                return qualify(root,choice,enumerate_ports=list_ports.comports,
                    serial_open=lambda name:serial.Serial(name,baudrate=115200,timeout=0.1,write_timeout=1))
            task(run,lambda result:code_page(*result),
                "Modem não qualificado. Verifique o SIM, a rede e se há outro dispositivo igual ligado.")
        button("Actualizar dispositivos",refresh)
        button("Continuar com este modem",verify,True)
        def detect_again():
            if select.winfo_exists():
                if not busy and not options:
                    refresh()
                window.after(3000,detect_again)
        if not self_test:
            refresh()
            window.after(3000,detect_again)

    def initial(result):
        state,hw=result
        if state=="paired":
            ready()
        elif state=="pending":
            code_page(hw)
        else:
            list_page()

    def begin():
        nonlocal root
        try:
            root=data_dir()
        except OSError:
            feedback.set("Não foi possível abrir o perfil Windows.")
            return
        task(lambda:inspect(root),initial,
            "Não foi possível verificar a associação. Verifique a internet ou feche outra instância.")
    button("Tentar novamente",begin)
    window.protocol("WM_DELETE_WINDOW",lambda:None if busy else window.destroy())
    if self_test:
        list_page()
        window.update_idletasks()
        window.update()
        code_page("a"*64,"Atenção: verifique a rota de rede.")
        window.update_idletasks()
        window.update()
        ready(True)
        window.update_idletasks()
        window.update()
        assert window.winfo_exists()
        window.destroy()
        return 0
    begin()
    window.after(100,poll)
    window.mainloop()
    return 0


if __name__ == "__main__":
    if sys.argv[1:]==["--self-test"]:
        try:
            code=main(self_test=True)
        except Exception:
            code=1
        raise SystemExit(code)
    raise SystemExit(main())
