#!/usr/bin/env python
"""Run MediaPipe Pose on serve videos and write landmark JSON for score.js.

    python pipeline/extract.py clip.mp4                 -> data/landmarks/clip.json
    python pipeline/extract.py videos/ -o out/ -j 4     -> one JSON per video, same folder layout

The output uses the browser app's frame format:
    {"t": seconds, "lm": [{"x", "y", "v"} x 33] or null, "w": [{"x", "y", "z"} x 33]}
with x multiplied by width/height so angles are not stretched. "w" is MediaPipe's 3D estimate
in metres, centred between the hips; it is left out when there is no pose.

This copies what src/app.js does in the browser, so results match:
  * the same model file (pose_landmarker_full, float16 v1) and MediaPipe 0.10.32
  * VIDEO running mode, one pose, 0.5 detection/tracking confidence
  * frames sampled on a 30 fps grid (t = 0, 1/30, 2/30, ... added up the same way JS does)
  * at most the first 12 seconds
  * the frame shown at time t is the last decoded frame that starts at or before t
  * timestamps passed to MediaPipe are round(t*1000) + 1 milliseconds

Landmark JSON from real kids' clips is personal data. Keep it in data/ (gitignored).
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
import urllib.error
import hashlib
import urllib.request
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

# Keep these in sync with src/app.js.
MEDIAPIPE_VERSION = "0.10.32"
MODEL_URL = ("https://storage.googleapis.com/mediapipe-models/pose_landmarker/"
             "pose_landmarker_full/float16/1/pose_landmarker_full.task")
# Same file the website ships (tools/site.js checks this hash too), so results match.
MODEL_SHA256 = "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1"
SAMPLE_FPS = 30
MAX_SECONDS = 12.0
MIN_CONFIDENCE = 0.5
FORMAT = "first-serve-landmarks/1"

VIDEO_EXT = {".mp4", ".mov", ".m4v", ".avi", ".webm", ".mkv", ".3gp"}
ROOT = Path(__file__).resolve().parent.parent
DEFAULT_MODEL = ROOT / "models" / "pose_landmarker_full.task"
DEFAULT_OUT = ROOT / "data" / "landmarks"


# --------------------------------------------------------------- pure helpers (tested)
def sample_times(duration: float, fps: int = SAMPLE_FPS, max_seconds: float = MAX_SECONDS) -> list[float]:
    """Same loop as app.js: for (let t = 0; t < dur; t += 1 / fps)."""
    dur = min(duration, max_seconds)
    out, t, step = [], 0.0, 1 / fps
    while t < dur:
        out.append(t)
        t += step
    return out


def timestamp_ms(t: float) -> int:
    """app.js passes Math.round(t * 1000) + 1. JS rounds .5 up; Python's round() would not."""
    return math.floor(t * 1000 + 0.5) + 1


def to_frame(t: float, landmarks, aspect: float, ndigits: int = 5, world=None) -> dict:
    """One frame. `world` is MediaPipe's 3D guess (metres, origin between the hips, x right,
    y down, z away from the camera). The engine uses it to work out where the camera stood."""
    if not landmarks:
        return {"t": round(t, 6), "lm": None}
    lm = [{"x": round(p.x * aspect, ndigits), "y": round(p.y, ndigits),
           "v": round(p.visibility if p.visibility is not None else 1.0, 3)} for p in landmarks]
    out = {"t": round(t, 6), "lm": lm}
    if world:
        out["w"] = [{"x": round(p.x, 4), "y": round(p.y, 4), "z": round(p.z, 4)} for p in world]
    return out


