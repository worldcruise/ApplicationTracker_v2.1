import { studioStorage } from '../../platform/chrome/storage.js';
import { createQueueDirectoryStore } from './queue-export-folder.js';
import { DEFAULT_EXPORT_ROOT_KEY, saveDefaultExportRoot } from './default-export-root.js';
import { readDocumentExportFolder } from './document-export-directory.js';

export function mountExportFolderConnection(bars, { storage = studioStorage, directories = createQueueDirectoryStore() } = {}) {
  const doc = bars[0].ownerDocument, view = doc.defaultView;
  const displays = bars.map(bar => {
    bar.innerHTML = `<div class="export-folder-details">
      <span class="export-folder-indicator" role="img" aria-label="Checking folder access"></span>
      <span class="export-folder-path"></span>
      <p class="export-folder-feedback" role="status" hidden></p>
    </div>
    <button class="export-folder-grant" type="button" disabled>Grant access</button>`;
    return {
      bar,
      indicator: bar.querySelector('.export-folder-indicator'),
      path: bar.querySelector('.export-folder-path'),
      feedback: bar.querySelector('.export-folder-feedback'),
      button: bar.querySelector('.export-folder-grant'),
    };
  });
  let candidateId = null, folder = null, error = '', granting = false, closed = false, revision = 0;
  let configurationVersion = 0;

  function render() {
    const connected = folder?.permission === 'granted';
    const checking = !folder && !error;
    const state = connected ? 'connected' : checking ? 'checking' : 'disconnected';
    const label = connected ? 'Connected' : checking ? 'Checking folder access' : 'Not connected';
    const location = folder?.path || folder?.root?.name || folder?.preference || folder?.configured?.name || '';
    for (const { bar, indicator, path, feedback, button } of displays) {
      bar.dataset.state = state;
      indicator.setAttribute('aria-label', label);
      if (path.textContent !== location) path.textContent = location;
      path.title = location;
      if (feedback.textContent !== error) feedback.textContent = error;
      feedback.hidden = !error;
      button.disabled = !folder || granting || connected;
      button.setAttribute('aria-busy', String(granting));
    }
  }

  async function refresh() {
    if (closed) return;
    const current = ++revision;
    let selection;
    try {
      selection = await readDocumentExportFolder(candidateId, { storage, directories });
      const permission = await selection.root?.handle?.queryPermission?.({ mode: 'readwrite' });
      if (closed || current !== revision) return;
      folder = { ...selection, permission };
      if (permission === 'granted') error = '';
    } catch {
      if (closed || current !== revision) return;
      folder = selection ?? null;
      error = 'Could not check the resume folder.';
    }
    render();
  }

  async function grant() {
    if (closed || granting || !folder || folder.permission === 'granted') return;
    const candidate = candidateId, configuration = configurationVersion;
    const { root, preference, configured, path, permission } = folder;
    granting = true;
    error = '';
    render();
    try {
      if (permission === 'prompt' && root?.handle?.requestPermission) {
        // Ask from the click using the loaded handle to preserve user activation.
        const requested = await root.handle.requestPermission({ mode: 'readwrite' });
        if (requested !== 'granted') throw Error('Folder access was declined.');
      } else {
        const override = candidate && preference && (root ? root.candidateId === candidate : preference !== configured?.name);
        if (typeof view.showDirectoryPicker !== 'function') throw Error('Open Settings → Other to choose the resume folder.');
        const handle = await view.showDirectoryPicker({ id: override ? 'candidate-export-root' : 'default-export-root', mode: 'readwrite' });
        if (closed || configuration !== configurationVersion) return;
        if (override) {
          if (handle.name !== preference) throw Error(`Choose the ${preference} folder selected for this profile.`);
          const record = { id: crypto.randomUUID(), candidateId: candidate, preference, name: handle.name, handle };
          if (path && root?.handle && await handle.isSameEntry?.(root.handle).catch(() => false)) record.path = path;
          if (closed || configuration !== configurationVersion) return;
          await directories.bind(record);
        } else {
          await saveDefaultExportRoot(handle, storage, directories);
        }
      }
    } catch (reason) {
      if (!closed && configuration === configurationVersion && reason?.name !== 'AbortError') error = reason?.message || 'Could not get folder access.';
    } finally {
      granting = false;
      if (!closed) {
        render();
        await refresh();
      }
    }
  }

  function resetFolder() {
    configurationVersion++;
    folder = null;
    error = '';
    render();
    void refresh();
  }

  function storageChanged(changes) {
    if (changes[DEFAULT_EXPORT_ROOT_KEY] || candidateId && changes[`autofill-profile:${candidateId}`]) resetFolder();
  }

  for (const { button } of displays) button.addEventListener('click', grant);
  storage.onChanged.addListener(storageChanged);
  view.addEventListener('focus', refresh);
  doc.addEventListener('visibilitychange', refresh);
  void refresh();
  return {
    refresh,
    setCandidate(id) {
      if (id === candidateId) return;
      candidateId = id;
      resetFolder();
    },
    close() {
      closed = true;
      for (const { button } of displays) button.removeEventListener('click', grant);
      storage.onChanged.removeListener(storageChanged);
      view.removeEventListener('focus', refresh);
      doc.removeEventListener('visibilitychange', refresh);
    },
  };
}
