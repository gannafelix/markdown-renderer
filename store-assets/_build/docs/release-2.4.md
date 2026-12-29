# Release 2.4 — Notes

A maintenance release focused on the editor, plus two long-requested exports.

## Highlights

- **Split view** now keeps both panes scroll-locked while you type
- **Format toolbar** gained table and task-list buttons
- Documents export to Word with diagrams and math intact

## Editor

The editor is a plain textarea with smart behaviour layered on top: `Tab` and
`Shift+Tab` indent selections, `Enter` continues the list you are in, and
`Ctrl+S` writes the file straight back to disk.

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+B` | Bold |
| `Ctrl+I` | Italic |
| `Ctrl+K` | Insert link |
| `Ctrl+S` | Save file |

## Upgrade notes

- [x] No configuration changes required
- [ ] Re-pin the extension if your toolbar was customised

```js
// Preview stays in sync as you type
editor.addEventListener('input', () => {
  preview.innerHTML = parseMarkdown(editor.value);
});
```
