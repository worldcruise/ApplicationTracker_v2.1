import { createQueueStore } from '../../modules/job-queue/queue-store.mjs';
import { runningPhases } from '../../modules/document-generation/generation-data.mjs';
import { readDocumentDeliverySettings, readDocumentSettings, readResumeParallelTabs } from '../../modules/document-generation/document-settings.mjs';
import { newGenerationSettings } from '../../modules/document-generation/generation-selection.mjs';

export const batchKey = 'resumeBatch:v1';
export const batchActiveJobIds = state => state?.activeJobIds ?? (state?.currentJobId ? [state.currentJobId] : []);

const documentRun = run => !run.kind || run.kind === 'documents';
const running = run => run && (runningPhases.includes(run.phase) || run.phase === 'validating');
const queued = (job, candidateId) => job && job.input.candidateId === candidateId && job.state === 'queued' &&
  !job.needsAction && !job.resume && !job.capturePending && !job.isExample;

function progress(state) {
  const processed = state.completed + state.skipped + (state.failed || 0);
  const active = state.activeJobIds.length;
  return `${processed} of ${state.total} processed${active ? ` · ${active} in progress` : ''}`;
}

export function createResumeBatch({ browser = chrome, jobs = createQueueStore(), generations, managedTabs = false, startDelivery = async () => {}, hasFolderAccess = async () => true } = {}) {
  let work = Promise.resolve();
  let stopping = false;
  const serial = task => { const next = work.catch(() => {}).then(task); work = next; return next; };
  const read = async () => (await browser.storage.local.get(batchKey))[batchKey];
  const save = async state => { await browser.storage.local.set({ [batchKey]: state }); return state; };

  async function advance() {
    let state = await read();
    if (!state?.active || stopping) return state;
    if (!await hasFolderAccess(state.candidateId)) {
      const runs=await generations.list();
      for (const run of runs) if (batchActiveJobIds(state).includes(run.jobId) && running(run)) await generations.stop(run.id);
      return save({...state,active:false,activeJobIds:[],message:'Resume folder access is needed. Grant access in the inspector, then start again.'});
    }
    if (!state.activeJobIds) {
      const {currentJobId, ...previous} = state;
      state = await save({...previous, activeJobIds: currentJobId ? [currentJobId] : [], tabLimit: 1});
    }
    const runs = await generations.list();
    const byJob = new Map(runs.filter(documentRun).map(run => [run.jobId, run]));
    const claimed = new Set(state.activeJobIds);
    const update = async patch => {
      state = {...state, ...patch};
      state.message = progress(state);
      await save(state);
    };
    const release = id => state.activeJobIds.filter(jobId => jobId !== id);
    async function failed(id, message, run = byJob.get(id)) {
      if (running(run)) await generations.stop(run.id);
      await jobs.change(draft => {
        const job = draft.requests.find(job => job.id === id);
        if (job && job.state !== 'cancelled') Object.assign(job, {needsAction: true, error: message});
      });
      if (typeof BroadcastChannel === 'function') {
        const channel = new BroadcastChannel('ai-agent-resume-queue');
        channel.postMessage('changed');
        channel.close();
      }
      await update({activeJobIds: release(id), failed: (state.failed || 0) + 1});
    }

    const unstarted = [];
    for (const id of claimed) {
      const run = byJob.get(id);
      if (!run) {
        // A worker can stop after saving the claim but before creating a run.
        unstarted.push(id);
      } else if (run.phase === 'waiting-login') {
        await failed(id, 'Sign in to the AI provider, then use Resume for this job.');
      } else if (running(run)) {
        if (run.trackingState === 'suspended') {
          await failed(id, 'Tracking paused. Fetch the result again after the queue finishes.');
        } else if (!stopping && run.phase === 'opening' && run.tabId == null && !run.sendIntentAt) {
          try { await generations.open(run.id, true); }
          catch (error) { await failed(id, error.message || 'Could not open the AI tab.'); }
        }
      } else if (run.phase !== 'complete') {
        await failed(id, run.error || 'This job needs action.');
      } else {
        const delivery = run.downloads?.state;
        if (['starting', 'downloading'].includes(delivery) || run.downloads?.tabReset === 'pending') continue;
        if (['failed', 'partial'].includes(delivery)) {
          await failed(id, 'Document delivery needs action.');
          continue;
        }
        if (!delivery || delivery === 'pending') {
          const settings = await readDocumentDeliverySettings(browser, run.documentSettings);
          if (settings.autoDownload) {
            void startDelivery(run.id).catch(() => {});
            continue;
          }
        }
        await update({activeJobIds: release(id), completed: state.completed + 1});
      }
    }
    if (unstarted.length) {
      await update({activeJobIds: state.activeJobIds.filter(id => !unstarted.includes(id)), remaining: [...unstarted, ...state.remaining]});
    }
    if (stopping) return state;
    if (!state.remaining.length) return state.activeJobIds.length ? state : finish(state);
    if (runs.some(run => running(run) && (!documentRun(run) || !claimed.has(run.jobId)))) {
      if (state.activeJobIds.length) return state;
      return save({...state, active: false, message: 'Another AI job is running. Finish it before generating the remaining resumes.'});
    }
    if (!managedTabs && state.activeJobIds.length >= state.tabLimit) return state;

    const rows = new Map((await jobs.read()).requests.map(job => [job.id, job]));
    while (!stopping && state.remaining.length && (managedTabs || state.activeJobIds.length < state.tabLimit)) {
      if (managedTabs && !(await generations.tabCounts(state.provider)).idle) {
        const message = state.activeJobIds.length ? progress(state) : 'Waiting for an idle registered AI tab. Use + in the inspector to open one.';
        return state.message === message ? state : save({ ...state, message });
      }
      const [id, ...remaining] = state.remaining;
      if (!queued(rows.get(id), state.candidateId) || byJob.has(id)) {
        await update({remaining, skipped: state.skipped + 1});
        continue;
      }
      // Record each claim before its tab opens so a restarted worker can find its run.
      await update({remaining, activeJobIds: [...state.activeJobIds, id]});
      if (stopping) {
        await update({remaining: [id, ...remaining], activeJobIds: release(id)});
        return state;
      }
      try {
        const run = await generations.start(id, state.provider, {tabLimit: state.tabLimit});
        if (run && !running(run)) void serial(advance).catch(() => {});
      } catch (error) {
        if (error.code === 'managed-tab-unavailable') {
          return save({ ...state, remaining: [id, ...remaining], activeJobIds: release(id), message: 'Waiting for an idle registered AI tab.' });
        }
        const run = (await generations.list()).findLast(run => documentRun(run) && run.jobId === id);
        await failed(id, error.message || 'Could not start this job.', run);
      }
    }
    return state.activeJobIds.length || state.remaining.length || stopping ? state : finish(state);
  }

  function finish(state) {
    return save({...state, active: false, message: `Finished with ${state.completed} generated${state.failed ? `, ${state.failed} to review` : ''}${state.skipped ? `, ${state.skipped} skipped` : ''}.`});
  }

  return {
    tick: () => serial(advance),
    start: (candidateId, provider) => serial(async () => {
      if ((await read())?.active) throw new Error('Resume generation is already running.');
      if (!await hasFolderAccess(candidateId)) throw new Error('Resume folder access is needed. Grant access in the inspector, then start again.');
      const runs = await generations.list();
      if (runs.some(running)) throw new Error('Finish the current AI jobs before generating all resumes.');
      const selectedProvider = provider === 'deepseek' ? 'deepseek' : 'chatgpt';
      if (managedTabs && !(await generations.tabCounts(selectedProvider)).opened) throw Error('Open an AI tab with + in the inspector before starting a batch.');
      const [rows, limits, documentSettings] = await Promise.all([jobs.read(), readResumeParallelTabs(browser), readDocumentSettings(browser)]);
      const generated = new Set(runs.filter(documentRun).map(run => run.jobId));
      const eligible = rows.requests.filter(job => queued(job, candidateId) && !generated.has(job.id));
      if (!eligible.length) throw new Error('No queued jobs without an existing generation run.');
      for (const job of eligible) newGenerationSettings(job, documentSettings);
      const remaining = eligible.sort((a, b) => (a.sequence || 0) - (b.sequence || 0)).map(job => job.id);
      await save({active: true, candidateId, provider: selectedProvider, tabLimit: limits[selectedProvider], remaining,
        total: remaining.length, completed: 0, skipped: 0, failed: 0, activeJobIds: [], message: 'Starting queued resumes…'});
      return advance();
    }),
    stop: () => {
      stopping = true;
      return serial(async () => {
        try {
          const state = await read();
          return state && await save({...state, active: false, message: ''});
        } finally { stopping = false; }
      });
    },
  };
}
