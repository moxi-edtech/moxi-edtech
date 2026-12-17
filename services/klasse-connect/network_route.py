"""Read-only Windows IPv4 route diagnostic; never changes networking or SMS eligibility."""
from dataclasses import asdict, dataclass
from typing import Literal
import base64
import json
import logging
import os
import re
import subprocess
import time

RouteState = Literal['route_ok', 'modem_default_route', 'modem_metric_lower', 'route_unknown']

# Fixed, locale-independent Windows CIM/NetTCPIP queries. DNS addresses and
# PnP serials never leave PowerShell; only a DNS-present bit and VID/PID do.
POWERSHELL = r'''
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$adapters = @(Get-NetAdapter -IncludeHidden)
$interfaces = @(Get-NetIPInterface -AddressFamily IPv4 -PolicyStore ActiveStore)
$routes = @(Get-NetRoute -AddressFamily IPv4 -PolicyStore ActiveStore | Where-Object DestinationPrefix -eq '0.0.0.0/0')
$dns = @(Get-DnsClientServerAddress)
$result = @{
  adapters = @($adapters | ForEach-Object {
    $vid = $null; $pid = $null
    if ([string]$_.PnPDeviceID -match '(?i)VID_([0-9a-f]{4})&PID_([0-9a-f]{4})') {
      $vid = $Matches[1]; $pid = $Matches[2]
    }
    @{ index = [int]$_.InterfaceIndex; description = [string]$_.InterfaceDescription;
       type = [int]$_.InterfaceType; medium = [int]$_.NdisPhysicalMedium;
       vid = $vid; pid = $pid; physical = [bool]$_.HardwareInterface }
  })
  interfaces = @($interfaces | ForEach-Object {
    @{ index = [int]$_.InterfaceIndex; metric = [int]$_.InterfaceMetric;
       connected = ([int]$_.ConnectionState -eq 1) }
  })
  routes = @($routes | ForEach-Object {
    @{ index = [int]$_.InterfaceIndex; metric = [int]$_.RouteMetric }
  })
  dns = @($dns | ForEach-Object {
    @{ index = [int]$_.InterfaceIndex;
       configured = [bool](@($_.ServerAddresses | Where-Object { $_ }).Count -gt 0) }
  })
}
$result | ConvertTo-Json -Depth 5 -Compress
'''

MODEM = re.compile(r'\b(huawei|zte|quectel|sierra wireless|fibocom|simcom|mobile broadband|wwan|banda larga m[oó]vel|modem celular|cellular)\b', re.I)
AMBIGUOUS_USB = re.compile(r'\b(rndis|remote ndis|usb tether|usb ethernet|usb network|rede usb)\b', re.I)


@dataclass(frozen=True)
class InterfaceDiagnostic:
    name: str  # Generated type + ifIndex; no custom alias, IP, MAC or USB serial.
    interface_metric: int | None
    default_route_metric: int | None  # Effective cost: interface + route.
    dns_configured: bool | None
    connected: bool


@dataclass(frozen=True)
class RouteDiagnostic:
    status: RouteState
    interfaces: tuple[InterfaceDiagnostic, ...] = ()

    def as_dict(self):
        return {'status': self.status, 'interfaces': [asdict(i) for i in self.interfaces]}

    def message(self):
        dns_warning = (' Atenção: DNS configurado no adaptador móvel; verificar manualmente.'
                       if any(i.name.startswith(('Modem ', 'Possível modem ')) and i.dns_configured
                              for i in self.interfaces) else '')
        if self.status == 'route_ok':
            selected = [i for i in self.interfaces if i.default_route_metric is not None]
            best = min(i.default_route_metric for i in selected) if selected else None
            labels = ', '.join(i.name for i in selected if i.default_route_metric == best)
            return f'Rota padrão IPv4 pelo Wi-Fi/cabo: OK ({labels})' + dns_warning
        return {
            'modem_default_route': 'Atenção: o modem tem uma rota padrão IPv4 activa (preferencial, empatada ou de recurso).',
            'modem_metric_lower': 'Atenção: o modem tem métrica inferior à do Wi-Fi/cabo.',
            'route_unknown': 'Rota IPv4 desconhecida: verificar manualmente.',
        }[self.status] + dns_warning


def _integer(value, *, minimum=0):
    if type(value) is not int or not minimum <= value <= 2**32-1:
        raise ValueError('invalid Windows metric/index')
    return value


def _kind(adapter, approved):
    desc = adapter['description']
    if not isinstance(desc, str):
        raise ValueError('invalid adapter description')
    if type(adapter['physical']) is not bool:
        raise ValueError('invalid hardware indicator')
    vid, pid = adapter.get('vid'), adapter.get('pid')
    usb = None
    if vid is not None and pid is not None:
        if not all(isinstance(x, str) and re.fullmatch(r'[0-9a-fA-F]{4}', x) for x in (vid, pid)):
            raise ValueError('invalid USB identity')
        usb = (int(vid, 16), int(pid, 16))
    typ, medium = _integer(adapter['type']), _integer(adapter['medium'])
    if usb in approved or MODEM.search(desc) or typ in (243, 244) or medium == 8:
        return 'Modem'
    # Unknown RNDIS/USB networking might be an unrecognised modem or tether.
    # Never assert a safe route through one just because it reports Ethernet.
    if AMBIGUOUS_USB.search(desc):
        return 'Possível modem'
    if adapter['physical'] and (typ == 71 or medium in (1, 9)):
        return 'Wi-Fi'
    if adapter['physical'] and typ == 6:
        return 'Ethernet'
    return 'Interface não identificada'


