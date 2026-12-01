import unittest
from unittest.mock import patch

from modem import command, probe, text_mode, ATError, ATTimeout


class FakePort:
    def __init__(self, responses):
        self.responses = responses
        self.buffer = bytearray()
        self.commands = []
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass
    def reset_input_buffer(self):
        self.buffer.clear()
    def write(self, data):
        key = data.decode().strip()
        self.commands.append(key)
        self.buffer.extend(self.responses.get(key, b"ERROR\r\n"))
        return len(data)
    def read(self, n):
        data = bytes(self.buffer[:n])
        del self.buffer[:n]
        return data


def response(value):
    return (value + "\r\nOK\r\n").encode()


def good():
    return {"AT": response("AT"), "AT+CPIN?": response("+CPIN: READY"),
            "AT+CSQ": response("+CSQ: 22,99"), "AT+CREG?": response("+CREG: 0,1"),
            "AT+CEREG?": response("+CEREG: 0,0"), "AT+CMGF=?": response("+CMGF: (0,1)")}


class ProbeTests(unittest.TestCase):
    def run_probe(self, replies):
        port = FakePort(replies)
        return probe("COM5", lambda _: port), port

    def test_ready(self):
        status, port = self.run_probe(good())
        self.assertEqual(status.state, "ready_for_test")
        self.assertEqual(status.signal_rssi, 22)
        self.assertEqual(len(port.commands), 6)

    def test_locked_sim(self):
        replies = good()
        replies["AT+CPIN?"] = response("+CPIN: SIM PIN")
        self.assertEqual(self.run_probe(replies)[0].state, "not_ready")

    def test_no_network(self):
        replies = good()
        replies["AT+CREG?"] = response("+CREG: 0,2")
        self.assertEqual(self.run_probe(replies)[0].state, "not_ready")

    def test_lte_candidate(self):
        replies = good()
        replies["AT+CREG?"] = b"ERROR\r\n"
        replies["AT+CEREG?"] = response("+CEREG: 0,5")
        self.assertEqual(self.run_probe(replies)[0].state, "ready_for_test")

    def test_signal_unknown(self):
        replies = good()
        replies["AT+CSQ"] = response("+CSQ: 99,99")
        self.assertIsNone(self.run_probe(replies)[0].signal_rssi)

    def test_non_sms_device(self):
        replies = good()
        replies["AT+CMGF=?"] = response("+CMGF: (0)")
        self.assertEqual(self.run_probe(replies)[0].state, "not_ready")

    def test_busy_port(self):
        def busy(_):
            raise OSError()
        self.assertEqual(probe("COM5", busy).state, "unverified")

    def test_timeout_aborts(self):
        replies = good()
        replies["AT+CPIN?"] = b""
        with patch("modem.time.monotonic", side_effect=(i / 100 for i in range(10000))):
            status, port = self.run_probe(replies)
        self.assertEqual(status.state, "unverified")
        self.assertEqual(port.commands, ["AT", "AT+CPIN?"])

    def test_bounded_response(self):
        port = FakePort({"AT": b"x" * 5000})
        with self.assertRaises(ATError):
            command(port, "AT")

    def test_mutation_forbidden(self):
        port = FakePort({})
        with self.assertRaises(ValueError):
            command(port, "AT+CMGS=123")
        self.assertEqual(port.commands, [])

    def test_text_mode_variants(self):
        for value in ("(0,1)", "(0-1)", "(1)"):
            self.assertTrue(text_mode(["+CMGF: " + value]))
        for value in ("(0)", "(10)", "(1-0)", "invalid"):
            self.assertFalse(text_mode(["+CMGF: " + value]))


if __name__ == "__main__":
    unittest.main()
