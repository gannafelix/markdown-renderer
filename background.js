// Service worker: toolbar badge, re-reading the open file (live reload), listing
// its folder for the Files sidebar, and searching in the files there.
import './folder-list.js';
import './search-text.js';
import './note-names.js';

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get('theme', data => {
    if (!data.theme) chrome.storage.local.set({ theme: 'auto' });
  });
});

// Update the toolbar icon badge when a tab is a markdown file
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;
  const url = (tab.url || '').toLowerCase();
  const MD_EXTS = ['.md', '.markdown', '.mdown', '.mkd', '.mkdn', '.mdwn', '.mdtext'];
  const isMarkdown = MD_EXTS.some(e => url.split('?')[0].endsWith(e));
  chrome.action.setBadgeText({ tabId, text: isMarkdown ? 'MD' : '' });
  chrome.action.setBadgeBackgroundColor({ tabId, color: isMarkdown ? '#0969da' : '#888' });
});

// Reads the requesting tab's own Markdown file for live reload. Content
// scripts can't fetch file:// URLs themselves; the service worker can when
// "Allow access to file URLs" is on. Only the sender's own page URL is ever
// read, and only Markdown extensions, so this can't be used to read other files.
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || msg.type !== 'mv-read-file') return;
  const strip = u => (u || '').split('#')[0].split('?')[0];
  const url = strip(msg.url);
  const MD_EXTS = /\.(md|markdown|mdown|mkd|mkdn|mdwn|mdtext)$/i;
  if (sender.id !== chrome.runtime.id || !url.startsWith('file:///') ||
      url !== strip(sender.url) || !MD_EXTS.test(url)) {
    reply({ error: 'Not allowed' });
    return;
  }
  fetch(url, { cache: 'no-store' })
    .then(r => r.text())
    .then(text => reply({ text }), e => reply({ error: e.message }));
  return true; // async reply
});

// Reads one local image for the exports. Content scripts can show file:// images
// but not read them. Only for our own Markdown pages, and only image files. A
// document from someone else could point at any picture on this computer, so one
// outside the document's folder needs `outside`: the page asked the user.
const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i;
const IMAGE_MAX = 25 * 1024 * 1024;

async function readImage({ url, outside }, sender) {
  const { folderOf, isInside } = globalThis.MdFolders;
  const docFolder = folderOf(sender.url);
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 || !docFolder) return { error: 'not-allowed' };
  const u = new URL(url);
  if (u.protocol !== 'file:' || !IMAGE_FILE.test(u.pathname)) return { error: 'not-allowed' };
  if (u.host !== new URL(docFolder).host) return { error: 'not-allowed' }; // another computer
  if (outside !== true && !isInside(new URL('.', u).href, docFolder)) return { error: 'outside' };
  const blob = await (await fetch(u.href.split(/[?#]/)[0], { cache: 'no-store' })).blob();
  if (!blob.type.startsWith('image/') || blob.size > IMAGE_MAX) return { error: 'unsupported' };
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { type: blob.type, data: btoa(binary) }; // messages can't carry a Blob
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || msg.type !== 'mv-read-image') return;
  readImage(msg, sender).then(reply, () => reply({ error: 'unreadable' }));
  return true; // async reply
});

// ── Files sidebar ────────────────────────────────────────────────────────────
// Lists Markdown files and folders by name; only a search and the link
// checker read what is in them. Each
// tab has a starting folder, kept here rather than in the page. A page can only
// ask about folders inside it, and can only widen it one level at a time.

const rootKey = tabId => 'folderRoot:' + tabId;

// Chrome never finishes the page of a folder the user has no access to.
const LIST_TIMEOUT = 8000;
// Quick open reads many folders, so it gives up on each one sooner.
const FIND_FOLDER_TIME = 1500;
const FIND_TIME = 6000;
// The link checker, for one file and for one document.
const CHECK_TIME = 2000;
const CHECK_MAX = 1000;

const FOLDER_MESSAGES = ['mv-list-folder', 'mv-folder-up', 'mv-find-files', 'mv-recent-files', 'mv-last-search', 'mv-check-files', 'mv-links-to'];

async function listFolder(url, timeout = LIST_TIMEOUT) {
  const { parseListing, visibleEntries } = globalThis.MdFolders;
  let html;
  try {
    html = await (await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeout) })).text();
  } catch {
    return { error: 'unreadable' }; // missing, no access, or file access is off
  }
  const entries = parseListing(html, url);
  return entries ? { entries: visibleEntries(entries) } : { error: 'unsupported' };
}

