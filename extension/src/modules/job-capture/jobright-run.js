import { jobrightFields, normalizeCompanyName } from './jobright-job.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function runJobright({ page, lookup, save, resolve, open, notify, signal, pause = delay }) {
  const visited = new Set(), companies = new Set();
  const totals = { reviewed: 0, saved: 0, removed: 0, attention: 0 };
  const report = (message, tone = 'info') => notify({ message, tone, totals: { ...totals } });
  const track = (id, action) => {
    signal.throwIfAborted();
    return page('track', { id, action });
  };

  async function remove(id, message) {
    report(message);
    await track(id, 'remove');
    totals.removed++;
  }

  async function process({ id, company }) {
    let saved = false, openError;
    try {
      const key = normalizeCompanyName(company);
      if (!key) throw Error('Jobright did not provide a company name.');
      const identity = { jobId: id, company };
      const existing = companies.has(key) ? { status: 'duplicate' } : await lookup(identity);
      if (existing.status === 'duplicate') return await remove(id, `${company} already exists.`);
      if (existing.status === 'saved') {
        saved = true;
        companies.add(key);
        await track(id, 'applied');
        report(`${company} marked as applied on Jobright.`, 'success');
        return;
      }
      if (existing.status !== 'new') throw Error('The duplicate check did not return a result.');

      signal.throwIfAborted();
      const fields = jobrightFields(await page('details', { id }));
      if (normalizeCompanyName(fields.company) !== key) throw Error('The company did not match the selected job.');
      const validated = await resolve(fields.url, signal);
      if (validated.platform) return await remove(id, `${company} skipped — application redirects to ${validated.platform}.`);
      if (!fields.role || !fields.description.trim()) throw Error('Jobright did not provide a job title and description.');

      signal.throwIfAborted();
      const result = await save({ ...fields, ...identity, url: validated.url });
      if (result.status === 'duplicate') return await remove(id, `${company} already exists.`);
      if (!result.id || !['saved', 'created'].includes(result.status)) throw Error('The queue save could not be confirmed.');
      saved = true;
      companies.add(key);
      if (result.status === 'created') {
        totals.saved++;
        signal.throwIfAborted();
        try { await open?.(validated.url); } catch (error) { openError = error; }
      }
      await track(id, 'applied');
      report(`${company} saved to Job Queues and marked as applied on Jobright.`, 'success');
      if (openError) report(`${company} — the application tab could not open. ${openError.message}`, 'warning');
    } catch (error) {
      if (signal.aborted) return;
      if (error?.code === 'CANDIDATE_REQUIRED') throw error;
      totals.attention++;
      report(saved ? `${company} is saved. Jobright status needs attention. ${error.message}` :
        `${company || 'Jobright listing'} — ${error.message}`, 'warning');
    }
  }

  signal.throwIfAborted();
  let list = await page('start'), idle = 0;
  while (!signal.aborted) {
    const next = list.rows.find(row => !visited.has(row.id));
    if (next) {
      visited.add(next.id);
      totals.reviewed++;
      idle = 0;
      await process(next);
    } else {
      const { moved, loading } = await page('advance');
      idle = moved ? 0 : idle + 1;
      if (idle >= (loading ? 25 : 10)) break;
      await pause(600);
    }
    if (!signal.aborted) list = await page('list');
  }
  if (!totals.reviewed && !signal.aborted) throw Error('No job cards were found. Open a Jobright list or Explore chat with results.');
  return totals;
}
