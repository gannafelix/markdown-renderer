/* global viewerSettings, saveSetting */
// Sidebar tabs: Contents (the table of contents, built by editor.js) and Files
// (the folder around the open document).
'use strict';

// The tab the reader chose. Contents is not offered for documents too short to
// have one, so the tab on screen can differ; see updateSidebarTabs().
let _sidebarTab = 'contents';

function buildSidebarHTML() {
  const tab = (key, label) =>
    `<button type="button" role="tab" class="side-tab" id="md-tab-${key}" data-tab="${key}" aria-controls="md-panel-${key}">${label}</button>`;
  return `
          <div id="md-side-tabs" role="tablist" aria-label="Sidebar">${tab('contents', 'Contents')}${tab('files', 'Files')}</div>
          <div id="md-panel-contents" class="side-panel" role="tabpanel" aria-labelledby="md-tab-contents"></div>
          <div id="md-panel-files" class="side-panel" role="tabpanel" aria-labelledby="md-tab-files" hidden>
            <p class="side-empty">No files to show yet.</p>
          </div>`;
}

function setupSidebar() {
  _sidebarTab = viewerSettings.sidebarTab;
  const list = document.getElementById('md-side-tabs');
  list.addEventListener('click', e => {
    const tab = e.target.closest('.side-tab');
    if (tab) chooseSidebarTab(tab.dataset.tab);
  });
  list.addEventListener('keydown', e => {
    const tabs = [...list.querySelectorAll('.side-tab:not([hidden])')];
    const i = tabs.indexOf(document.activeElement);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (i === -1 || to === undefined) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    chooseSidebarTab(next.dataset.tab);
    next.focus();
  });
}

function chooseSidebarTab(key) {
  if (key === _sidebarTab) return;
  _sidebarTab = key;
  saveSetting('sidebarTab', key);
  updateSidebarTabs();
}

// Shows the chosen tab. Called after every table of contents rebuild too, since
// editing can add the first headings or remove the last ones.
function updateSidebarTabs() {
  const hasContents = !!document.getElementById('md-toc');
  const shown = hasContents ? _sidebarTab : 'files';
  document.querySelectorAll('#md-side-tabs .side-tab').forEach(tab => {
    const key = tab.dataset.tab;
    const on = key === shown;
    tab.hidden = key === 'contents' && !hasContents;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    document.getElementById('md-panel-' + key).hidden = !on;
  });
}
