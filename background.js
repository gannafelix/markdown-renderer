// Service worker: toolbar badge, re-reading the open file (live reload), and
// listing its folder for the Files sidebar.
import './folder-list.js';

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
// Lists Markdown files and folders by name; never reads what is in them. Each
// tab has a starting folder, kept here rather than in the page. A page can only
// ask about folders inside it, and can only widen it one level at a time.

const rootKey = tabId => 'folderRoot:' + tabId;

// Chrome never finishes the page of a folder the user has no access to.
const LIST_TIMEOUT = 8000;
// Quick open reads many folders, so it gives up on each one sooner.
const FIND_FOLDER_TIME = 1500;
const FIND_TIME = 6000;

const FOLDER_MESSAGES = ['mv-list-folder', 'mv-folder-up', 'mv-find-files', 'mv-recent-files'];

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

async function handleFolderMessage(msg, sender) {
  const { isInside, parentOf, rootFor, findFiles } = globalThis.MdFolders;
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0) return { error: 'not-allowed' };
  const key = rootKey(sender.tab.id);
  const remembered = (await chrome.storage.session.get(key))[key];
  let root = rootFor(sender.url, remembered);
  if (!root) return { error: 'not-allowed' };

  if (msg.type === 'mv-recent-files') return { files: await recentFiles() };
  if (msg.type === 'mv-find-files') {
    // Remembered like the Files tab's, so the next search covers the same files.
    if (root !== remembered) await chrome.storage.session.set({ [key]: root });
    const end = Date.now() + FIND_TIME;
    const list = async url => (await listFolder(url, FIND_FOLDER_TIME)).entries || null;
    return { root, ...await findFiles(root, list, { timeUp: () => Date.now() > end }) };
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
