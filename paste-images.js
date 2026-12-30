/* global module, frInsert, getFilename, displayPath, makeDialog, showToast, trapTab */
// Pasting or dropping an image into the editor: saves it in an "images" folder
// next to the document and inserts a link to it.
'use strict';

const IMAGE_TYPES = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
  'image/svg+xml': 'svg', 'image/avif': 'avif', 'image/bmp': 'bmp',
};
const IMAGE_FOLDER = 'images';

// Names to try for an image, best first, without end. A screenshot has no name
// of its own (Chrome calls it "image.png"), so it is numbered after the
// document. Only letters, digits and "-", so links need no escaping.
function* imageNames(file, docName) {
  const slug = s => s.normalize('NFC').replace(/\.[^.]*$/, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  const ext = '.' + IMAGE_TYPES[file.type];
  const own = /^image\.\w+$/i.test(file.name) ? '' : slug(file.name);
  if (own) yield own + ext;
  const base = own || slug(docName) || 'image';
  for (let n = own ? 2 : 1; ; n++) yield `${base}-${n}${ext}`;
}

// Images to handle ourselves. Office programs put a picture of the copied text
// next to the text itself; then the text is what people want. (Finder's text is
// just the file's name.)
function pastedImages(files, text = '') {
  const images = [...files].filter(f => IMAGE_TYPES[f.type]);
  return text && !images.some(f => f.name === text) ? [] : images;
}

// The document's folder, once chosen. Never stored: every file:// page shares
// one storage, so any local HTML file could pick the access up from there.
let _docFolder = null;

// The same, also when it is inside a folder allowed for changing files.
async function docFolder() {
  const url = new URL('.', location.href).href;
  if (!_docFolder && _allowed && inFolder(url, _allowed.url)) _docFolder = await openFolder(url);
  return _docFolder;
}
let _imageQueue = Promise.resolve(); // one at a time, or two could take one name

function setupImagePaste(ta) {
  const add = (images, e) => {
    if (!images.length) return;
    e.preventDefault();
    _imageQueue = _imageQueue.then(() => addImages(ta, images)).catch(err => {
      showToast('Image not saved: ' + err.message);
    });
  };
  ta.addEventListener('paste', e => add(pastedImages(e.clipboardData.files, e.clipboardData.getData('text/plain')), e));
  ta.addEventListener('drop', e => add(pastedImages(e.dataTransfer.files), e));
  // Dropped Markdown files are left to the browser, which opens them.
  ta.addEventListener('dragover', e => {
    if ([...e.dataTransfer.items].some(i => i.kind === 'file' && IMAGE_TYPES[i.type])) e.preventDefault();
  });
}

const imageLoads = src => new Promise(resolve => {
  const img = new Image();
  img.onload = () => resolve(true);
  img.onerror = () => resolve(false);
  img.src = src;
});

async function addImages(ta, images) {
  if (typeof window.showDirectoryPicker !== 'function') {
    showToast("This browser can't save pasted images");
    return;
  }
  for (const file of images) {
    const blobUrl = URL.createObjectURL(file);
    const readable = await imageLoads(blobUrl);
    URL.revokeObjectURL(blobUrl);
    if (!readable) { showToast("This image can't be read"); continue; }

    let name;
    if (await docFolder()) {
      try {
        name = await saveImage(_docFolder, file);
      } catch (e) {
        _docFolder = _allowed = null; // access withdrawn, or the folder is gone: ask again next time
        throw e;
      }
    } else {
      name = await chooseFolderAndSave(file);
    }
    if (!name) return; // cancelled
    const selected = ta.value.slice(ta.selectionStart, ta.selectionEnd).replace(/[[\]\n]/g, ' ').trim();
    const before = images.indexOf(file) ? '\n' : '';
    frInsert(ta, ta.selectionStart, ta.selectionEnd, `${before}![${selected || 'image'}](${IMAGE_FOLDER}/${name})`);
    showToast(`Saved ${IMAGE_FOLDER}/${name}`);
  }
}

// Writes the image under the first free name and returns that name.
async function saveImage(folder, file) {
  const dir = await folder.getDirectoryHandle(IMAGE_FOLDER, { create: true });
  for (const name of imageNames(file, getFilename())) {
    const taken = await dir.getFileHandle(name).then(() => true, e => {
      if (e.name === 'NotFoundError') return false;
      if (e.name === 'TypeMismatchError') return true; // a folder has this name
      throw e;
    });
    if (taken) continue;
    const handle = await dir.getFileHandle(name, { create: true });
    try {
      const out = await handle.createWritable();
      await out.write(file);
      await out.close();
    } catch (e) {
      await dir.removeEntry(name).catch(() => {});
      throw e;
    }
    return name;
  }
}

// Saves into a folder that was just picked. Chrome doesn't tell which folder that
// is, so check that the document is in it and that the saved image can be loaded
// from next to this page. Returns the image's name, or null for a wrong folder.
async function saveInPicked(folder, file) {
  const has = (dir, name) => dir.getFileHandle(name).then(() => true, () => false);
  if (!await has(folder, getFilename())) return null;
  const hadImages = await folder.getDirectoryHandle(IMAGE_FOLDER).then(() => true, () => false);
  const name = await saveImage(folder, file);
  if (await imageLoads(new URL(`${IMAGE_FOLDER}/${encodeURIComponent(name)}`, location.href).href)) return name;
  // Another folder with a file of the same name: leave it as it was.
  const dir = await folder.getDirectoryHandle(IMAGE_FOLDER);
  await dir.removeEntry(name);
  if (!hadImages) await folder.removeEntry(IMAGE_FOLDER).catch(() => {});
  return null;
}

// Explains what the folder is for before Chrome's own dialogs open. Resolves
// with the saved image's name, or null when cancelled.
function chooseFolderAndSave(file) {
  return new Promise(resolve => {
    const returnFocus = document.activeElement;
    const dialog = document.createElement('div');
    dialog.id = 'md-image-folder';
    makeDialog(dialog, 'Save images next to this document');
    dialog.innerHTML = `
      <div class="qo-box if-box">
        <h2>Save images next to this document</h2>
        <p>Pasted images go into an “${IMAGE_FOLDER}” folder beside <b class="if-doc"></b>. Chrome needs your permission: choose this folder, then allow changes.</p>
        <code class="if-path"></code>
        <p class="if-error" role="alert"></p>
        <div class="if-buttons">
          <button type="button" class="if-cancel">Cancel</button>
          <button type="button" class="if-choose">Choose folder…</button>
        </div>
      </div>`;
    const path = displayPath(new URL('.', location.href).href);
    dialog.querySelector('.if-doc').textContent = getFilename();
    dialog.querySelector('.if-path').textContent = path;
    const error = dialog.querySelector('.if-error');
    const choose = dialog.querySelector('.if-choose');

    const close = result => {
      dialog.remove();
      if (returnFocus && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
      resolve(result);
    };
    // Not while a picked folder is being used: the image may already be saved.
    const cancel = () => { if (!choose.disabled) close(null); };
    choose.addEventListener('click', async () => {
      error.textContent = '';
      choose.disabled = true;
      try {
        const folder = await window.showDirectoryPicker({ id: 'md-images', mode: 'readwrite' });
        const name = await saveInPicked(folder, file);
        if (name) {
          _docFolder = folder;
          close(name);
          return;
        }
        error.textContent = `That isn't the folder ${getFilename()} is in. Nothing was saved there.`;
      } catch (e) {
        // AbortError: Chrome's dialog was cancelled or access not allowed.
        error.textContent = e.name === 'AbortError'
          ? "No folder was chosen. Chrome doesn't allow some folders, such as Downloads itself; a folder inside it works."
          : 'Image not saved: ' + e.message;
      }
      choose.disabled = false;
      choose.focus();
    });
    dialog.querySelector('.if-cancel').addEventListener('click', cancel);
    dialog.addEventListener('keydown', e => {
      e.stopPropagation(); // the page's shortcuts don't apply in here
      if (e.key === 'Escape') { e.preventDefault(); cancel(); }
      else trapTab(e, dialog);
    });
    document.body.append(dialog);
    choose.focus();
  });
}

if (typeof module !== 'undefined' && module.exports) module.exports = { imageNames, pastedImages };
