import unittest

from backend.normalize import normalize
from backend.sources.hwinfo import Reading


class GpuSelectionTests(unittest.TestCase):
    def setUp(self):
        gpu = "dGPU [#0]: AMD Radeon RX 6800"
        self.rail = Reading(gpu, "GPU Потребляемая мощность ядра (VDDCR_GFX)", 5.51, "W", "power")
        self.tgp = Reading(gpu, "Общая мощность графики (TGP)", 40.88, "W", "power")
        self.rows = [
            self.rail, self.tgp,
            Reading(gpu, "Использование D3D ГП", 5.4, "%", "usage"),
            Reading(gpu, "Использование ГП", 4, "%", "usage"),
            Reading(gpu, "Температура соединений в ГП", 54, "°C", "temp"),
            Reading(gpu, "Температура горячей точки ГП", 55, "°C", "temp"),
            Reading(gpu, "Выделенная память D3D ГП", 611, "МБ", "other"),
            Reading(gpu, "Использование памяти ГП", 8, "%", "usage"),
            Reading(gpu, "Использование памяти ГП", 684, "МБ", "other"),
        ]

    def test_prefers_totals_and_distinguishes_percent_from_bytes(self):
        for rows in [self.rows, self.rows[::-1]]:
            metrics = normalize(rows)
            for key, value in [("gpu_power", 40.88), ("gpu_load", 4), ("gpu_hotspot", 55),
                               ("vram_load", 8), ("vram_used", 0.7)]:
                self.assertEqual(metrics[key].value, value, key)
            self.assertEqual(metrics["vram_used"].unit, "GB")

    def test_explicit_choice_wins(self):
        result = normalize(self.rows, {"gpu_power": {"label": self.rail.label}})
        self.assertEqual(result["gpu_power"].raw_label, self.rail.label)

    def test_discrete_card_with_only_fallback(self):
        integrated = Reading("iGPU", self.tgp.label, 2, "W", "power")
        result = normalize([integrated, self.rail])
        self.assertEqual(result["gpu_power"].raw_sensor, self.rail.sensor)

    def test_limits_and_memory_junction_are_separate_sensors(self):
        result = normalize([Reading("GPU", "GPU Power Limit", 300, "W", "power"),
                            Reading("GPU", "GPU Memory Junction Temperature", 75, "°C", "temp")])
        self.assertNotIn("gpu_power", result)
        self.assertNotIn("gpu_hotspot", result)
