import assert from 'node:assert/strict';
import test from 'node:test';
import { createResumeBatch } from '#runtime/ai-apply/src/resume-batch.mjs';
import { DOCUMENT_SETTINGS_KEY, RESUME_PARALLEL_TABS_KEY } from '#runtime/ai-apply/src/document-settings.mjs';
import { memoryStorage } from './helpers/dock-records-fixture.mjs';

test('a restarted resume batch respects the tab limit and starts each eligible job once', async () => {
  const requests = [
    { id: 'later', sequence: 2, state: 'queued', input: { candidateId: 'candidate' } },
    { id: 'first', sequence: 1, state: 'queued', input: { candidateId: 'candidate' } },
    { id: 'example', state: 'queued', isExample: true, input: { candidateId: 'candidate' } },
  ];
  const browser = { storage: { local: memoryStorage({
    [RESUME_PARALLEL_TABS_KEY]: { chatgpt: 1 },
    [DOCUMENT_SETTINGS_KEY]: { autoDownload: false },
  }) } };
  const runs = [];
  const generations = {
    list: async () => structuredClone(runs),
    async start(jobId, provider, { tabLimit }) {
      assert.equal(tabLimit, 1);
      assert.equal(provider, 'chatgpt');
      const run = { id: `run-${jobId}`, jobId, phase: 'generating' };
      runs.push(run);
      return run;
    },
  };
  const dependencies = { browser, jobs: { read: async () => ({ requests }) }, generations };
  const started = await createResumeBatch(dependencies).start('candidate', 'chatgpt');
  assert.deepEqual(started.activeJobIds, ['first']);
  assert.deepEqual(started.remaining, ['later']);

  const restarted = createResumeBatch(dependencies);
  assert.deepEqual((await restarted.tick()).activeJobIds, ['first']);
  runs[0].phase = 'complete';
  assert.deepEqual((await restarted.tick()).activeJobIds, ['later']);
  runs[1].phase = 'complete';
  const finished = await restarted.tick();
  assert.equal(finished.completed, 2);
  assert.equal(finished.active, false);
  assert.deepEqual(runs.map(run => run.jobId), ['first', 'later']);
});

test('a DeepSeek batch opens three tabs by default and starts another job when a tab frees up', async () => {
  const requests = ['first', 'second', 'third', 'fourth'].map((id, sequence) => ({
    id, sequence, state: 'queued', input: { candidateId: 'candidate' },
  }));
  const browser = { storage: { local: memoryStorage({ [DOCUMENT_SETTINGS_KEY]: { autoDownload: false } }) } };
  const runs = [];
  const generations = {
    list: async () => structuredClone(runs),
    async start(jobId, provider, { tabLimit }) {
      assert.equal(provider, 'deepseek');
      assert.equal(tabLimit, 3);
      const run = { id: `run-${jobId}`, jobId, phase: 'generating' };
      runs.push(run);
      return run;
    },
  };
  const batch = createResumeBatch({ browser, jobs: { read: async () => ({ requests }) }, generations });
  const started = await batch.start('candidate', 'deepseek');
  assert.deepEqual(started.activeJobIds, ['first', 'second', 'third']);
  assert.deepEqual(started.remaining, ['fourth']);
  runs[1].phase = 'complete';
  const next = await batch.tick();
  assert.deepEqual(next.activeJobIds, ['first', 'third', 'fourth']);
  assert.equal(next.completed, 1);
  assert.deepEqual(runs.map(run => run.jobId), ['first', 'second', 'third', 'fourth']);
});

test('a batch stops and leaves remaining jobs queued when folder access is revoked', async () => {
  const requests = ['first', 'second'].map((id, sequence) => ({ id, sequence, state: 'queued', input: { candidateId: 'candidate' } }));
  const browser = { storage: { local: memoryStorage({ [RESUME_PARALLEL_TABS_KEY]: { chatgpt: 1 }, [DOCUMENT_SETTINGS_KEY]: { autoDownload: false } }) } };
  const runs = [];
  let granted = true;
  const stopped = [];
  const generations = {
    list: async () => structuredClone(runs),
    async start(jobId) { const run = { id: `run-${jobId}`, jobId, phase: 'generating' }; runs.push(run); return run; },
    async stop(id) { stopped.push(id); runs.find(run => run.id === id).phase = 'stopped'; },
  };
  const batch = createResumeBatch({ browser, jobs: { read: async () => ({ requests }) }, generations, hasFolderAccess: async () => granted });
  await batch.start('candidate', 'chatgpt');
  granted = false;
  const state = await batch.tick();
  assert.equal(state.active, false);
  assert.deepEqual(state.remaining, ['second']);
  assert.deepEqual(stopped, ['run-first']);
  assert.match(state.message, /Grant access/);
});
