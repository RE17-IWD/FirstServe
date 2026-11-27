#!/usr/bin/env python
"""Resumable downloader for flaky connections.

    python tools/fetch.py DEST_DIR URL [URL ...]
    python tools/fetch.py DEST_DIR --list urls.txt     (one URL per line, optional "  sha256" after it)

conda and pip restart a big download from zero when the connection drops, so on a
connection that drops every few MB they never finish. This keeps the partial file and
continues with an HTTP Range request. Files that are already complete are skipped.
"""
import hashlib
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path


def fetch(url: str, dest: Path, sha256: str | None = None, tries: int = 60) -> Path:
    out = dest / url.split("?")[0].rsplit("/", 1)[1]
    if out.exists() and (not sha256 or hashlib.sha256(out.read_bytes()).hexdigest() == sha256):
        print(f"have  {out.name}", flush=True)
        return out
    part = out.with_name(out.name + ".part")
    total = None
    for attempt in range(1, tries + 1):
        have = part.stat().st_size if part.exists() else 0
        if total is not None and have >= total:
            break
        req = urllib.request.Request(url, headers={"Range": f"bytes={have}-", "User-Agent": "fetch.py"} if have else {"User-Agent": "fetch.py"})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                if have and r.status != 206:
                    have = 0
                    part.unlink(missing_ok=True)
                rng = r.headers.get("Content-Range")
                total = int(rng.rsplit("/", 1)[1]) if rng else int(r.headers.get("Content-Length") or 0) + have
                with open(part, "ab") as f:
                    while chunk := r.read(1 << 16):
                        f.write(chunk)
        except urllib.error.HTTPError as e:
            if e.code == 416:  # range past the end: already complete
                break
            print(f"  {out.name}: HTTP {e.code}, retry {attempt}", flush=True)
            time.sleep(min(2 * attempt, 15))
            continue
        except (OSError, urllib.error.URLError) as e:
            got = part.stat().st_size if part.exists() else 0
            print(f"  {out.name}: dropped at {got / 1e6:.1f}/{(total or 0) / 1e6:.1f} MB, retry {attempt}", flush=True)
            time.sleep(min(2 * attempt, 15))
            continue
        if total and part.stat().st_size >= total:
            break
    if not part.exists() or (total and part.stat().st_size < total):
        raise SystemExit(f"FAILED {url}")
    if sha256 and hashlib.sha256(part.read_bytes()).hexdigest() != sha256:
        part.unlink()
        raise SystemExit(f"FAILED {url}: checksum mismatch")
    part.replace(out)
    print(f"done  {out.name} ({out.stat().st_size / 1e6:.1f} MB)", flush=True)
    return out


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    dest = Path(argv[0])
    dest.mkdir(parents=True, exist_ok=True)
    items = []
    if argv[1] == "--list":
        for line in Path(argv[2]).read_text().splitlines():
            if line.strip():
                parts = line.split()
                items.append((parts[0], parts[1] if len(parts) > 1 else None))
    else:
        items = [(u, None) for u in argv[1:]]
    for url, sha in items:
        fetch(url, dest, sha)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
