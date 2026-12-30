# Chrome Web Store listing assets

All files are **24-bit PNG, colour-type 2 (no alpha channel)** at the exact
dimensions the store form requires.

| File | Size | Store field |
| :--- | :--- | :--- |
| `screenshot-1-render.png` | 1280×800 | Screenshots (min 1, max 5) |
| `screenshot-2-editor.png` | 1280×800 | " |
| `screenshot-3-diagrams.png` | 1280×800 | " |
| `screenshot-4-files.png` | 1280×800 | " |
| `screenshot-5-present.png` | 1280×800 | " |
| `promo-small-440x280.png` | 440×280 | Small promo tile |
| `promo-marquee-1400x560.png` | 1400×560 | Marquee promo tile |

The screenshots are not mockups — each one is the real extension, loaded into
headless Chrome and captured on a local file, then composed onto a branded
backdrop.

## Regenerating

```bash
pip install pillow
python store-assets/_build/regenerate.py
```

Needs Node 22+ and Google Chrome as well. The script loads the extension from
this repository into a throwaway Chrome profile, screenshots it, and rebuilds
every asset in place.

- Demo documents are in `_build/docs/`. What each screenshot shows is set in
  `_build/capture.mjs`, and the headlines in `_build/comp.py`.

`_build/raw/` holds intermediates and can be deleted at any time.