// Every Markdown file under the tab's starting folder.
async function findAllFiles(sender) {
  const { rootFor, findFiles } = globalThis.MdFolders;
  const key = rootKey(sender.tab.id);
  const remembered = (await chrome.storage.session.get(key))[key];
  const root = rootFor(sender.url, remembered);
  if (!root) return { error: 'not-allowed' };
  // Remembered like the Files tab's, so the next search covers the same files.
  if (root !== remembered) await chrome.storage.session.set({ [key]: root });
  const end = Date.now() + FIND_TIME;
  const list = async url => (await listFolder(url, FIND_FOLDER_TIME)).entries || null;
  return { root, ...await findFiles(root, list, { timeUp: () => Date.now() > end }) };
}

// For the link checker: whether each of `targets` ({ url, text }) is there, as
// 'found', 'missing' or, when that can't be told, 'unknown'. With `text`, also what
// is in it, but only for Markdown files under the starting folder.
async function checkFiles(targets, pageUrl, root) {
  const { folderOf, isInside } = globalThis.MdFolders;
  const { host } = new URL(pageUrl);
  const check = async ({ url, text }) => {
    let u;
    try { u = new URL(url); } catch { return { state: 'unknown' }; }
    if (u.protocol !== 'file:' || u.host !== host) return { state: 'unknown' }; // never ask another computer
    const folder = folderOf(u.href);
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), CHECK_TIME);
    try {
      const res = await fetch(u.href, { cache: 'no-store', signal: stop.signal });
      if (text !== true || !folder || !isInside(folder, root)) {
        stop.abort(); // it is there; don't read it
        return { state: 'found' };
      }
      const blob = await res.blob();
      return blob.size > SEARCH_FILE_MAX ? { state: 'found' } : { state: 'found', text: await blob.text() };
    } catch {
      return { state: stop.signal.aborted ? 'unknown' : 'missing' };
    } finally {
      clearTimeout(timer);
    }
  };
  const list = Array.isArray(targets) ? targets.slice(0, CHECK_MAX) : [];
  const results = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < list.length) {
      const i = next++;
      results[i] = await check(list[i]);
    }
  }));
  return results;
}

async function handleFolderMessage(msg, sender) {
  const { isInside, parentOf, rootFor } = globalThis.MdFolders;
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0) return { error: 'not-allowed' };
  const key = rootKey(sender.tab.id);
  const remembered = (await chrome.storage.session.get(key))[key];
  let root = rootFor(sender.url, remembered);
  if (!root) return { error: 'not-allowed' };

  if (msg.type === 'mv-recent-files') return { files: await recentFiles() };
  if (msg.type === 'mv-find-files') return findAllFiles(sender);
  if (msg.type === 'mv-last-search') {
    if (sender.tab.incognito) return {};
    return { query: (await chrome.storage.session.get(LAST_SEARCH_KEY))[LAST_SEARCH_KEY] };
  }

  if (msg.type === 'mv-check-files') return { files: await checkFiles(msg.targets, sender.url, root) };

  if (msg.type === 'mv-links-to') {
    if (!globalThis.MdFolders.folderOf(msg.url) || !isInside(new URL('.', msg.url).href, root)) return { error: 'not-allowed' };
    return linksTo(msg.url, sender);
  }

  let folder = root;
  if (msg.type === 'mv-folder-up') {
    folder = parentOf(root);
    if (!folder) return { error: 'at-top' };
  } else if (msg.url !== undefined) {
    if (!isInside(msg.url, root)) return { error: 'not-allowed' };
    folder = new URL(msg.url).href;
  }

  const result = await listFolder(folder);
  if (result.error) return result;
  if (msg.type === 'mv-folder-up') root = folder;
  // Only when it changed, so a slow listing can't undo an Up that came after it.
  if (root !== remembered) await chrome.storage.session.set({ [key]: root });
  return { root, folder, canGoUp: !!parentOf(root), entries: result.entries };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || !FOLDER_MESSAGES.includes(msg.type)) return;
  handleFolderMessage(msg, sender).then(reply, () => reply({ error: 'failed' }));
  return true; // async reply
});

chrome.tabs.onRemoved.addListener(tabId => { chrome.storage.session.remove(rootKey(tabId)); });

// ── Search in files ──────────────────────────────────────────────────────────
// The dialog opens a port and sends { id, query } for each search. Matches come
// back in batches, nearest folders first, then { done }. What was read is kept
// only while the dialog is open, so typing on is quick. The last text searched
// for is kept in memory (not from incognito windows): the page a result opens
// needs it, and the dialog starts with it.
// The Links tab sends { id, links: true } instead, for the files that link to its
// page, and closes the port when it has them.

