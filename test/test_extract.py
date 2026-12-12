"""Tests for pipeline/extract.py helpers that must match the browser exactly.
Run: python -m unittest discover -s test -p "test_*.py"   (MediaPipe is not needed for these)
"""
import json
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))
import extract  # noqa: E402


class P:  # stand-in for a MediaPipe landmark
    def __init__(self, x, y, v):
        self.x, self.y, self.visibility = x, y, v


class TestExtractHelpers(unittest.TestCase):
    def test_sample_times_match_javascript_loop_exactly(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node not installed")
        for dur in (2.0, 3.37, 5.0, 12.0, 20.0):
            js = subprocess.run([node, "-e",
                                 f"const o=[];for(let t=0;t<Math.min({dur},12);t+=1/30)o.push(t);"
                                 f"console.log(JSON.stringify(o.map(t=>[t,Math.round(t*1000)+1])))"],
                                capture_output=True, text=True, check=True).stdout
            expected = json.loads(js)
            got = [[t, extract.timestamp_ms(t)] for t in extract.sample_times(dur)]
            self.assertEqual(len(got), len(expected), f"dur={dur}")
            for (gt, gms), (et, ems) in zip(got, expected):
                self.assertEqual(gt, et)      # identical floats, not just close
                self.assertEqual(gms, ems)

    def test_twelve_second_cap(self):
        # 361, not 360: adding 1/30 over and over lands on 11.99999... instead of 12.0,
        # so the loop takes one more sample. The browser does exactly the same.
        self.assertEqual(len(extract.sample_times(60)), 361)

    def test_timestamp_rounds_half_up_like_js(self):
        self.assertEqual(extract.timestamp_ms(0.0025), 4)   # Math.round(2.5) = 3, +1
        self.assertEqual(extract.timestamp_ms(0.0), 1)

    def test_to_frame_scales_x_by_aspect(self):
        f = extract.to_frame(0.5, [P(0.5, 0.25, 0.9)] * 33, aspect=16 / 9)
        self.assertEqual(len(f["lm"]), 33)
        self.assertAlmostEqual(f["lm"][0]["x"], 0.5 * 16 / 9, places=4)
        self.assertEqual(f["lm"][0]["y"], 0.25)
        self.assertEqual(f["lm"][0]["v"], 0.9)
        self.assertIsNone(extract.to_frame(0.5, None, 1.0)["lm"])

    def test_constants_match_pose_js(self):
        src = (ROOT / "src" / "pose.js").read_text(encoding="utf-8")
        # The browser loads the model from its own site; tools/site.js only publishes the file
        # with this exact hash, so both sides run the same model.
        site = (ROOT / "tools" / "site.js").read_text(encoding="utf-8")
        self.assertIn(extract.MODEL_SHA256, site)
        self.assertIn(f"VERSION = '{extract.MEDIAPIPE_VERSION}'", src)
        pkg = (ROOT / "package.json").read_text(encoding="utf-8")
        self.assertIn(f'"@mediapipe/tasks-vision": "{extract.MEDIAPIPE_VERSION}"', pkg)
        self.assertIn(f"SAMPLE_FPS = {extract.SAMPLE_FPS}", src)
        self.assertIn(f"MAX_SECONDS = {int(extract.MAX_SECONDS)}", src)
        self.assertIn(f"MIN_CONFIDENCE = {extract.MIN_CONFIDENCE}", src)


if __name__ == "__main__":
    unittest.main()
