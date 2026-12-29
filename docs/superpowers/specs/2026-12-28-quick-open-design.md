# Quick Open: Design

**Date:** 2026-12-28
**Status:** Built, not released.
**Target:** 1.3.0

Ctrl+Shift+O, or the search button in the Files tab, opens a "Go to file"
dialog. It works in every mode.

## Behaviour

- Searches every Markdown file under the Files tab's starting folder, with the
  same names hidden. Quick open remembers that folder too, so moving into a
  subfolder does not narrow the next search.
- With nothing typed: recent files, then the rest, nearest folders first.
- Matching ignores case and accents. Every word must match the file name or its
  folder. Order: start of name, start of a word, inside the name, folder, then
  letters in order with gaps.
- Enter or click opens in the same tab, Ctrl+Enter or Ctrl+click in a new one.
- Ctrl+Shift+O is Chrome's bookmark manager; on Markdown pages it is ours.

## Limits

The starting folder can be a whole drive, so a search stops at 5,000 files,
3,000 folders or 6 seconds, and gives up on a single folder after 1.5 seconds.
The dialog says when folders were left out.

## Recent files

The last 20, in `chrome.storage.session`: in memory only, gone when the browser
closes. Files opened in incognito windows are not recorded.

## Store text to change at release

Left alone until then, because the 1.2.0 submission uses the current text.

- *Listing:* mention quick open; Files folders are no longer read only while that
  tab is used.
- *Privacy, storage:* recent files, held in memory only. "No browsing history is
  kept" needs to name this exception.
- *Privacy, host permission:* quick open reads the names in all subfolders of the
  starting folder, when the user opens it.
