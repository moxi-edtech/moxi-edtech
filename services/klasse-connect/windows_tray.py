"""Optional Windows tray companion; it never owns or stops SMS processing."""
import logging
from pathlib import Path
import subprocess
import sys
import threading

from windows_status import MESSAGES, read_status

def tray_image(state):
    from PIL import Image, ImageDraw
    bitmap = Image.new("RGBA", (64, 64))
    draw = ImageDraw.Draw(bitmap)
    draw.rounded_rectangle((2, 2, 62, 62), radius=13, fill="#1F6B3B")
    draw.line((18, 15, 18, 47), fill="white", width=6)
    draw.line((19, 32, 37, 15), fill="white", width=6)
    draw.line((19, 32, 38, 49), fill="white", width=6)
    draw.ellipse((43, 43, 62, 62), fill="#22C55E" if state == "ready" else "#E3B23C", outline="white", width=2)
    return bitmap

def self_test():
    """Packaging smoke only: no agent, no credentials, no shell notification."""
    try:
        import pystray
        icon = pystray.Icon("klasse-connect-smoke", tray_image("ready"), "KLASSE Connect")
        return 0 if icon.icon.size == (64, 64) else 1
    except Exception:
        return 1

def start_tray(root):
    stop = threading.Event()
    def run():
        try:
            import pystray
            def open_setup(icon, item):
                executable = Path(sys.executable).parent.parent / "KLASSE-Setup" / "KLASSE-Setup.exe"
                if getattr(sys, "frozen", False) and executable.is_file():
                    try:
                        subprocess.Popen([str(executable)], shell=False)
                    except OSError:
                        logging.getLogger("klasse-connect").warning("Could not open setup.")
            icon = pystray.Icon("klasse-connect", tray_image("starting"), "KLASSE Connect",
                menu=pystray.Menu(pystray.MenuItem("Abrir KLASSE Connect", open_setup, default=True)))
            def refresh(current):
                current.visible = True
                previous = None
                while not stop.is_set():
                    state = read_status(root)
                    if state != previous:
                        current.icon = tray_image(state)
                        current.title = "KLASSE Connect — " + MESSAGES[state][0]
                        previous = state
                    stop.wait(3)
                current.stop()
            icon.run(setup=refresh)
        except Exception:
            logging.getLogger("klasse-connect").warning("Tray unavailable; agent continues.")
    threading.Thread(target=run, daemon=True, name="klasse-tray").start()
    return stop
