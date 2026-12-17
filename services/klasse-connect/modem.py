"""Read-only GSM modem probe. No SIM credentials or message content are collected."""
from dataclasses import asdict, dataclass
import re
import time
from typing import Callable

MAX_RESPONSE = 4096
FINAL_ERROR = re.compile(r"^(ERROR|\+CME ERROR:.*|\+CMS ERROR:.*)$")


class ATError(Exception):
    pass


class ATTimeout(ATError):
    pass


class ATRejected(ATError):
    pass


def command(port, value: str, timeout: float = 3.0) -> list[str]:
    # Only fixed, read-only commands used by the probe are allowed.
    if value not in {"AT", "AT+CPIN?", "AT+CSQ", "AT+CREG?", "AT+CEREG?", "AT+CMGF=?"}:
        raise ValueError("unsupported probe command")
    port.reset_input_buffer()
    payload = (value + "\r").encode("ascii")
    if port.write(payload) != len(payload):
        raise ATError("short write")
    deadline = time.monotonic() + timeout
    received = 0
    line = bytearray()
    lines = []
    while time.monotonic() < deadline:
        byte = port.read(1)
        if not byte:
            continue
        received += len(byte)
        if received > MAX_RESPONSE:
            raise ATError("response too large")
        if byte not in (b"\r", b"\n"):
            line.extend(byte)
            continue
        if not line:
            continue
        item = line.decode("ascii", errors="replace").strip()
        line.clear()
        if item == value:
            continue
        if item == "OK":
            return lines
        if FINAL_ERROR.fullmatch(item):
            raise ATRejected("command rejected")
        lines.append(item)
    raise ATTimeout("command timeout")


def field(lines: list[str], prefix: str) -> str | None:
    matches = [line[len(prefix):].strip() for line in lines if line.startswith(prefix)]
    return matches[0] if len(matches) == 1 else None


def registration(lines: list[str], prefix: str) -> int | None:
    value = field(lines, prefix)
    if value is None:
        return None
    # Query responses include <n>,<stat>. Ignore unsolicited one-field events.
    match = re.fullmatch(r"\d+,\s*(\d+)(?:,.*)?", value)
    return int(match[1]) if match else None


def text_mode(lines: list[str]) -> bool:
    value = field(lines, "+CMGF:")
    if value is None:
        return False
    # Common responses are (0,1), (0-1), or (1).
    if not re.fullmatch(r"\([\d,\s-]+\)", value):
        return False
    for part in value[1:-1].split(","):
        bounds = [p.strip() for p in part.split("-")]
        if len(bounds) == 1 and bounds[0] == "1":
            return True
        if len(bounds) == 2 and all(p.isdigit() for p in bounds):
            if int(bounds[0]) <= 1 <= int(bounds[1]):
                return True
    return False


@dataclass(frozen=True)
class ModemStatus:
    state: str
    port: str
    sim_ready: bool | None = None
    signal_rssi: int | None = None
    circuit_registration: int | None = None
    eps_registration: int | None = None
    sms_text_mode: bool | None = None

    def as_dict(self):
        return asdict(self)


def probe(port_name: str, open_port: Callable) -> ModemStatus:
    try:
        with open_port(port_name) as port:
            command(port, "AT")
            def query(value):
                try:
                    return command(port, value)
                except ATRejected:
                    return []
            # A timeout aborts the entire session: a late OK must not be
            # interpreted as belonging to the next command.
            pin = field(query("AT+CPIN?"), "+CPIN:")
            signal = field(query("AT+CSQ"), "+CSQ:")
            match = re.fullmatch(r"(\d+),\s*\d+", signal or "")
            rssi = int(match[1]) if match else None
            if rssi is not None and not 0 <= rssi <= 31:
                rssi = None
            circuit = registration(query("AT+CREG?"), "+CREG:")
            eps = registration(query("AT+CEREG?"), "+CEREG:")
            sms = text_mode(query("AT+CMGF=?"))
            # EPS registration alone does not establish SMS delivery support.
            ready = pin == "READY" and (circuit in (1, 5) or eps in (1, 5)) and sms
            return ModemStatus("ready_for_test" if ready else "not_ready", port_name,
                               None if pin is None else pin == "READY",
                               rssi, circuit, eps, sms)
    except (ATError, OSError):
        return ModemStatus("unverified", port_name)
