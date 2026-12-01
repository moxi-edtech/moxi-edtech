"""Guided, read-only modem qualification before existing device enrollment.
No automatic AT probing of unknown USB devices, network changes or SMS send.
"""
from dataclasses import dataclass
from hardware import discover, fingerprint
from network_route import check_network_route


@dataclass(frozen=True)
class SelectedModem:
    fingerprint: str
    usb_ids: tuple[str, ...]


def _select(enumerate_ports, serial_open, read, show, route_check):
    ports = list(enumerate_ports())
    groups = {}
    for p in ports:
        if all(type(v) is int and 0 <= v <= 65535 for v in (p.vid, p.pid)):
            groups.setdefault((p.vid, p.pid), []).append(p)
    choices = sorted(groups)
    if not choices or len(choices) > 32:
        show('Não foi possível identificar uma lista segura de dispositivos USB. Ligue o modem e tente novamente.')
        return None
    show('1/3 — Escolha o modem USB. Confirme o VID:PID no equipamento ou na documentação homologada.')
    for index, key in enumerate(choices, 1):
        # COM names are OS supplied. Do not display USB serial, manufacturer free text or SIM data.
        show(f'{index}. {key[0]:04X}:{key[1]:04X} ({len(groups[key])} porta(s) serial)')
    choice = read('Número do dispositivo (0 para cancelar): ').strip()
    if not choice.isascii() or not choice.isdecimal() or len(choice) > 2 or not 1 <= int(choice) <= len(choices):
        return None
    key = choices[int(choice)-1]
    initial = {fingerprint(p) for p in groups[key]}
    if None in initial or len(initial) != 1:
        show('Identidade USB ausente ou ambígua. Desligue os outros equipamentos iguais e tente novamente.')
        return None
    expected = next(iter(initial))
    if read('Autoriza somente a sondagem AT de leitura deste dispositivo? [s/N]: ').strip().lower() != 's':
        return None
    approved = {key}
    def open_checked(name):
        matches = [p for p in enumerate_ports() if p.device == name and (p.vid,p.pid) == key and fingerprint(p) == expected]
        if len(matches) != 1:
            raise OSError('USB changed during qualification')
        return serial_open(name)
    state, hw, _ = discover(list(enumerate_ports()), approved, open_checked, expected)
    if state != 'ready_for_test' or hw != expected:
        show('Modem não qualificado: verifique o SIM, a rede e a porta AT. Nenhum SMS enviado.')
        return None
    show('2/3 — Diagnóstico de rede (somente leitura).')
    show(route_check(approved).message())
    # Existing cloud contract still requires the administrator to bind this fingerprint.
    show('3/3 — Na Central de SMS, associe este modem à escola e gere o código temporário do computador.')
    show(f'Fingerprint: {hw}')
    return SelectedModem(hw, (f'{key[0]:04x}:{key[1]:04x}',))


def select_modem(*, enumerate_ports=None, serial_open=None, read=input, show=print, route_check=check_network_route):
    try:
        if enumerate_ports is None or serial_open is None:
            import os
            import serial
            from serial.tools import list_ports
            enumerate_ports = list_ports.comports
            serial_open = lambda name: serial.Serial(name, baudrate=115200, timeout=0.1,
                write_timeout=1, exclusive=True if os.name == 'posix' else None)
        return _select(enumerate_ports, serial_open, read, show, route_check)
    except (EOFError, KeyboardInterrupt, OSError, ImportError, ValueError):
        show('Configuração interrompida. Verifique o equipamento e tente novamente.')
        return None
