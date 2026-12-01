"""Local, non-authoritative and secret-free agent status."""
import json
import os
from pathlib import Path
import tempfile
import time

MESSAGES = {
    "starting": ("A ligar", "A verificar a ligação ao KLASSE."),
    "ready": ("Modem disponível", "Ligação confirmada ao KLASSE. O envio depende da autorização da escola."),
    "absent": ("Ligue o modem", "Ligue o modem USB associado. A reconexão é automática."),
    "not_ready": ("Modem indisponível", "Verifique o cartão SIM e a cobertura móvel."),
    "unverified": ("Modem não confirmado", "Verifique se o modem associado está ligado e livre."),
    "offline": ("Ligação temporariamente indisponível", "Verifique a internet da escola. Tentaremos novamente automaticamente."),
    "revoked": ("Associação indisponível", "Contacte o administrador da escola para verificar a associação."),
    "stale": ("Agente não confirmado", "Abra o KLASSE Connect e inicie o agente se necessário."),
    "network_warning": ("Verifique a internet", "Use o Wi-Fi ou cabo da escola em vez da internet do modem."),
}

def write_status(root, state, *, now=time.time):
    if state not in MESSAGES or state == "stale":
        return
    root = Path(root)
    try:
        fd, name = tempfile.mkstemp(dir=root, prefix=".status-")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as stream:
                json.dump({"state": state, "at": now()}, stream)
            os.replace(name, root / "status.json")
        finally:
            if os.path.exists(name):
                os.unlink(name)
    except OSError:
        # A cosmetic status failure must never interrupt the transport.
        pass

def read_status(root, *, now=time.time):
    try:
        with (Path(root) / "status.json").open(encoding="utf-8") as stream:
            value = json.loads(stream.read(1024))
        state, at = value["state"], value["at"]
        age = now() - at
        if state in MESSAGES and 0 <= age <= 90:
            return state
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return "stale"
