"""Windows CurrentUser DPAPI. No machine-wide shared credential."""
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import tempfile
import re

HEX = re.compile(r"[a-f0-9]{64}")
USB = re.compile(r"[0-9a-fA-F]{4}:[0-9a-fA-F]{4}")


class Blob(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_ubyte))]


def crypt(value, decrypt=False):
    if os.name != "nt":
        raise OSError("Windows DPAPI required")
    api = ctypes.WinDLL("crypt32", use_last_error=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    source = (ctypes.c_ubyte * len(value)).from_buffer_copy(value)
    inp = Blob(len(value), ctypes.cast(source, ctypes.POINTER(ctypes.c_ubyte)))
    out = Blob()
    fn = api.CryptUnprotectData if decrypt else api.CryptProtectData
    fn.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p,
                   ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
    fn.restype = wintypes.BOOL
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    kernel.LocalFree.restype = ctypes.c_void_p
    try:
        if not fn(ctypes.byref(inp), None, None, None, None, 1, ctypes.byref(out)):
            raise ctypes.WinError(ctypes.get_last_error())
        return ctypes.string_at(out.pbData, out.cbData)
    finally:
        ctypes.memset(source, 0, len(value))
        if out.pbData:
            ctypes.memset(out.pbData, 0, out.cbData)
            kernel.LocalFree(out.pbData)


def data_dir():
    if os.name != "nt" or not os.environ.get("LOCALAPPDATA"):
        raise OSError("Windows user profile required")
    return Path(os.environ["LOCALAPPDATA"]) / "KLASSE Connect" / "data"


def validate(config):
    if not isinstance(config, dict) or set(config)!={"token","fingerprint","usb_ids","paired"}:
        raise ValueError("invalid configuration")
    if not isinstance(config["token"], str) or not HEX.fullmatch(config["token"]):
        raise ValueError("invalid token")
    if not isinstance(config["fingerprint"], str) or not HEX.fullmatch(config["fingerprint"]):
        raise ValueError("invalid modem")
    ids=config["usb_ids"]
    if not isinstance(ids,list) or not 1<=len(ids)<=4 or any(not isinstance(x,str) or not USB.fullmatch(x) for x in ids):
        raise ValueError("invalid USB IDs")
    if type(config["paired"]) is not bool:
        raise ValueError("invalid pairing state")
    return config


def save(config, root=None):
    validate(config)
    root=Path(root) if root is not None else data_dir()
    root.mkdir(parents=True,exist_ok=True)
    path=root/"config.dpapi"
    encrypted=crypt(json.dumps(config,separators=(",",":")).encode())
    fd,tmp=tempfile.mkstemp(dir=root,prefix=".config-")
    try:
        with os.fdopen(fd,"wb") as file:
            file.write(encrypted)
            file.flush()
            os.fsync(file.fileno())
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def load(root=None):
    path=(Path(root) if root is not None else data_dir())/"config.dpapi"
    with path.open("rb") as file:
        value=file.read(65537)
    if not value or len(value)>65536:
        raise ValueError("invalid encrypted config")
    return validate(json.loads(crypt(value,decrypt=True)))
