// Captures the real extension in headless Chrome -> _build/raw/*.png.
// Chrome runs with its own temporary profile; the demo documents are copied to a
// temporary folder named "docs", with a few extra files to fill the Files tab.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BUILD = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(BUILD, '../..');
const RAW = path.join(BUILD, 'raw');
const EXTRA = {
  'README.md': 'Start with the [[webhook-guide]] and the [[payments-api]].',
  'changelog.md': '- Each environment now has its own **signing secret**.',
  'guides/getting-started.md': 'Copy the signing secret from the dashboard and keep it out of your code.',
  'guides/refunds.md': 'Refunds are sent as events.',
  'guides/testing.md': 'The test environment uses a fixed signing secret, `whsec_test`.',
  'runbooks/failover.md': 'Switch the region first.',
  'runbooks/on-call.md': 'If a signing secret leaks, rotate it at once.\n\nOld and new signing secrets both work for 24 hours.',
};

fs.mkdirSync(RAW, { recursive: true });
const tmp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'mv-shots-'));
const docs = path.join(tmp, 'docs');
fs.cpSync(path.join(BUILD, 'docs'), docs, { recursive: true });
for (const [f, text] of Object.entries(EXTRA)) {
  fs.mkdirSync(path.dirname(path.join(docs, f)), { recursive: true });
  fs.writeFileSync(path.join(docs, f), '# ' + path.basename(f, '.md') + '\n\n' + text + '\n');
}

const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-pipe',
  '--enable-unsafe-extension-debugging', '--no-first-run', '--hide-scrollbars',
  '--disable-lcd-text', '--user-data-dir=' + path.join(tmp, 'profile')],
{ stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const closed = new Promise(r => chrome.on('exit', r));

// ── DevTools protocol over the pipe ──────────────────────────────────────────
let nextId = 0, buffer = '';
const pending = new Map();
let world = null; // the content scripts' execution context
chrome.stdio[4].on('data', chunk => {
  buffer += chunk;
  let end;
  while ((end = buffer.indexOf('\0')) >= 0) {
    const m = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    if (m.id) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(new Error(m.error.message)); else resolve(m.result);
    } else if (m.method === 'Runtime.executionContextsCleared') {
      world = null;
    } else if (m.method === 'Runtime.executionContextCreated' && m.params.context.auxData?.type === 'isolated') {
      world = m.params.context.id;
    }
  }
});
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  pending.set(++nextId, { resolve, reject });
  chrome.stdio[3].write(JSON.stringify({ id: nextId, method, params, sessionId }) + '\0');
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

try {
  const { id: extension } = await send('Extensions.loadUnpacked', { path: REPO });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  await page('Runtime.enable');
  await page('Page.enable');

  // Runs in the content scripts' world, or with `null` in the page itself.
  const run = async (expression, contextId = world) => {
    const r = await page('Runtime.evaluate', { expression, contextId: contextId ?? undefined, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(expression + ': ' + r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  const waitFor = async (condition, inWorld = true) => {
    for (let i = 0; i < 200; i++) {
      if ((world || !inWorld) && await run(condition, inWorld ? world : null).catch(() => false)) return;
      await sleep(50);
    }
    throw new Error('Timed out waiting for: ' + condition);
  };
  const resize = (width, height) =>
    page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const open = async name => {
    world = null;
    await page('Page.navigate', { url: pathToFileURL(path.join(docs, name)).href });
    await waitFor(`document.readyState === 'complete' && !!document.getElementById('md-content')`);
    await run(`document.getElementById('md-content').scrollTop = 0`); // it remembers its place
  };
  const save = async name => {
    await sleep(600); // fonts and transitions
    const { data } = await page('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(RAW, name), Buffer.from(data, 'base64'));
    console.log('  ' + name);
  };
  const theme = async t => {
    // The extension writes its default just after installing; don't get overwritten.
    await waitFor(`chrome.storage.local.get('theme').then(d => !!d.theme)`);
    await run(`chrome.storage.local.set({ theme: '${t}' })`);
  };
  const scrollTo = text => run(`(() => {
    const c = document.getElementById('md-content');
    const h = [...c.querySelectorAll('h2')].find(x => x.textContent.startsWith('${text}'));
    c.scrollTop += h.getBoundingClientRect().top - c.getBoundingClientRect().top - 12;
  })()`);

  await resize(1152, 640);
  await open('payments-api.md');
  await theme('dark');
  await open('payments-api.md');
  await save('view-dark.png');
  await scrollTo('Endpoints');
  await save('theme-dark.png');

  await open('architecture.md');
  await waitFor(`document.querySelectorAll('.mermaid-wrap svg').length === 2 && !!document.querySelector('.math-block .katex')`);
  await save('diagram-dark.png');
  await run(`startPresentation()`);
  await waitFor(`!!document.querySelector('.pr-slide svg')`);
  await save('present-dark.png');

  await resize(680, 540);
  await open('payments-api.md');
  await save('marquee-app.png');

  await resize(1152, 640);
  await theme('light');
  await open('release-2.4.md');
  await run(`document.querySelector('.mode-btn[data-mode="split"]').click()`);
  await save('split-light.png');

  await open('webhook-guide.md');
  await run(`document.getElementById('md-tab-files').click()`);
  await waitFor(`!!document.querySelector('#md-files button')`);
  await run(`[...document.querySelectorAll('#md-files button')].find(b => b.textContent === 'guides').click()`);
  await waitFor(`!!document.querySelector('#md-files ul ul a')`);
  await run(`openFileSearch()`);
  await page('Input.insertText', { text: 'signing secret' });
  await waitFor(`/ in \\d+ files/.test(document.querySelector('#md-file-search .qo-status').textContent)`);
  await save('search-light.png');

  // The popup, opened as a page: say the current tab is a Markdown file.
  await theme('dark');
  await page('Page.addScriptToEvaluateOnNewDocument', {
    source: `if (location.protocol === 'chrome-extension:')
      chrome.tabs.query = (q, cb) => cb([{ id: 1, url: 'file:///C:/docs/payments-api.md' }]);`,
  });
  await resize(300, 800);
  await page('Page.navigate', { url: `chrome-extension://${extension}/popup.html` });
  await waitFor(`document.documentElement.dataset.theme === 'dark'`, false);
  await resize(300, await run('Math.ceil(document.body.getBoundingClientRect().height)', null));
  await save('popup-dark.png');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await send('Browser.close').catch(() => {});
  await Promise.race([closed, sleep(5000)]);
  chrome.kill();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
