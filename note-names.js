/* global module */
// Note links, [[Name]], [[folder/Name#Heading|text]]: which file one means, and
// which links in a file lead to another. Pure functions (no chrome.*, no DOM),
// used by the page, by the service worker through `import`, and by the tests.
'use strict';

(() => {
  const MD_EXT = /\.(md|markdown|mdown|mkd|mkdn|mdwn|mdtext)$/i;

  // The same file can be written as different URLs: other escapes, and on
  // Windows other letter case.
  function fileKey(url) {
    let path = new URL(url).pathname;
    try { path = decodeURIComponent(path); } catch { /* name isn't UTF-8 */ }
    return /^\/[a-z]:/i.test(path) ? path.toLowerCase() : path;
  }

  // How paths are compared: names in links ignore case and the extension.
  const plain = path => path.normalize('NFC').toLowerCase().replace(MD_EXT, '');
  const pathOf = url => {
    const path = new URL(url).pathname;
    try { return decodeURIComponent(path); } catch { return path; }
  };
  const folderOf = path => path.slice(0, path.lastIndexOf('/') + 1);

  // `files` ({ name, url }) by name, for resolveNote().
  function indexFiles(files, root) {
    const byName = new Map();
    for (const file of files) {
      const path = plain(pathOf(file.url));
      const name = path.slice(path.lastIndexOf('/') + 1);
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push({ file, path });
    }
    return { byName, root: root ? plain(pathOf(root)) : '/' };
  }

  function findByPath(path, index, from) {
    let want = plain(path).replace(/\\/g, '/');
    const own = folderOf(plain(pathOf(from)));
    const relative = /^\.\.?\//.test(want);
    if (relative) {
      const parts = own.split('/').slice(0, -1);
      for (const part of want.split('/')) {
        if (part === '..') parts.pop();
        else if (part !== '.') parts.push(part);
      }
      want = parts.join('/');
    }
    want = want.replace(/^\/+/, '');
    if (!want) return null;
    const found = (index.byName.get(want.slice(want.lastIndexOf('/') + 1)) || [])
      .filter(f => (relative ? f.path === '/' + want : f.path.endsWith('/' + want)));
    // A path from the starting folder, else the closest: this folder, then the
    // order of the list, which has the nearest folders first.
    const best = (want.includes('/') && found.find(f => f.path === index.root + want)) ||
      found.find(f => f.path === own + want) || found[0];
    return best ? best.file : null;
  }

  // The file a link's target means when written in the file `from`, as
  // { file, heading }, or null. A "#" can also be part of a file name.
  function resolveNote(target, index, from) {
    const whole = target.trim();
    const file = findByPath(whole, index, from);
    if (file) return { file, heading: '' };
    const hash = whole.indexOf('#');
    if (hash < 1) return null;
    const part = findByPath(whole.slice(0, hash).trim(), index, from);
    return part && { file: part, heading: whole.slice(whole.lastIndexOf('#') + 1).trim() };
  }

  // `url` as seen from the file `from`, so that a copied or exported link doesn't
  // carry the whole path. Other computers and drives need the full address.
  function relativeUrl(url, from) {
    const a = new URL(url);
    const b = new URL(from);
    const to = a.pathname.split('/');
    const at = b.pathname.split('/').slice(0, -1);
    let same = 0;
    while (same < at.length && same < to.length - 1 && at[same].toLowerCase() === to[same].toLowerCase()) same++;
    if (a.host !== b.host || (/^\/[a-z]:/i.test(a.pathname) && same < 2)) return a.href;
    // "./" keeps a name like "a:b.md" from being read as a scheme.
    return ('../'.repeat(at.length - same) || './') + to.slice(same).join('/');
  }

  // The shortest target that means `file` when written in `from`, or null when
  // its name can't be written in [[ ]].
  function noteTarget(file, index, from) {
    const path = pathOf(file.url).normalize('NFC').replace(MD_EXT, '');
    const relative = pathOf(new URL(relativeUrl(file.url, from), 'file:///').href);
    const ways = [path.slice(path.lastIndexOf('/') + 1)];
    if (plain(path).startsWith(index.root)) ways.push(path.slice(index.root.length));
    const up = (relativeUrl(file.url, from).match(/^(\.\.?\/)+/) || [''])[0];
    ways.push(up + relative.slice(1).normalize('NFC').replace(MD_EXT, ''));
    return ways.find(way => {
      if (/[[\]|\n]/.test(way)) return false;
      const r = resolveNote(way, index, from);
      return r && r.file.url === file.url && !r.heading;
    }) || null;
  }

  const blank = s => s.replace(/[^\n]/g, ' ');
  // The source with its code made blank, every position unchanged.
  function withoutCode(source) {
    let fence = null;
    return source.split('\n').map(line => {
      const mark = line.match(/^(?:`{3,}|~{3,})/);
      if (!fence && !mark) return line;
      if (!fence) fence = mark[0];
      else if (line.trim() === fence) fence = null;
      return blank(line);
    }).join('\n').replace(/`[^`\n]+`/g, blank);
  }

  // Where `source`, the file at `from`, links to the file `target`: note links,
  // Markdown links and link definitions, as { start, end } in order. `note` or `href`
  // is where the part that names the file is.
  const span = (at, text) => ({ start: at + text.length - text.trimStart().length, end: at + text.trimEnd().length });

  function findLinksTo(source, from, target, index) {
    const key = fileKey(target);
    const text = withoutCode(source);
    const found = [];
    for (const m of text.matchAll(/\[\[([^[\]\n]+)\]\](?!\()/g)) {
      const r = resolveNote(m[1].split('|')[0].replace(/\\$/, ''), index, from);
      if (!r || fileKey(r.file.url) !== key) continue;
      const written = m[1].split('|')[0].replace(/\\$/, '');
      const name = findByPath(written.trim(), index, from) ? written : written.split('#')[0];
      found.push({ start: m.index, end: m.index + m[0].length, note: span(m.index + 2, name) });
    }
    // No part can run past a "[", where the next link may begin, so a line full of
    // unfinished links is still read only once.
    const links = /\[[^[\]\n]*\]\([ \t]*(?:<([^>[\n]+)>|([^)[\s]+))(?:[ \t][^)[\n]*)?\)|^ {0,3}\[[^\]\n]+\]:[ \t]*(?:<([^>\n]+)>|(\S+))/gm;
    for (const m of text.matchAll(links)) {
      const href = m[1] || m[2] || m[3] || m[4];
      if (!/\.\w+/.test(href)) continue;
      try {
        const url = new URL(href, from);
        if (url.protocol === 'file:' && url.host === new URL(target).host && fileKey(url.href) === key) {
          const at = m.index + m[0].indexOf(href, m[0].indexOf(m[1] || m[2] ? '](' : ']:') + 2);
          found.push({ start: m.index, end: m.index + m[0].length, href: span(at, href.split(/[?#]/)[0]) });
        }
      } catch { /* not a URL */ }
    }
    return found.sort((a, b) => a.start - b.start);
  }

  const api = { fileKey, indexFiles, resolveNote, relativeUrl, noteTarget, findLinksTo };
  globalThis.MdNotes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
