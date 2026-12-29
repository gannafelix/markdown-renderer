# -*- coding: utf-8 -*-
"""
Regenerate every Chrome Web Store listing image from the live extension source.

    python store-assets/_build/regenerate.py

Requires: Pillow (`pip install pillow`), Node 22+, and Google Chrome installed at
the usual Windows location (edit CHROME in shoot.py and capture.mjs otherwise).

Pipeline
  1. capture.mjs loads the extension into a throwaway Chrome profile, opens the
     demo documents in _build/docs/ and saves _build/raw/*.png
  2. comp.py puts a headline and browser frame around each capture
  3. build.py renders those to exact-size, alpha-free 24-bit PNGs in store-assets/
"""
import pathlib, subprocess, sys

BUILD = pathlib.Path(__file__).resolve().parent

for cmd in (["node", "capture.mjs"], [sys.executable, "comp.py"], [sys.executable, "build.py"]):
    print(f"\n--- {cmd[-1]} ---", flush=True)
    r = subprocess.run(cmd, cwd=BUILD)
    if r.returncode:
        sys.exit(r.returncode)
