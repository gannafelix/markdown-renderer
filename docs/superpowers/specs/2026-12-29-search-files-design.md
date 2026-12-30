# Search in Files: Design

**Date:** 2026-12-29
**Status:** Built, not released.
**Target:** 1.4.0

Ctrl+Shift+F, or the search button in the Files tab, opens a "Search in files"
dialog. It works in every mode.

## Behaviour

- Searches the same files as quick open: every Markdown file under the Files
  tab's starting folder.
- Finds the typed text as one phrase, ignoring case and accents. Emphasis marks
  are ignored too, and a phrase can run over a single line break, so text is
  found the way it reads on the page. Link addresses, front matter and diagram
  sources are searched as well.
- Results are grouped by file, nearest folders first, and appear as they are
  found. Each file shows its first five matching lines.
- Enter or click goes to the match: highlighted in the rendered document, or
  selected in the editor when the open document is being edited. The in-page
  search bar opens with the same text, so Enter goes on to the next match. A match
  that is only in the source goes to its section, with a message.
- The dialog starts with the selected text, else with the last search.
- Ctrl+F now uses the same matching, and also looks inside code blocks.

## How a result finds its place

The link carries only the line (`#mv-line=12`), because Chrome keeps addresses in
its history. The page that opens asks the worker for the searched text, then
picks the match whose surrounding text is most like that line's.

## Limits

100 files with matches, 20 seconds for a search, 1.5 seconds and 5 MB for a file,
and quick open's limits for finding files. The dialog says when something was
left out. Unsaved edits are not searched. Online-only files in a cloud folder may
be downloaded by their sync program when they are read.

## Privacy

Files are read only when the user types in the dialog. Their text stays in the
worker's memory while the dialog is open, up to 10 million characters. The last
search text is kept in `chrome.storage.session` (memory only, gone when the
browser closes), except in incognito windows.

## Store text to change for 1.4.0

- *Listing:* mention the search; the Files permission paragraph says only names
  are shown.
- *Privacy, storage:* the last search text, in memory only.
- *Privacy, host permission:* "never reads the contents of a file the user has
  not opened" is no longer true; describe the search.
