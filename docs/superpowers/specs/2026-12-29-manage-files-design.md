# Managing Files: Design

**Date:** 2026-12-29
**Status:** Built, not released.
**Target:** 1.6.0

## Behaviour

- **New file:** the + button in the Files tab, "New file here" in a row's menu, or a
  click on a `[[note link]]` without a file. `ideas/new note` also makes the folder.
  "Create and open" opens it in the editor; "Create" stays, so several can be made.
- **Rename:** a file's menu, or F2. Offers to update the links to it: note links,
  Markdown links and link definitions, in every file of the starting folder. Texts
  and headings of links stay. Not with unsaved edits, since links there may change.
- **Remove:** a file's menu, or Delete. Moves the file to a hidden `.trash` folder in
  the starting folder. Chrome can't use the Recycle Bin, and deleting would be final.
- Folders can't be renamed or removed. No file is ever replaced.
- The menu opens with the row's ⋯ button, a right click, or the menu key.

## Permission

Chrome lets a page change files only in a folder the user picked, and forgets it when
the page opens another file. Tested on 2026-12-29 in Chrome 159:

| Way to ask less often | Result |
|---|---|
| Folder kept by the extension, used by the worker | Works only while a page of the extension is open |
| "Allow on every visit" | Not offered |
| Kept in the page's storage | Works, but every local HTML file could take it |

So it is asked for once per opened page. Everything can be done without leaving the
page, and the same permission serves saving and pasted images.

Chrome doesn't tell which folder was picked. A small file is put into it for a
moment, and the worker looks where it is; another folder is refused.

## Safety

- A renamed or removed file is copied, the copy compared, then the original removed.
- Links are updated only in files that are valid UTF-8; line endings and a byte order
  mark stay. Files that fail are counted in a message.
- Names Windows doesn't allow, or with a meaning in note links, are refused.

## Store text to change for 1.6.0

- *Listing:* creating, renaming, removing.
- *Privacy:* what is written with the folder permission: new files, renamed files,
  links in other files, and `.trash`.
