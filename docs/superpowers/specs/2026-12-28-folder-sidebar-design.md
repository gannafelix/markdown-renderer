# Folder Sidebar: Design and Plan

**Date:** 2026-12-28
**Status:** Approved 2026-12-28. Steps 1–4 done; step 5 to do.
**Target:** 1.2.0

## Summary

The sidebar gets two tabs: **Contents** (today's table of contents) and
**Files**. Files shows the Markdown files and subfolders around the open
document. Clicking a file opens it in the same tab.

## How the folder is read

Tested on 2026-12-28 in Chrome 159 with a throwaway extension that had only the
permissions we already ship (`storage`, `file:///*`):

- The service worker can `fetch()` a `file:///…/` folder URL. Chrome returns
  its directory page, with one `addRow(name, urlName, isDir, …)` call per entry.
  Names with spaces and Vietnamese characters came through correctly.
- A missing folder rejects the fetch, so it can be told apart from an empty one.
- A folder the user has no access to never finishes loading, so the worker
  gives up after 8 seconds.
- A content script cannot do this itself; it must ask the worker.

| | Worker reads the listing (chosen) | `showDirectoryPicker()` |
|---|---|---|
| Prompt for the user | None | Pick a folder, and possibly re-allow it later |
| Knows each file's URL | Yes | No, a handle does not reveal its path |
| Exposure | Stays inside the extension | Handle would be saved in IndexedDB, which all `file://` pages share |
| Can write files | No | Yes |

Trade-off: the format of Chrome's directory page is not a documented API. If it
changes, parsing finds no rows and the Files tab reports that it cannot list
the folder. Nothing else depends on it.

The picker is still the likely route for pasting images, which needs writing.

## Behaviour

- **Starting folder:** the folder of the open document.
- **Subfolders:** listed first, collapsed, read only when expanded.
- **Shown:** folders and the Markdown extensions we already support. Names
  starting with `.` and `node_modules` are hidden. Sorted by name, numbers in
  natural order (`2-setup` before `10-deploy`).
- **Up button:** moves the starting folder up one level.
- **Moving between files:** the starting folder is remembered per tab, so
  opening `guide/setup.md` keeps the tree in place. The current file is
  highlighted and its parent folders are expanded.
- **New tab:** Ctrl+click and middle click work, because entries are real links.
  The new tab starts from its own file's folder.
- **Selected tab:** remembered. Contents is the default, so nothing changes for
  existing users until they click Files.
- **Few headings:** the sidebar is hidden today when a document has fewer than
  three headings. It now stays available, with Files selected.
- **Unsaved edits:** the existing leave-page warning and draft saving apply.
- **Refresh:** the tree is re-read when the Files tab is opened, and by a
  refresh button. No polling.
- **Not available** (file access off, Firefox, format changed): a short message
  in the Files tab.

## Security

- The folder is read only when the user opens the Files tab, or when the page
  loads with that tab already selected.
- The worker, not the page, holds the starting folder for each tab in
  `chrome.storage.session`.
- The worker lists a folder only if the sender is a `file:///` Markdown page
  inside the starting folder, and the requested folder is inside it too. The
  only way to widen it is the Up button, one level at a time.
- URLs are normalised before checking, so `..` and encoded separators cannot
  get around it.
- The worker returns names and URLs only, never file contents. The existing
  rule for `mv-read-file` (own file only) does not change.
- Names are inserted with `textContent`, never as HTML.

## Code

| File | Change |
|---|---|
| `folder-list.js` (new) | Pure functions: parse the directory page, filter, sort, check that one URL is inside another. Loaded by the worker and by Node tests. |
| `background.js` | `mv-list-folder` and `mv-folder-up` messages. It is a module worker, so it loads `folder-list.js` with `import`. |
| `sidebar.js` (new) | The tab bar, then the tree: expand, highlight, keyboard use, messages. |
| `content.js`, `doc-state.js` | Sidebar markup; `refreshToc()` replaces only the Contents panel. |
| `content.css` | Tabs and tree, both themes, print, narrow screens. |
| `settings.js` | `sidebarTab: 'contents' \| 'files'`. |
| `manifest.json`, `package.ps1` | Version 1.2.0. `package.ps1` picks up `sidebar.js` from the manifest; `folder-list.js` is listed by hand. |

## Steps

Each step leaves the extension working and can be committed on its own.

1. **Reading folders (done).** `folder-list.js`, worker messages and unit tests,
   including rejected requests (outside the folder, `..`, non-Markdown sender).
2. **Tabs (done).** Contents and Files tabs with an empty Files panel. Contents must
   behave exactly as now: scroll following, collapsed sections, edit mode.
3. **Tree (done).** Files, subfolders, current file, messages, keyboard and screen
   reader support.
4. **Keeping place (done).** Per-tab starting folder, Up, refresh.
5. **Release.** Browser test with the real extension on real folders, store
   text, screenshots, README, version. Set `minimum_chrome_version` to 102:
   `chrome.storage.session` needs it, and the store text still says 88.

## Testing

- **Unit:** real saved directory pages (Windows; spaces, `#`, `%`, Vietnamese
  names, empty folder), sorting, filtering, the inside-folder check.
- **Browser:** the actual extension loaded in Chrome on `file://` pages, which
  the test in this document showed is possible. Also a folder with 1,000 files,
  and opening another file with unsaved edits.
- **Not covered here:** macOS, Linux and network folders need a manual check.

## Store text that must change

- *Privacy answers, host permission:* says the extension "does not read, list,
  or access any file the user has not opened themselves". Listing names makes
  that untrue.

## Not in this version

Quick open, recent files, searching across files, creating, renaming or
deleting files, and watching the folder for changes. Quick open is the natural
next step because it can reuse the same listing.

## Decisions (approved)

1. Use the worker listing rather than a folder picker.
2. Start from the document's own folder, with an Up button.
3. Show only Markdown files, not images or other files.
