import unittest
import check_capacity_envelope as capacity

class CapacityTests(unittest.TestCase):
    def test_target_month(self):
        self.assertEqual(capacity.estimate(), {"requests": 1860000, "cpu_ms": 18600000})
        self.assertEqual(capacity.check()["scheduled_invocations"], 14880)
        self.assertEqual(capacity.check()["recovery_planning_units"], 29760)
    def test_heavier_workload_is_not_assumed_free(self):
        self.assertGreater(capacity.estimate(requests_per_day=100,cpu_ms=13)["cpu_ms"], capacity.CPU_ALLOWANCE)
    def test_invalid_input(self):
        for kwargs in [{"users":5001},{"active_ratio":1.1},{"cpu_ms":-1}]:
            with self.assertRaises(ValueError):
                capacity.estimate(**kwargs)
