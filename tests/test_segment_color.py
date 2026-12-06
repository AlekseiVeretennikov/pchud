import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from backend import main


class SegmentColorTests(unittest.TestCase):
    def test_changing_digits_keeps_previous_color_after_restart(self):
        for stored, digits, expected in [
            ({}, "vfd", "amber"),
            ({"digits": "vfd"}, "drum", "turquoise"),
            ({"digits": "nixie", "segment_color": "white"}, "vfd", "white"),
        ]:
            with self.subTest(stored=stored), tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "config.json"
                with patch.object(main, "CONFIG_PATH", path):
                    path.write_text(json.dumps({"themes": {"soviet": stored}}), encoding="utf-8")
                    self.assertEqual(main.load_config()["themes"]["soviet"]["segment_color"], expected)
                    main.save_config_keys({"themes": {"soviet": {"digits": digits}}})
                    self.assertEqual(main.load_config()["themes"]["soviet"]["segment_color"], expected)
                    main.save_config_keys({"themes": {"soviet": {"digits": "light", "segment_color": "blue"}}})
                    self.assertEqual(main.load_config()["themes"]["soviet"]["segment_color"], "blue")
