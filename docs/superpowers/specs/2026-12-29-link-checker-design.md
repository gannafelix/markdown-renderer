# Link Checker: Design

**Date:** 2026-12-29
**Status:** Built, not released.
**Target:** 1.5.0

The sidebar's Links tab first lists the open document's broken links, then the
files that link to it.

## What is checked

- Links and pictures: whether the file is there.
- Links to a heading, in this document or in another Markdown file: whether it has
  that heading.
- Note links: whether a file has that name, and the heading.
- The text as it is now, unsaved edits included. Checked when the tab opens and by
  its refresh button.

Not checked: websites and other computers, since asking them would tell them who is
asking; links inside diagrams; headings in files outside the Files tab's starting
folder. A file that takes over 2 seconds to answer is counted as "couldn't be
checked", not as broken.

Clicking a result shows the link in the page, or selects it in the editor.

## Fixed along the way

- **Heading addresses** kept only English letters: "Phần hai" became `phn-hai`, and
  Chinese or Russian headings had none, so links that work on GitHub failed here.
  They are now made as on GitHub. Links with the old addresses still work.
- **Find in the editor** and Search in files selected a match without scrolling to
  it when the editor was already in use.

## Store text to change for 1.5.0

- *Listing:* mention broken links.
- *Privacy, host permission:* while the Links tab is showing, the extension looks
  whether the files the document links to exist, and reads linked Markdown files in
  the folder to look for headings.
