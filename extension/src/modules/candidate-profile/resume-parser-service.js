const parserUrl = 'https://www.speedyapply.com/api/ext/resume';
const retryableStatuses = new Set([502, 503, 504]);
// Leave time for the extension service worker to respond before Chrome's 30-second timeout.
const requestBudgetMs = 27000;
const unavailable = message => Object.assign(Error(message), { code: 'RESUME_PARSER_UNAVAILABLE' });

function retryDelay(response) {
  const after = response.headers?.get('Retry-After')?.trim() || '';
  if (/^\d+$/.test(after)) return Number(after) * 1000;
  const date = Date.parse(after);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 750;
}

export async function parseResumeFile({ base64, fileName }, { browser = chrome, fetch: request = globalThis.fetch } = {}) {
  if (typeof base64 !== 'string' || typeof fileName !== 'string') throw Error('Choose a PDF or DOCX resume.');
  const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  const type = /\.docx$/i.test(fileName) ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf';
  const body = new FormData();
  body.append('resume', new Blob([bytes], { type }), fileName);
  const signal = AbortSignal.timeout(requestBudgetMs);
  const deadline = Date.now() + requestBudgetMs;
  const options = { method: 'POST', body, credentials: 'include', signal,
    headers: { 'X-Ext-Version': browser.runtime.getManifest().version, 'X-Ext-Browser': 'chrome' } };
  try {
    let response = await request(parserUrl, options);
    if (retryableStatuses.has(response.status)) {
      const delay = retryDelay(response);
      if (Date.now() + delay + 1000 < deadline) {
        void response.body?.cancel().catch(() => {});
        await new Promise(resolve => setTimeout(resolve, delay));
        response = await request(parserUrl, options);
      }
    }
    if (!response.ok) {
      if (response.status === 504) throw unavailable('The SpeedyApply resume parser timed out (HTTP 504).');
      if (retryableStatuses.has(response.status)) throw unavailable(`The SpeedyApply resume parser is temporarily unavailable (HTTP ${response.status}).`);
      throw Error(`Resume parsing failed (HTTP ${response.status}).`);
    }
    const profile = await response.json();
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) throw Error('The resume service returned an invalid profile.');
    return profile;
  } catch (error) {
    if (signal.aborted || error?.name === 'TimeoutError') throw unavailable('The SpeedyApply resume parser did not respond in time.');
    if (error instanceof TypeError) throw unavailable('Could not reach the SpeedyApply resume parser. Check your connection.');
    if (error instanceof SyntaxError) throw Error('The resume service returned an invalid profile.');
    throw error;
  }
}
