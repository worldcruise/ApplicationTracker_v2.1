export async function openDockStudioPreview({ browser, candidates, drafts, preview, windowId }) {
  if (!Number.isSafeInteger(windowId) || windowId < 0) throw new Error('Open Resume Studio in a regular Chrome window.');
  if ((await browser.windows.get(windowId)).type !== 'normal') throw new Error('Open Resume Studio in a regular Chrome window.');
  const identity = String(windowId);
  const candidate = await candidates.bootstrap();
  const candidateId = candidate?.document.candidate.id ?? null;
  const saved = await drafts.read(candidateId);
  const state = await preview.get(identity);
  if (state.draftId !== saved.draft.id || state.candidateId !== candidateId) {
    await preview.invalidate(identity, { generation: crypto.randomUUID(), draftId: saved.draft.id, candidateId });
  }
  return preview.open(identity);
}
