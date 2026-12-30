# Table Editing: Design

**Date:** 2026-12-29
**Status:** Built, not released.
**Target:** 1.4.0

Tools for tables in the editor (Edit and Split).

## Behaviour

- While the caret is in a table, a bar below the editor offers: add, move and
  delete a row or column, and align a column. It is at the bottom so the text
  does not move under the mouse when it appears.
- Tab and Shift+Tab go to the next and previous cell; Tab in the last cell adds a
  row. Outside tables they indent as before. Enter is unchanged.
- Every change lines the columns up. Cells are padded to at most 50 characters, so
  one long text does not widen its column.
- Each change is one Ctrl+Z step.
- The header row can't be moved or deleted, and the last column can't be deleted.
- The Insert table button puts blank lines around the new table and selects its
  first heading.

## What counts as a table

What the renderer shows as one: a line with a pipe, then `|---|---|`. The outer
pipes are optional. `\|` and pipes inside `code` belong to their cell. Tables in
quotes and indented tables keep their prefix. Fenced code is left alone.

## Rendering fixed along the way

- Tables without outer pipes showed no content.
- `\|` split a cell in two.
- A table directly below a line of text was shown as plain text.
