# Markdown Viewer & Editor

> Open any `.md` file in your browser and get a beautiful, GitHub-style reading experience — with a built-in editor, live preview, Mermaid diagrams, and dark mode. No account. No cloud. No telemetry.

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![Manifest V3](https://img.shields.io/badge/Manifest-V3-green.svg)
![No Dependencies](https://img.shields.io/badge/dependencies-none-brightgreen.svg)

---

## Why this extension?

Most Markdown viewers either require a paid app, force you through a web service, or look like a plain text dump. This extension renders your files **instantly, locally, and beautifully** — straight from your file system. Switch to the editor, make changes, and save them back to disk. Everything runs in the browser; nothing leaves your machine.

---

## Features at a glance

### Reading

- **Auto-renders** `.md`, `.markdown`, `.mdown`, `.mkd`, `.mkdn`, `.mdwn`, `.mdtext` — open a file and it just works
- **GitHub Flavored Markdown** — tables, task lists, fenced code blocks, strikethrough, highlights, superscript, nested blockquotes
- **Syntax highlighting** for 15+ languages — JavaScript, TypeScript, Python, Java, Go, Rust, C#, PHP, Ruby, Swift, Kotlin, SQL, Bash, CSS, HTML, JSON, YAML
- **Mermaid diagram support** — flowcharts, sequence diagrams, Gantt charts, and more render inline automatically
- **Collapsible TOC sidebar** — always-visible table of contents with scroll-spy; shrinks to an icon strip so it never gets in the way
- **Files tab** — the Markdown files and folders around the open document; click to switch, expand subfolders, go up a level (Chrome/Edge)
- **Quick open** — `Ctrl+Shift+O`, type part of a file name, press Enter; recent files come first (Chrome/Edge)
- **Dark / Light / Auto theme** — matches your OS preference and remembers your choice
- **Copy button** on every code block

### Editing

- **Three modes** — View, Edit, and side-by-side Split with live preview as you type
- **Format toolbar** — H1–H3, Bold, Italic, Strikethrough, Link, Image, Inline Code, Code Block, Lists, Task List, Blockquote, Table, HR
- **Keyboard shortcuts** — `Ctrl+B` Bold · `Ctrl+I` Italic · `Ctrl+K` Link · `Ctrl+E` Inline Code · `Ctrl+S` Save
- **Smart editing** — Tab/Shift+Tab indent, auto-continue list items on Enter, scroll sync in Split mode
- **Save back to disk** — uses the File System Access API; falls back to download
- **Paste or drop images** — saved in an `images` folder beside the document and linked for you (Chrome/Edge)
- **Export menu** — Word, a single self-contained HTML file, formatted text for email and Google Docs, or print / PDF
- **Word & character count** live in the toolbar

---

## Installation

### Chrome / Edge

1. Download or clone this repository
2. Go to `chrome://extensions`
3. Enable **Developer mode** (toggle in the top-right)
4. Click **Load unpacked** and select the `markdown-viewer` folder
5. On the extension card, click **Details** → enable **Allow access to file URLs**

### Firefox

1. Go to `about:debugging` → **This Firefox**
2. Click **Load Temporary Add-on**
3. Select `manifest.json` inside the folder

> **File access note:** step 5 (Chrome/Edge) is required: the extension renders `.md` files from your disk. It does not run on web-hosted Markdown files.

---

## Quick start

1. Open any `.md` file locally (`File → Open` in Chrome, or drag it into a tab)
2. The extension renders it automatically — no click needed
3. Use the **sidebar** to navigate headings (**Contents**) or open another file nearby (**Files**); click the panel icon to collapse it
4. Switch to **Edit** or **Split** mode to make changes, then hit `Ctrl+S` to save

### Note links

`[[Other file]]` links to a Markdown file by name, anywhere in the folder or its subfolders. `[[Other file#Heading]]` goes to a heading, and `[[Other file|text]]` shows other text. Typing `[[` in the editor suggests files, and the sidebar's **Links** tab lists the files that link to the open one. It also lists the document's broken links: files, pictures and headings that aren't there. Links to websites are not checked.

### Creating, renaming and removing files

Use **+** in the Files tab, or right-click a file or folder there. Clicking a `[[note link]]` without a file offers to create it. Renaming can update the links in other files. Removed files are moved to a hidden `.trash` folder. Chrome asks for permission to change the folder, once per opened page.

### Presentation mode

The screen button in the toolbar shows the document as full-screen slides. A line with `---` (and a blank line above it) starts a new slide; without any, each `#` and `##` heading does. Move with the arrow keys, Space or a presenter remote, and press Esc to end.

### Mermaid diagrams

Fenced code blocks with the `mermaid` language tag render as interactive diagrams:

````markdown
```mermaid
graph TD
    A[Open file] --> B{Is it Markdown?}
    B -- Yes --> C[Render beautifully]
    B -- No  --> D[Leave it alone]
```
````

The Mermaid badge in the toolbar confirms diagram support is active. Theme updates (light ↔ dark) re-render diagrams automatically.

---

## Keyboard shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+B` | Bold |
| `Ctrl+I` | Italic |
| `Ctrl+K` | Insert link |
| `Ctrl+E` | Inline code |
| `Ctrl+S` | Save file |
| `Tab` / `Shift+Tab` | Next / previous cell in a table; otherwise indent |
| `Ctrl+F` | Search in the document |
| `Ctrl+Shift+O` | Go to another file by name |
| `Ctrl+Shift+F` | Search in all files of the folder |
| `Ctrl+Shift+E` | Export to Word |
| `Ctrl+Alt+P` | Present as slides |

---

## File structure

```text
markdown-viewer/
├── manifest.json       # MV3 extension manifest
├── content.js          # Entry point: detects Markdown pages, builds the UI
├── parser.js           # Markdown parser, sanitizer, highlighter
├── editor.js           # Table of contents, modes, editor, scroll sync
├── find-replace.js     # Find & replace in the editor
├── edit-text.js        # Undo-safe edits, indenting
├── table-edit.js       # Table tools in the editor
├── doc-state.js        # Unsaved edits, drafts, live reload
├── sidebar.js          # Sidebar tabs
├── quick-open.js       # Go to file by name
├── search-files.js     # Search in all files of the folder
├── search-text.js      # Text matching shared by the searches
├── note-links.js       # [[Note links]], suggestions, Links tab
├── link-check.js       # Broken links in the document
├── manage-files.js     # Create, rename, remove files
├── file-names.js       # Names for files, links to renamed ones
├── note-names.js       # Which file a note link means
├── paste-images.js     # Saving pasted and dropped images
├── diagram-math.js     # Mermaid and KaTeX rendering
├── lightbox.js         # Full-screen images and diagrams
├── docx-export.js      # Export to Word
├── export-html.js      # Export to HTML, copy as formatted text
├── present.js          # Presentation mode
├── settings.js         # Stored settings
├── content.css         # Light/dark themes, responsive layout
├── background.js       # Service worker: badge, live reload, folder listing
├── folder-list.js      # Folder listing helpers for the service worker
├── bridge.js           # Main-world bridge for Mermaid rendering
├── mermaid.min.js      # Mermaid library (bundled, no CDN call)
├── popup.html/js/css   # Extension popup (theme & font size)
├── test.md             # Feature showcase file
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

---

## Browser compatibility

| Browser | Version | Status |
| :--- | :--- | :--- |
| Chrome | 103+ | ✅ Full support |
| Edge | 103+ | ✅ Full support |
| Firefox | 109+ | ✅ Without the Files tab |
| Safari | — | ❌ No MV3 WebExtensions |

---

## Development

No build step, no toolchain. Edit source files directly and reload.

**After making changes:**

- Chrome/Edge: `chrome://extensions` → refresh icon on the card
- Firefox: `about:debugging` → **Reload**

Open `test.md` in the browser after loading to verify all features.

---

## License

MIT — free to use, modify, and distribute.
