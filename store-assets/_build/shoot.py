# -*- coding: utf-8 -*-
"""Headless-Chrome screenshots of the composed pages. Exact pixel sizes, DPR 1, no alpha."""
import subprocess, sys, pathlib

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
BASE = pathlib.Path(__file__).resolve().parent
RAW = BASE / "raw"
OUT = BASE.parent          # finished assets land in store-assets/
RAW.mkdir(exist_ok=True)
OUT.mkdir(exist_ok=True)


def shoot(page: pathlib.Path, dest: pathlib.Path, w: int, h: int, budget: int = 12000):
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists():
        dest.unlink()
    cmd = [
        CHROME,
        "--headless",
        "--disable-gpu",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        "--disable-lcd-text",
        f"--window-size={w},{h}",
        f"--virtual-time-budget={budget}",
        "--run-all-compositor-stages-before-draw",
        "--user-data-dir=" + str(BASE / "cdp"),
        "--screenshot=" + str(dest),
        page.as_uri(),
    ]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if not dest.exists():
        print("FAILED", page.name, r.stdout[-800:], r.stderr[-800:])
        sys.exit(1)
    print(f"  {dest.name}  {w}x{h}")