# --------------------------------------------------------------- model + video
def ensure_model(path: Path) -> Path:
    if path.exists() and path.stat().st_size > 1_000_000:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    print(f"Downloading pose model to {path} ...", file=sys.stderr)
    tmp = path.with_suffix(".part")
    # Resume after dropped connections (common on slow or mobile networks) instead of restarting.
    total = None
    for attempt in range(1, 21):
        have = tmp.stat().st_size if tmp.exists() else 0
        if total is not None and have >= total:
            break
        req = urllib.request.Request(MODEL_URL, headers={"Range": f"bytes={have}-"} if have else {})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                if have and r.status != 206:  # server ignored the range; start over
                    have = 0
                    tmp.unlink(missing_ok=True)
                rng = r.headers.get("Content-Range")
                total = int(rng.rsplit("/", 1)[1]) if rng else int(r.headers.get("Content-Length") or 0) + have
                with open(tmp, "ab") as f:
                    while chunk := r.read(1 << 16):
                        f.write(chunk)
        except (OSError, urllib.error.URLError) as e:
            got = tmp.stat().st_size if tmp.exists() else 0
            print(f"  connection dropped at {got / 1e6:.1f} MB ({e}); retrying ({attempt}/20)", file=sys.stderr)
            time.sleep(min(2 * attempt, 10))
            continue
        if total and tmp.stat().st_size >= total:
            break
    if not tmp.exists() or (total and tmp.stat().st_size < total) or tmp.stat().st_size < 1_000_000:
        raise SystemExit(f"Could not download the model. Download it yourself from\n  {MODEL_URL}\nand save it as {path}")
    got = hashlib.sha256(tmp.read_bytes()).hexdigest()
    if got != MODEL_SHA256:
        tmp.unlink(missing_ok=True)
        raise SystemExit(f"The downloaded model has the wrong sha256 ({got}); expected {MODEL_SHA256}. Try again.")
    tmp.replace(path)
    return path


def check_mediapipe_version(strict: bool) -> str:
    import mediapipe as mp
    v = getattr(mp, "__version__", "unknown")
    if v != MEDIAPIPE_VERSION:
        msg = (f"mediapipe {v} is installed, but the browser uses {MEDIAPIPE_VERSION}. "
               f"Results may differ slightly. Install with: pip install mediapipe=={MEDIAPIPE_VERSION}")
        if strict:
            raise SystemExit(msg)
        print("Warning: " + msg, file=sys.stderr)
    return v


def make_landmarker(model_path: Path):
    import mediapipe as mp
    vision = mp.tasks.vision
    opts = vision.PoseLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(model_path)),
        running_mode=vision.RunningMode.VIDEO,
        num_poses=1,
        min_pose_detection_confidence=MIN_CONFIDENCE,
        min_tracking_confidence=MIN_CONFIDENCE,
    )
    return vision.PoseLandmarker.create_from_options(opts)


def iter_sampled_frames(path: Path, times: list[float]):
    """Yield (t, rgb_frame) for each sample time, decoding the video once from the start.

    The browser seeks to t and shows the frame on screen at that moment, which is the
    last frame whose start time is <= t. We decode in order and keep the latest such frame.
    """
    import cv2
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        raise RuntimeError("could not open video")
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    idx, current, nxt, nxt_t = 0, None, None, None
    eps = 1e-4

    def read():
        nonlocal idx
        ok, frame = cap.read()
        if not ok:
            return None, None
        # After read(), POS_MSEC is the start time of the frame just decoded. Some files
        # report 0 for every frame; fall back to frame number / fps for those.
        ms = cap.get(cv2.CAP_PROP_POS_MSEC)
        t = ms / 1000.0 if (ms > 0 or idx == 0) else idx / fps
        idx += 1
        return frame, t

    nxt, nxt_t = read()
    try:
        for t in times:
            while nxt is not None and nxt_t <= t + eps:
                current = nxt
                nxt, nxt_t = read()
            if current is None:
                break
            yield t, cv2.cvtColor(current, cv2.COLOR_BGR2RGB)
    finally:
        cap.release()


def probe(path: Path) -> dict:
    import cv2
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        raise RuntimeError("could not open video")
    fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
    n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    # Width/height come from a decoded frame so phone rotation metadata is already applied.
    ok, frame = cap.read()
    cap.release()
    if not ok:
        raise RuntimeError("video has no readable frames")
    h, w = frame.shape[:2]
    return {"width": w, "height": h, "fps": round(fps, 3), "frame_count": n,
            "duration": round(n / fps, 4) if fps else None}


