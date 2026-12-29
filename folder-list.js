/* global module */
// Folder listing helpers for the Files sidebar: reading Chrome's directory
// page, and deciding which folders a page may ask about. Pure functions (no
// chrome.*), loaded by the service worker through `import` and by the tests
// through require().
'use strict';

(() => {
  const MD_FILE = /\.(md|markdown|mdown|mkd|mkdn|mdwn|mdtext)$/i;
  const HIDDEN_DIRS = new Set(['node_modules']);
  const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;

  // Parses a file: URL into { url, host, path } with `path` decoded, or null.
  // An encoded separator is refused: it would be one name to the URL parser but
  // could be two path segments to the file system.
  function parseFileUrl(raw) {
    try {
      const u = new URL(raw);
      if (u.protocol !== 'file:' || /%(2f|5c|00)/i.test(u.pathname)) return null;
      u.search = '';
      u.hash = '';
      return { url: u.href, host: u.host, path: decodeURIComponent(u.pathname) };
    } catch {
      return null; // not a URL, or a malformed % sequence
    }
  }

  // The folder a Markdown file is in, or null when `fileUrl` isn't one.
  function folderOf(fileUrl) {
    const f = parseFileUrl(fileUrl);
    return f && MD_FILE.test(f.path) ? new URL('.', f.url).href : null;
  }

  // True when `folder` is `root` or somewhere below it.
  function isInside(folder, root) {
    const a = parseFileUrl(folder);
    const b = parseFileUrl(root);
    return !!a && !!b && a.path.endsWith('/') && b.path.endsWith('/') &&
      a.host === b.host && a.path.startsWith(b.path);
  }

  // One level up, or null at the top (a drive, "/", or a network share).
  function parentOf(folder) {
    const f = parseFileUrl(folder);
    if (!f || !f.path.endsWith('/')) return null;
    const parts = f.path.split('/').filter(Boolean);
    if (!parts.length || (parts.length === 1 && (f.host || /^[a-z]:$/i.test(parts[0])))) return null;
    return new URL('..', f.url).href;
  }

  // The starting folder for a page: the remembered one while the page is still
  // inside it, else the page's own folder. Null when the page isn't a local
  // Markdown file.
  function rootFor(pageUrl, remembered) {
    const own = folderOf(pageUrl);
    if (!own) return null;
    return remembered && isInside(own, remembered) ? remembered : own;
  }

  // Reads the entries out of Chrome's directory page, which has one
  //   addRow("name","url%20name",isDir,size,"size",time,"time");
  // per entry. Returns null when the page doesn't look like that.
  function parseListing(html, folder) {
    if (!/<script>start\("/.test(html)) return null;
    const entries = [];
    const row = /addRow\(("(?:[^"\\]|\\.)*"),("(?:[^"\\]|\\.)*"),([01]),/g;
    let m;
    while ((m = row.exec(html))) {
      let name, url;
      try {
        name = JSON.parse(m[1]);
        // "./" keeps a name like "a:b.md" from being read as a scheme.
        url = new URL('./' + JSON.parse(m[2]), folder).href;
      } catch {
        continue;
      }
      const dir = m[3] === '1';
      if (dir) url = url.replace(/\/?$/, '/');
      const holder = dir ? parentOf(url) : new URL('.', url).href;
      if (holder !== parseFileUrl(folder).url) continue; // "..", or not a direct child
      entries.push({ name, url, dir });
    }
    return entries;
  }

  // What the sidebar shows: folders first, then Markdown files, by name.
  function visibleEntries(entries) {
    return entries
      .filter(e => !e.name.startsWith('.') && (e.dir ? !HIDDEN_DIRS.has(e.name.toLowerCase()) : MD_FILE.test(e.name)))
      .sort((a, b) => (b.dir - a.dir) || byName(a.name, b.name));
  }

  // Every Markdown file under `root`, nearest folders first. `list(url)` gives a
  // folder's visible entries, or null when it can't be read. Stops at the limits
  // (someone may start from a whole drive); `partial` says something was left out.
  async function findFiles(root, list, { maxFiles = 5000, maxFolders = 3000, atOnce = 8, timeUp = () => false } = {}) {
    const files = [];
    let partial = false;
    let folders = 0;
    let level = [root];
    while (level.length) {
      const results = new Array(level.length);
      let next = 0;
      await Promise.all(Array.from({ length: atOnce }, async () => {
        while (next < level.length) {
          if (folders >= maxFolders || timeUp()) { partial = true; return; }
          folders++;
          const i = next++;
          results[i] = await list(level[i]);
          if (!results[i]) partial = true;
        }
      }));
      const deeper = [];
      for (const entry of results.flatMap(r => r || [])) {
        if (entry.dir) deeper.push(entry.url);
        else if (files.length < maxFiles) files.push({ name: entry.name, url: entry.url });
        else return { files, partial: true };
      }
      level = deeper;
    }
    return { files, partial };
  }

  const api = { folderOf, isInside, parentOf, rootFor, parseListing, visibleEntries, findFiles };
  globalThis.MdFolders = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
