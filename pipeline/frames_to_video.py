#!/usr/bin/env python
"""Turn a folder of PNG frames (from tools/render-sample.html) into an H.264 .mp4.

    python pipeline/frames_to_video.py data/tmp/synthetic/intermediate_30fps --fps 30

Writes data/tmp/synthetic/intermediate_30fps.mp4 next to the folder. Uses the ffmpeg
binary bundled with the imageio-ffmpeg package (pip install imageio-ffmpeg).
H.264 + yuv420p plays in every browser, unlike OpenCV's default mp4v codec.
"""
import argparse
import subprocess
import sys
from pathlib import Path


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="PNG frames -> H.264 mp4")
    ap.add_argument("folder")
    ap.add_argument("--fps", type=float, required=True)
    ap.add_argument("-o", "--out")
    a = ap.parse_args(argv)
    import imageio_ffmpeg
    folder = Path(a.folder)
    if not any(folder.glob("frame_*.png")):
        print(f"No frame_*.png files in {folder}", file=sys.stderr)
        return 1
    out = Path(a.out) if a.out else folder.with_suffix(".mp4")
    cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error",
           "-framerate", str(a.fps), "-i", str(folder / "frame_%05d.png"),
           "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", "-r", str(a.fps),
           "-movflags", "+faststart", str(out)]
    subprocess.run(cmd, check=True)
    print(out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
