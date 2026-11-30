import unittest

from backend.normalize import normalize
from backend.sources.hwinfo import Reading


class RamSpeedTests(unittest.TestCase):
    def test_tester_clock_without_dimm_temperatures(self):
        rows = [
            Reading("dGPU: Radeon RX 6800", "Частота памяти ГП", 1982, "МГц", "clock"),
            Reading("ЦП: Ryzen 5 3600", "Частота контроллера памяти (UCLK)", 800, "МГц", "clock"),
            Reading("Тайминги памяти", "Множитель частоты памяти", 16, "x", "other"),
        ]
        self.assertNotIn("ram_speed", normalize(rows))
        clock = Reading("Тайминги памяти", "Частота памяти", 1600, "МГц", "clock")
        metrics = normalize(rows + [clock])
        self.assertEqual((metrics["ram_speed"].value, metrics["ram_speed"].unit), (3200, "МТ/с"))
        self.assertEqual(metrics["ram_speed"].raw_label, clock.label)
        self.assertEqual(metrics["vram_clock"].value, 1982)

    def test_direct_rate_and_missing_or_invalid_sensor(self):
        clock = Reading("Memory Timings", "Memory Clock", 2999.8, "MHz", "clock")
        rate = Reading("Memory Timings", "Memory Data Rate", 6000, "MT/s", "other")
        self.assertEqual(normalize([clock, rate])["ram_speed"].raw_label, rate.label)
        self.assertEqual(normalize([clock, rate])["ram_speed"].value, 6000)
        for value in [0, -1, float("nan"), float("inf")]:
            rate.value = value
            self.assertNotIn("ram_speed", normalize([rate]))
            self.assertEqual(normalize([clock, rate])["ram_speed"].value, 6000)

    def test_manual_clock_or_transfer_rate(self):
        for unit, raw, expected in [("МТ/с", 10600, 10600), ("MHz", 5300, 10600)]:
            row = Reading("Custom", "DRAM", raw, unit, "other", "1:10")
            self.assertEqual(normalize([row], {"ram_speed": {"key": row.key}})["ram_speed"].value, expected)
