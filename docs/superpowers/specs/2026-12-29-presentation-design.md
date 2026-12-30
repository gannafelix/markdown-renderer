# Presentation Mode: Design

**Date:** 2026-12-29
**Status:** Built, not released.
**Target:** 1.5.0

The toolbar's screen button, or Ctrl+Alt+P, shows the document as full-screen
slides. It works in every mode, with unsaved edits included.

## Slides

- A `---` line starts a new slide. A document without any starts one at each `#`
  and `##` heading, or at its highest level when it has only smaller ones.
- Front matter is left out. Footnotes come last.
- A heading alone, or with one or two lines, is shown as a centered title.
- Slides are laid out for 1280 × 720 and enlarged to fill the screen. A full slide
  gets smaller, down to half; one that is still too long scrolls.
- The theme is the page's.

## Moving

- Next: Right, Down, Page Down, Space, Enter. Previous: Left, Up, Page Up,
  Shift+Space, Backspace. First and last: Home, End. Presenter remotes send Page
  Up and Page Down. Down, Page Down and Space first scroll a slide that is too long.
- Links to a heading go to its slide; other links open in a new tab.
- Esc, or leaving full screen, ends it. It starts at the part being read or edited,
  and the page then shows where the slides ended.
- The buttons and the pointer disappear after 2.5 seconds without movement.

## How it works

Slides are copies of the rendered blocks. Diagrams and formulas that were not
drawn yet are drawn first. If full screen is refused, the slides fill the window.

## Limits

Changes to the file while presenting show the next time. No speaker notes.

## Store text to change for 1.5.0

*Listing:* mention presentation mode. No new permission or stored data.