# --------------------------------------------------------------- one video
def extract_one(video: Path, out: Path, model: Path, rel: str) -> dict:
    import mediapipe as mp
    t0 = time.time()
    info = probe(video)
    aspect = info["width"] / info["height"]
    times = sample_times(info["duration"] or MAX_SECONDS)
    frames, found = [], 0
    with make_landmarker(model) as lmk:
        for t, rgb in iter_sampled_frames(video, times):
            img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
            res = lmk.detect_for_video(img, timestamp_ms(t))
            pose = res.pose_landmarks[0] if res.pose_landmarks else None
            found += pose is not None
            world = res.pose_world_landmarks[0] if pose and res.pose_world_landmarks else None
            frames.append(to_frame(t, pose, aspect, world=world))
    doc = {
        "format": FORMAT,
        "source": rel,
        "video": info,
        "aspect": round(aspect, 6),
        "sample_fps": SAMPLE_FPS,
        "model": {"name": "pose_landmarker_full", "url": MODEL_URL, "mediapipe": mp.__version__},
        "frames": frames,
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(".json.part")
    tmp.write_text(json.dumps(doc, separators=(",", ":")), encoding="utf-8")
    tmp.replace(out)
    return {"source": rel, "frames": len(frames), "found": found, "seconds": round(time.time() - t0, 1)}


def _worker(args):
    video, out, model, rel = args
    try:
        return extract_one(Path(video), Path(out), Path(model), rel)
    except Exception as e:  # report and keep going through a big folder
        return {"source": rel, "error": f"{type(e).__name__}: {e}"}


# --------------------------------------------------------------- CLI
def find_videos(inputs: list[str]) -> list[tuple[Path, str]]:
    """Return (video path, path relative to its input root) pairs."""
    found = []
    for raw in inputs:
        p = Path(raw)
        if p.is_dir():
            for f in sorted(p.rglob("*")):
                if f.is_file() and f.suffix.lower() in VIDEO_EXT:
                    found.append((f, f.relative_to(p).as_posix()))
        elif p.is_file():
            found.append((p, p.name))
        else:
            print(f"Skipping {raw}: not found", file=sys.stderr)
    return found


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("inputs", nargs="+", help="video files or folders (searched recursively)")
    ap.add_argument("-o", "--out", default=str(DEFAULT_OUT), help="output folder (default data/landmarks)")
    ap.add_argument("-j", "--workers", type=int, default=1, help="videos to process in parallel")
    ap.add_argument("--model", default=str(DEFAULT_MODEL), help="path to pose_landmarker_full.task")
    ap.add_argument("--overwrite", action="store_true", help="redo videos that already have JSON")
    ap.add_argument("--strict-version", action="store_true", help=f"stop unless mediapipe=={MEDIAPIPE_VERSION}")
    a = ap.parse_args(argv)

    check_mediapipe_version(a.strict_version)
    model = ensure_model(Path(a.model))
    out_root = Path(a.out)
    jobs = []
    for video, rel in find_videos(a.inputs):
        out = out_root / Path(rel).with_suffix(".json")
        if out.exists() and not a.overwrite:
            continue
        jobs.append((str(video), str(out), str(model), rel))
    if not jobs:
        print("Nothing to do (no videos found, or all already extracted; use --overwrite).", file=sys.stderr)
        return 0

    print(f"Extracting {len(jobs)} video(s) with {a.workers} worker(s) -> {out_root}", file=sys.stderr)
    errors = 0
    if a.workers > 1:
        with ProcessPoolExecutor(max_workers=a.workers) as ex:
            results = (f.result() for f in as_completed([ex.submit(_worker, j) for j in jobs]))
            for k, r in enumerate(results, 1):
                errors += _report(k, len(jobs), r)
    else:
        for k, j in enumerate(jobs, 1):
            errors += _report(k, len(jobs), _worker(j))
    print(f"Done. {len(jobs) - errors} ok, {errors} failed.", file=sys.stderr)
    return 1 if errors else 0


def _report(k: int, n: int, r: dict) -> int:
    if "error" in r:
        print(f"[{k}/{n}] {r['source']}: FAILED {r['error']}", file=sys.stderr)
        return 1
    print(f"[{k}/{n}] {r['source']}: pose in {r['found']}/{r['frames']} frames ({r['seconds']} s)", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
