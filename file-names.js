/* global module */
// Names for new and renamed files, and pointing links at a renamed one. Pure
// functions (no chrome.*, no DOM), tested from Node.
'use strict';

(() => {
  const MD_EXT = /\.(md|markdown|mdown|mkd|mkdn|mdwn|mdtext)$/i;
  // Not allowed on Windows, or with a meaning in [[note links]].
  const BAD_CHARS = /[<>:"|?*[\]#^\u0000-\u001f\u007f]/;
  const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

  // What was typed as { parts, name } — the folders, then the file's name with an
  // extension — or { error }. `folders` allows "ideas/new note".
  function readName(typed, { folders = true } = {}) {
    const parts = typed.normalize('NFC').replace(/\\/g, '/').split('/').map(p => p.trim());
    if (!typed.trim()) return { error: 'Type a name.' };
    if (parts.length > 1 && !folders) return { error: "A name can't contain / or \\." };
    for (const part of parts) {
      const bad = part.match(BAD_CHARS);
      if (!part) return { error: 'A folder or file name is missing.' };
      if (bad) return { error: `A name can't contain ${bad[0] < ' ' ? 'control characters' : bad[0]}` };
      if (/^\.|\.$/.test(part)) return { error: "A name can't start or end with a dot." };
      if (RESERVED.test(part)) return { error: `Windows doesn't allow the name “${part}”.` };
      if (part.length > 120) return { error: 'This name is too long.' };
    }
    const last = parts.pop();
    return { parts, name: MD_EXT.test(last) ? last : last + '.md' };
  }

  const withoutExt = name => name.replace(MD_EXT, '');
  const extOf = name => (name.match(MD_EXT) || [''])[0];

  // "a.md", "a 2.md", "a 3.md", …
  function* freeNames(name) {
    yield name;
    for (let n = 2; ; n++) yield `${withoutExt(name)} ${n}${extOf(name)}`;
  }

  // `source`, the text of the file at `from`, with its links to `oldUrl` pointing at
  // `file` ({ name, url }) instead. Headings and link texts stay as they are.
  function retargetLinks(source, from, oldUrl, file, index, newIndex) {
    const { findLinksTo, noteTarget, relativeUrl } = globalThis.MdNotes;
    let out = '';
    let at = 0;
    for (const { note, href } of findLinksTo(source, from, oldUrl, index)) {
      const place = note || href;
      const was = source.slice(place.start, place.end);
      let now;
      if (note) {
        now = noteTarget(file, newIndex, from) || was;
      } else {
        now = relativeUrl(file.url, from);
        if (!was.startsWith('./') && !/^\.\/[^/]*:/.test(now)) now = now.replace(/^\.\//, '');
      }
      out += source.slice(at, place.start) + now;
      at = place.end;
    }
    return out + source.slice(at);
  }

  const api = { readName, withoutExt, freeNames, retargetLinks };
  globalThis.MdFileNames = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
