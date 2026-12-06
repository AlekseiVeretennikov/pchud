import unittest

from backend.normalize import collect_cores
from backend.sources.hwinfo import Reading


def usage(label, value, original=""):
    return Reading("CPU", label, value, "%", "usage", original_label=original)


class CoreUsageTests(unittest.TestCase):
    def test_usage_wins_in_either_order_and_language(self):
        for used, utility in (("Использование", "Эффективность"), ("Usage", "Utility")):
            rows = [usage(f"Core 0 T0 {used}", 2.282), usage(f"Core 0 T1 {used}", 18.567),
                    usage(f"Core 0 T0 {utility}", 2.802), usage(f"Core 0 T1 {utility}", 24.965)]
            for ordered in (rows, rows[::-1]):
                self.assertEqual(collect_cores(ordered)[0]["load"], 10.4)

    def test_utility_alone_leaves_load_unknown(self):
        clock = Reading("CPU", "Core 0 Clock", 5450, "MHz", "clock")
        core, = collect_cores([clock, usage("Core 0 T0 Usage", 56, original="Core 0 T0 Utility")])
        self.assertIsNone(core["load"])
        self.assertEqual(core["clock"], 5450)

    def test_single_thread_zero_and_custom_labels(self):
        cores = collect_cores([usage("Переименован", 0, original="Core 0 T1 Usage"),
                               usage("CPU Core 1 Usage", 100)])
        self.assertEqual([c["load"] for c in cores], [0, 100])

    def test_librehardwaremonitor(self):
        cores = collect_cores([usage("CPU Core #1", 100), usage("CPU Core #17", 0)])
        self.assertEqual(cores[0]["load"], 50)
