"""Interactive enrollment utility and background launcher (Windows pilot)."""
import argparse
import getpass
import logging
from logging.handlers import RotatingFileHandler
import secrets
import sys
from contextlib import contextmanager
from pathlib import Path

from agent import post, Unauthorized, TOKEN
from windows_store import data_dir, load, save, validate
import worker
from windows_status import write_status
from setup_wizard import select_modem


@contextmanager
def exclusive(root):
    # OS byte-range lock survives no process; file persists across restarts.
    import msvcrt
    root.mkdir(parents=True,exist_ok=True)
    with (root/"worker.lock").open("a+b") as file:
        if file.tell()==0:
            file.write(b"\0")
            file.flush()
        file.seek(0)
        msvcrt.locking(file.fileno(),msvcrt.LK_NBLCK,1)
        try:
            yield
        finally:
            file.seek(0)
            msvcrt.locking(file.fileno(),msvcrt.LK_UNLCK,1)


def prepare_configuration(root, selected):
    """Persist one credential before any pairing request; never overwrite it."""
    if (root/"config.dpapi").exists():
        return load(root)
    cfg=validate({"token":secrets.token_hex(32),
                  "fingerprint":selected.fingerprint,
                  "usb_ids":list(selected.usb_ids),
                  "paired":False})
    save(cfg,root)
    return cfg


def recover_pairing(root, cfg):
    if cfg["paired"]:
        return True
    try:
        post(cfg["token"],{"action":"heartbeat","state":"unverified"})
    except Unauthorized:
        return False
    cfg={**cfg,"paired":True}
    save(cfg,root)
    return True


def complete_pairing(root, cfg, code, *, automatic_modem=False):
    if cfg["paired"] or not TOKEN.fullmatch(code):
        raise ValueError("invalid pairing request")
    payload={"action":"pair","code":code}
    if automatic_modem:
        payload["fingerprint"]=cfg["fingerprint"]
    post(cfg["token"],payload)
    save({**cfg,"paired":True},root)


def configure(root):
    path=root/"config.dpapi"
    if path.exists():
        cfg=load(root)
        if cfg["paired"]:
            print("Ja associado. Revogue no KLASSE antes de reconfigurar.")
            return 2
        # Lost response: verify persisted credential, not a newly generated one.
        if recover_pairing(root,cfg):
            print("Associacao recuperada.")
            return 0
    else:
        selected=select_modem()
        if selected is None:
            print("Configuração não concluída. Nenhuma associação criada.")
            return 2
        cfg=prepare_configuration(root,selected)
    code=getpass.getpass("Codigo de associacao: ").strip()
    if not TOKEN.fullmatch(code):
        print("Codigo invalido.")
        return 2
    complete_pairing(root,cfg,code)
    print("Associacao confirmada.")
    return 0


def run_background():
    root=data_dir()
    root.mkdir(parents=True,exist_ok=True)
    logger=logging.getLogger("klasse-connect")
    logger.setLevel(logging.INFO)
    handler=RotatingFileHandler(root/"agent.log",maxBytes=256*1024,backupCount=2,encoding="utf-8")
    logger.addHandler(handler)
    try:
        with exclusive(root):
            stop_file = root.parent / '.upgrade-state' / 'stop'
            if stop_file.exists():
                return 0
            cfg=load(root)
            if not cfg["paired"]:
                logger.warning("Enrollment pending.")
                return 2
            args=["--fingerprint",cfg["fingerprint"],"--ledger",str(root/"attempts.db"),"--enable-pilot-send"]
            for value in cfg["usb_ids"]:
                args.extend(["--usb-id",value])
            logger.info("Agent started.")
            # Capture exit only; no exception payload or secret in log.
            from windows_tray import start_tray
            write_status(root,"starting")
            tray_stop = start_tray(root)
            try:
                return worker.main(args,credential=cfg["token"],
                                   report=lambda state:write_status(root,state),
                                   should_stop=stop_file.exists) or 0
            except SystemExit as exc:
                logger.warning("Agent stopped (code %s).",exc.code if isinstance(exc.code,int) else 1)
                return exc.code if isinstance(exc.code,int) else 1
            finally:
                tray_stop.set()
    except (OSError,ValueError,RuntimeError):
        logger.warning("Agent unavailable: configuration, local lock or storage error.")
        return 2
    finally:
        logger.removeHandler(handler)
        handler.close()


def main():
    parser=argparse.ArgumentParser(description="KLASSE Connect Windows pilot")
    parser.add_argument("command",choices=["configure","status"])
    args=parser.parse_args()
    root=data_dir()
    try:
        with exclusive(root):
            if args.command=="configure":
                return configure(root)
            cfg=load(root)
            print("Associado" if cfg["paired"] else "Associacao pendente")
            return 0
    except (OSError,ValueError,Unauthorized):
        print("Operacao indisponivel. Verifique a configuracao ou ligacao.")
        return 2


if __name__=="__main__":
    sys.exit(main())
