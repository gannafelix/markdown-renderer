# Note Links: Design

**Date:** 2026-12-29
**Status:** Done.
**Target:** 1.4.0

## Behaviour

- `[[Name]]` links to a Markdown file by name. `[[folder/Name]]`, `[[../Name]]`,
  `[[Name#Heading]]`, `[[#Heading]]` and `[[Name|text]]` also work. In a table the
  bar is written `\|`.
- Names ignore case and the extension, not accents. Files are looked for under the
  Files tab's starting folder. With several of the same name: the one in the
  document's own folder, then the nearest to the starting folder.
- A link without a file shows its brackets and says so when clicked.
- Left as they are: `[[ x ]]` with a space (shell code), `![[picture]]`, and
  anything in code.
- Typing `[[` in the editor suggests files. Arrows choose, Enter or Tab inserts,
  Escape closes. Files with the same name are inserted with their folder. Names
  containing `[`, `]` or `|` can't be written this way and are not suggested.
- The sidebar's Links tab lists the files that link to the open one, through note
  links, Markdown links or link definitions, with the lines. A line opens its file
  there.

## How it works

The parser can't know the files, so it points a link at the document's own folder.
Once the page is up, the worker lists the files (names only) and the links are
corrected. This happens only for documents that have note links. Exports leave
out what was found, since a document from someone else could use note links to
learn where files are; the links there are as the parser wrote them. Printing leaves out the address of
every link to a file on this computer, because a PDF would hold its full path.

The Links tab reads the files like Search in files does, with the same limits, and
only while that tab is showing. The chosen tab is remembered, so with Links chosen
every opened document is looked up.

## Store text to change for 1.4.0

- *Listing:* note links, suggestions, Links tab.
- *Privacy, host permission:* file names are also listed for documents with note
  links and while one is typed; the Links tab reads the files' contents.