def parse_network_snapshot(raw, approved=()) -> RouteDiagnostic:
    """Parse fixed-schema JSON text from the Windows commands; no network I/O."""
    try:
        if not isinstance(raw, str) or len(raw) > 512 * 1024:
            raise ValueError('invalid snapshot size')
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise ValueError('invalid snapshot')
        for key in ('adapters', 'interfaces', 'routes', 'dns'):
            if not isinstance(data[key], list) or len(data[key]) > 512:
                raise ValueError('invalid snapshot collection')
        approved = set(approved)
        kinds = {}
        for adapter in data['adapters']:
            index = _integer(adapter['index'], minimum=1)
            if index in kinds:
                raise ValueError('ambiguous adapter index')
            kinds[index] = _kind(adapter, approved)
        interfaces = {}
        for item in data['interfaces']:
            index = _integer(item['index'], minimum=1)
            if index in interfaces or type(item['connected']) is not bool:
                raise ValueError('ambiguous IP interface')
            interfaces[index] = (_integer(item['metric']), item['connected'])
        defaults = {}
        for item in data['routes']:
            index = _integer(item['index'], minimum=1)
            metric = _integer(item['metric'])
            if index not in interfaces or not interfaces[index][1]:
                # Snapshot raced with a network change; do not claim OK.
                return RouteDiagnostic('route_unknown')
            effective = metric + interfaces[index][0]
            defaults[index] = min(defaults.get(index, effective), effective)
        dns = {}
        for item in data['dns']:
            index = _integer(item['index'], minimum=1)
            if type(item['configured']) is not bool:
                raise ValueError('invalid DNS status')
            dns[index] = dns.get(index, False) or item['configured']
        involved = {i for i in kinds if kinds[i] in ('Modem', 'Possível modem')} | set(defaults)
        involved |= {i for i, (metric, connected) in interfaces.items()
                     if connected and kinds.get(i) in ('Wi-Fi', 'Ethernet')}
        diagnostics = tuple(InterfaceDiagnostic(
            f'{kinds.get(i, "Interface não identificada")} (ifIndex {i})',
            interfaces[i][0] if i in interfaces else None, defaults.get(i), dns.get(i),
            interfaces[i][1] if i in interfaces else False,
        ) for i in sorted(involved))
        if not defaults:
            return RouteDiagnostic('route_unknown', diagnostics)
        best = min(defaults.values())
        winners = {kinds.get(i, 'Interface não identificada') for i, cost in defaults.items() if cost == best}
        if any(kinds.get(i) == 'Modem' for i in defaults):
            return RouteDiagnostic('modem_default_route', diagnostics)
        if not winners <= {'Wi-Fi', 'Ethernet'}:
            return RouteDiagnostic('route_unknown', diagnostics)
        if any(kinds.get(i) == 'Possível modem' and connected for i, (_, connected) in interfaces.items()):
            return RouteDiagnostic('route_unknown', diagnostics)
        normal_metrics = [m for i, (m, connected) in interfaces.items()
                          if connected and kinds.get(i) in ('Wi-Fi', 'Ethernet')]
        modem_metrics = [m for i, (m, connected) in interfaces.items()
                         if connected and kinds.get(i) == 'Modem']
        if normal_metrics and modem_metrics and min(modem_metrics) < min(normal_metrics):
            return RouteDiagnostic('modem_metric_lower', diagnostics)
        # A modem with a DNS query missing is not a verified safe configuration.
        if any(kinds.get(i) == 'Modem' and i not in dns for i in involved if interfaces.get(i, (0, False))[1]):
            return RouteDiagnostic('route_unknown', diagnostics)
        return RouteDiagnostic('route_ok', diagnostics)
    except (ValueError, TypeError, KeyError, OverflowError, RecursionError):
        return RouteDiagnostic('route_unknown')


def check_network_route(approved=()) -> RouteDiagnostic:
    if os.name != 'nt':
        return RouteDiagnostic('route_unknown')
    try:
        root = os.environ.get('SystemRoot', r'C:\Windows')
        executable = os.path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
        encoded = base64.b64encode(POWERSHELL.encode('utf-16-le')).decode('ascii')
        result = subprocess.run([executable, '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
                                shell=False, capture_output=True, timeout=8, check=True,
                                creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        return parse_network_snapshot(result.stdout.decode('utf-8-sig'), approved)
    except (OSError, subprocess.SubprocessError, UnicodeError, ValueError):
        # Never expose stdout/stderr/exception messages or make diagnostics a send gate.
        return RouteDiagnostic('route_unknown')


class RouteMonitor:
    """Initial check, then cached refresh outside claim/START/ACK (no extra HTTP)."""
    def __init__(self, approved, *, interval=120):
        self.approved = frozenset(approved)
        self.interval = interval
        self.next_check = 0.0
        self.result = None
        self.status()

    def status(self) -> RouteState:
        if self.result is None or time.monotonic() >= self.next_check:
            result = check_network_route(self.approved)
            self.next_check = time.monotonic() + self.interval
            if result != self.result:
                logger = logging.getLogger('klasse-connect')
                log = logger.info if result.status == 'route_ok' else logger.warning
                log('Network route: %s %s', result.status, result.message())
                # DNS presence only, never resolver addresses.
                log('Network interfaces: %s', json.dumps(result.as_dict()['interfaces'], ensure_ascii=False))
            self.result = result
        return self.result.status