const LAST_SEARCH_KEY = 'lastSearch';
const SEARCH_TIME = 20000;
const READ_TIME = 1500;                 // for one file
const SEARCH_FILE_MAX = 5 * 1024 * 1024;
const SEARCH_KEEP_MAX = 10 * 1024 * 1024; // characters kept, all files together

async function readForSearch(url) {
  try {
    const blob = await (await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(READ_TIME) })).blob();
    if (blob.size > SEARCH_FILE_MAX) return null;
    const source = await blob.text();
    return { source };
  } catch {
    return null; // deleted meanwhile, no access, or too slow
  }
}

// The addresses of all files that link to `url`, itself included.
async function linksTo(url, sender) {
  const found = await findAllFiles(sender);
  if (found.error) return found;
  const { findLinksTo, indexFiles } = globalThis.MdNotes;
  const index = indexFiles(found.files, found.root);
  const files = [];
  const end = Date.now() + SEARCH_TIME;
  const { partial } = await globalThis.MdSearch.searchFiles(found.files,
    (doc, file) => (findLinksTo(doc.source, file.url, url, index).length ? {} : null), readForSearch,
    hits => files.push(...hits.map(h => h.url)), { maxFiles: Infinity, stop: () => Date.now() > end });
  return { files, partial: partial || found.partial };
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'mv-search') return;
  const { sender } = port;
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0) { port.disconnect(); return; }
  const { linesOf, searchFiles, searchText, simplify, simplifyQuery } = globalThis.MdSearch;
  const { fileKey, findLinksTo, indexFiles } = globalThis.MdNotes;
  let latest = null;      // id of the search to answer; older ones stop
  let listing = null;
  const kept = new Map();
  let keptSize = 0;

  async function read(url) {
    if (kept.has(url)) return kept.get(url);
    const doc = await readForSearch(url);
    if (doc && !kept.has(url) && keptSize + doc.source.length <= SEARCH_KEEP_MAX) {
      kept.set(url, doc);
      keptSize += doc.source.length;
    }
    return doc;
  }

  async function searchFor(id, query) {
    if (!sender.tab.incognito) await chrome.storage.session.set({ [LAST_SEARCH_KEY]: query });
    const wanted = simplifyQuery(query);
    await search(id, { query }, () => doc => searchText(doc.source, doc.simple ||= simplify(doc.source), wanted));
  }

  function searchLinks(id) {
    const page = sender.url.split(/[?#]/)[0];
    return search(id, {}, ({ files, root }) => {
      const index = indexFiles(files, root);
      return (doc, file) => (fileKey(file.url) === fileKey(page) ? null : linesOf(doc.source, findLinksTo(doc.source, file.url, page, index), 3));
    });
  }

  // `matcher(found files)` gives the function that searches one file; `extra` goes
  // with every batch.
  async function search(id, extra, matcher) {
    const post = msg => { if (id === latest) port.postMessage({ id, ...msg }); };
    listing ||= findAllFiles(sender);
    const found = await listing;
    if (found.error) { post({ error: found.error }); return; }
    post({ root: found.root });
    const end = Date.now() + SEARCH_TIME;
    const result = await searchFiles(found.files, matcher(found), read,
      hits => post({ hits, ...extra }), { stop: () => id !== latest || Date.now() > end });
    post({ done: true, more: result.more, partial: result.partial || found.partial });
  }

  port.onDisconnect.addListener(() => { latest = null; });
  port.onMessage.addListener(({ id, query, links }) => {
    latest = id;
    if (links !== true && (typeof query !== 'string' || !query)) return;
    (links === true ? searchLinks(id) : searchFor(id, query.slice(0, 500))).catch(() => {
      if (id === latest) port.postMessage({ id, error: 'failed' });
    });
  });
});

// ── Recent files ─────────────────────────────────────────────────────────────
// Shown first in quick open. Kept in memory only, so they are gone when the
// browser closes; files opened in incognito windows are left out.

const RECENT_KEY = 'recentFiles';
const RECENT_MAX = 20;
let recentQueue = Promise.resolve(); // one update at a time

const recentFiles = async () => (await chrome.storage.session.get(RECENT_KEY))[RECENT_KEY] || [];

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete' || tab.incognito || !globalThis.MdFolders.folderOf(tab.url)) return;
  const url = tab.url.split(/[?#]/)[0];
  recentQueue = recentQueue.then(async () => {
    const others = (await recentFiles()).filter(u => u !== url);
    await chrome.storage.session.set({ [RECENT_KEY]: [url, ...others].slice(0, RECENT_MAX) });
  }).catch(() => {});
});
