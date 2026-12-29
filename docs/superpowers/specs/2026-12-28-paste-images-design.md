# Pasting Images: Design

**Date:** 2026-12-28
**Status:** Built, not released.
**Target:** 1.3.0

Pasting or dropping an image into the editor saves it in an `images` folder
beside the document and inserts `![image](images/name.png)`. Selected text
becomes the alt text.

## Folder access

- Chrome can only write to a folder the user picks (`showDirectoryPicker`). A
  short dialog says which folder to choose, then Chrome asks for permission.
- Asked once per opened document. The access is not stored: every `file://` page
  shares one storage, so any local HTML file could use it.
- Chrome does not say which folder was picked. It counts as the right one when it
  contains the document and the saved image loads from next to the page.
  Otherwise the image is removed again.
- Chrome refuses some folders, such as Downloads itself. Folders inside work.

## Names

Screenshots: `<document>-1.png`, `-2`, and so on. Files keep their own name.
Everything but letters and digits becomes `-`. Existing files are never
overwritten.

## Left to the browser

Text copied from Office programs, which comes with a picture of itself, and
dropped files that are not images.

## Testing without a person

`Page.setInterceptFileChooserDialog` cancels the picker, and headless Chrome
cannot answer the permission prompt. The full run used a visible test Chrome with
its own profile, pressing the dialogs through Windows accessibility. The test
folder must be outside `AppData`, which Chrome blocks.

## Store text to change at release

- *Listing:* mention pasting images.
- *Privacy, host permission or single purpose:* images the user pastes are saved
  only to the folder the user picks, and only when they paste or drop one.
