"""Pure GSM-7/UCS-2 segment planner. NOT connected to the sending state machine.

3GPP TS 23.038 default/extension alphabets and TS 23.040 16-bit concatenation
reference (IEI 08, seven total UDH octets). No serial I/O or automatic retries.
The caller must persist a unique reference and segment identities before sending.
"""
from dataclasses import dataclass

_BASIC = (
    '@£$¥èéùìòÇ\nØø\rÅå'
    'Δ_ΦΓΛΩΠΨΣΘΞ\x1bÆæßÉ'
    ' !"#¤%&\'()*+,-./'
    '0123456789:;<=>?'
    '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§'
    '¿abcdefghijklmnopqrstuvwxyzäöñüà'
)
assert len(_BASIC) == 128
_GSM = {c: i for i, c in enumerate(_BASIC) if i != 0x1b}
_EXT = {'^': 0x14, '{': 0x28, '}': 0x29, '\\': 0x2f,
        '[': 0x3c, '~': 0x3d, ']': 0x3e, '|': 0x40, '€': 0x65}


@dataclass(frozen=True)
class Segment:
    encoding: str
    dcs: int
    udhi: bool
    udl: int  # GSM-7: septets incl header; UCS-2: octets incl header.
    user_data: bytes
    sequence: int
    total: int


def _septets(ch):
    if ch in _GSM:
        return (_GSM[ch],)
    if ch in _EXT:
        return (0x1b, _EXT[ch])
    return None


def _pack(septets, header=b''):
    # Seven header octets align exactly to eight septets (no fill bits).
    if len(header) not in (0, 7):
        raise ValueError('unsupported header length')
    result = bytearray(header)
    accumulator = bits = 0
    for item in septets:
        accumulator |= item << bits
        bits += 7
        while bits >= 8:
            result.append(accumulator & 0xff)
            accumulator >>= 8
            bits -= 8
    if bits:
        result.append(accumulator & 0xff)
    return bytes(result)


def _split(units, capacity):
    chunks, current, size = [], [], 0
    for unit in units:
        if size + len(unit) > capacity:
            chunks.append(current)
            current, size = [], 0
        current.append(unit)
        size += len(unit)
    if current:
        chunks.append(current)
    return chunks


def plan_sms(text: str, *, reference: int | None = None, max_segments: int = 6) -> tuple[Segment, ...]:
    """Return immutable TP-UD segments; default pilot planning limit is six.

    The reference is a caller-assigned 16-bit value; mandatory for multipart.
    Do not treat a complete plan or a modem ACK as proof of message delivery.
    """
    if type(max_segments) is not int or not 1 <= max_segments <= 255:
        raise ValueError('invalid segment limit')
    if not isinstance(text, str) or not text.strip() or len(text) > 160 * max_segments:
        raise ValueError('empty or excessive SMS')
    if any(ord(ch) > 0xffff or 0xd800 <= ord(ch) <= 0xdfff
           or (ord(ch) < 32 and ch not in '\n\r') or 0x7f <= ord(ch) <= 0x9f for ch in text):
        raise ValueError('unsupported SMS content')
    encoded = [_septets(ch) for ch in text]
    gsm = all(unit is not None for unit in encoded)
    units = encoded if gsm else [ch.encode('utf-16-be') for ch in text]
    single_capacity, multi_capacity = (160, 152) if gsm else (140, 132)
    size = sum(len(unit) for unit in units)
    chunks = [units] if size <= single_capacity else _split(units, multi_capacity)
    total = len(chunks)
    if total > max_segments:
        raise ValueError('segment limit exceeded')
    if total > 1 and (type(reference) is not int or not 0 <= reference <= 65535):
        raise ValueError('multipart requires a persisted 16-bit reference')
    segments = []
    for sequence, chunk in enumerate(chunks, 1):
        header = bytes((6, 8, 4, reference >> 8, reference & 255, total, sequence)) if total > 1 else b''
        if gsm:
            payload = [septet for unit in chunk for septet in unit]
            user_data = _pack(payload, header)
            udl = len(payload) + (8 if header else 0)
        else:
            user_data = header + b''.join(chunk)
            udl = len(user_data)
        if len(user_data) > 140:
            raise AssertionError('TP-UD exceeds 140 octets')
        segments.append(Segment('GSM-7' if gsm else 'UCS-2', 0 if gsm else 8,
                                bool(header), udl, user_data, sequence, total))
    return tuple(segments)
