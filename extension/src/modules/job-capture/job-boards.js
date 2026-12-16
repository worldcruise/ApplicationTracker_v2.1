export const JOB_BOARDS = [
  { id: 'linkedin', name: 'LinkedIn', url: 'https://www.linkedin.com/jobs/', domains: ['linkedin.com'],
    searchPath: /^\/jobs(?:\/(?:search|search-results|collections)(?:\/[^/]+)?)?\/?$/i },
  { id: 'hiringcafe', name: 'HiringCafe', url: 'https://hiringcafe.com/', domains: ['hiring.cafe', 'hiringcafe.com'],
    searchPath: /^\/(?:search\/?|jobs\/?)?$/i },
  { id: 'jobright', name: 'Jobright AI', url: 'https://jobright.ai/jobs/recommend', domains: ['jobright.ai'],
    searchPath: /^\/jobs\/(?:recommend|search|liked|explore)\/?$/i },
];

export function hostMatches(hostname, domain) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return host === domain || host.endsWith(`.${domain}`);
}

export function boardUrl(board, value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password &&
        board.domains.some(domain => hostMatches(url.hostname, domain))) return url.href;
  } catch { /* An unset or invalid preference uses the board's default. */ }
  return '';
}

export const boardUrlKey = id => `browse-jobs:url:${id}`;
export const boardSearchesKey = id => `browse-jobs:recent:${id}`;

export function boardSearchUrl(board, value) {
  const safe = boardUrl(board, value);
  if (!safe) return '';
  const url = new URL(safe);
  if (!board.searchPath.test(url.pathname)) return '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^(?:utm_.+|trk|trackingId|refId|currentJobId|imp_id|jobId|job_id)$/i.test(key) ||
        board.id === 'hiringcafe' && key === 'job') url.searchParams.delete(key);
  }
  if (url.hostname === 'hiring.cafe') url.hostname = 'hiringcafe.com';
  url.searchParams.sort();
  return url.href;
}

const recentUrl = (board, value) => boardSearchUrl(board, value) || boardUrl(board, value);

export async function readBoardSearches(browser, board) {
  const urlKey = boardUrlKey(board.id), recentKey = boardSearchesKey(board.id);
  const saved = await browser.storage.local.get([urlKey, recentKey]);
  const url = boardUrl(board, saved[urlKey]) || board.url;
  const previous = Array.isArray(saved[recentKey]) ? saved[recentKey] : [];
  const searches = [...new Set([...previous, url, board.url].map(value => recentUrl(board, value)).filter(Boolean))];
  return { url, searches };
}

export async function saveBoardSearch(browser, board, value, { preferred = false } = {}) {
  const recent = recentUrl(board, value);
  if (!recent) throw Error(`Enter an HTTPS URL on ${board.name}.`);
  const key = boardSearchesKey(board.id);
  async function save() {
    const { url, searches } = await readBoardSearches(browser, board);
    const next = [recent, ...searches.filter(value => value !== recent)];
    const updates = { [key]: next };
    if (preferred) updates[boardUrlKey(board.id)] = boardUrl(board, value);
    if (preferred || searches[0] !== recent) await browser.storage.local.set(updates);
    return { url: preferred ? updates[boardUrlKey(board.id)] : url, searches: next };
  }
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(key, save) : save();
}

export async function readBoardUrls(browser = globalThis.chrome) {
  const saved = await browser.storage.local.get(JOB_BOARDS.map(board => boardUrlKey(board.id)));
  return Object.fromEntries(JOB_BOARDS.map(board => [board.id, boardUrl(board, saved[boardUrlKey(board.id)]) || board.url]));
}
