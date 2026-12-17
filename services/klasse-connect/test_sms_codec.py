import unittest
from sms_codec import plan_sms


def unpack(data, septets):
    bits = int.from_bytes(data, 'little')
    return [(bits >> (7*i)) & 127 for i in range(septets)]


class CodecTests(unittest.TestCase):
    def test_known_hello_vector(self):
        s,=plan_sms('hello')
        self.assertEqual(s.user_data.hex(),'e8329bfd06')
        self.assertEqual((s.dcs,s.udl,s.udhi),(0,5,False))

    def test_extension_counts_as_two(self):
        s,=plan_sms('^€')
        self.assertEqual(s.udl,4)
        self.assertEqual(unpack(s.user_data,4),[27,20,27,101])

    def test_gsm_limits(self):
        s,=plan_sms('A'*160)
        self.assertEqual((s.udl,len(s.user_data)),(160,140))
        parts=plan_sms('A'*161,reference=0x1234)
        self.assertEqual([p.udl for p in parts],[160,17])
        self.assertEqual(parts[0].user_data[:7],bytes.fromhex('06080412340201'))
        self.assertEqual(parts[1].user_data[:7],bytes.fromhex('06080412340202'))
        self.assertEqual(unpack(parts[0].user_data[7:],152),[65]*152)
        self.assertEqual(unpack(parts[1].user_data[7:],9),[65]*9)

    def test_escape_never_split(self):
        parts=plan_sms('A'*151+'^'+'B'*9,reference=1)
        first=unpack(parts[0].user_data[7:],parts[0].udl-8)
        second=unpack(parts[1].user_data[7:],parts[1].udl-8)
        self.assertEqual(len(first),151)
        self.assertEqual(second[:2],[27,20])
        self.assertEqual(second[2:],[66]*9)

    def test_ucs2_preserves_portuguese(self):
        s,=plan_sms('Confirmação')
        self.assertEqual(s.dcs,8)
        self.assertEqual(s.user_data.decode('utf-16-be'),'Confirmação')
        s,=plan_sms('á'*70)
        self.assertEqual(s.udl,140)
        parts=plan_sms('á'*71,reference=255)
        self.assertEqual([p.udl for p in parts],[139,17])
        self.assertEqual(''.join(p.user_data[7:].decode('utf-16-be') for p in parts),'á'*71)

    def test_no_multipart_without_reference(self):
        for reference in (None,-1,65536,True):
            with self.assertRaises(ValueError):
                plan_sms('A'*161,reference=reference)

    def test_invalid_and_limit(self):
        for text in ('',' ','😀','\ud800','\x1b','\x7f'):
            with self.subTest(text=repr(text)),self.assertRaises(ValueError):
                plan_sms(text)
        with self.assertRaises(ValueError):
            plan_sms('A'*305,reference=1,max_segments=2)
        for limit in (0,256,True):
            with self.assertRaises(ValueError):
                plan_sms('A',max_segments=limit)

    def test_exact_maximum_planned_size(self):
        parts=plan_sms('A'*912,reference=65535)
        self.assertEqual(len(parts),6)
        self.assertEqual([p.sequence for p in parts],list(range(1,7)))
        self.assertTrue(all(p.total==6 and len(p.user_data)==140 for p in parts))
        with self.assertRaises(ValueError):
            plan_sms('A'*913,reference=65535)
