# Export Menu, HTML and Formatted Copy: Design

**Date:** 2026-12-28
**Status:** Done.
**Target:** 1.3.0

The DOCX button is now an Export menu: Word, web page (HTML), copy formatted
text, print or save as PDF. Ctrl+Shift+E still exports to Word directly.

## HTML file

- One file with images, diagrams and styles inside. Light theme, front matter
  left out as in print.
- Styles are the rules of `content.css` that match the document, picked at export
  time, so there is no second stylesheet to maintain.
- Formulas are MathML, which browsers show without KaTeX's fonts.
- A content security policy in the file blocks all scripts.
- Online images that can't be read keep their address. Links to other local files
  stay relative.

## Formatted copy

- Styles go on the elements, because mail and word processors drop stylesheets.
  Diagrams and formulas become pictures.
- Links into the document or to local files become plain text.
- The plain-text version of the copy is the Markdown source.

## Fixed along the way

- **Our styles were applied to every local HTML page**, which stopped those pages
  from scrolling. The manifest now adds `content.css` to Markdown names only.
- **Word exports left out local images**, because content scripts can't read
  `file://`. The worker reads them now (`mv-read-image`: image files only, asked
  by a Markdown page). Images outside the document's folder are listed and need
  the user's OK, since a document from someone else could point at any picture on
  the computer; images on other computers are never read. The image download button had the same problem.
- Exports from Edit mode measured a hidden preview. It is now laid out off screen
  while exporting.

## Store text changed for 1.3.0

- *Listing:* the new exports; Word is now "from the Export menu, or Ctrl+Shift+E"
  rather than one click.
- *Privacy, host permission:* when the user exports, copies or downloads, the
  images shown in the document are read from disk to be included.
