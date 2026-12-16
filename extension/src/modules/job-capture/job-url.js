export function safeJobUrl(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function cleanJobUrl(value, base) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value, base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.+|trk|trackingId|refId|referral|source)$/i.test(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch { return ''; }
}

export function cleanApplicationUrl(value, base) {
  if (typeof value !== 'string' || !value.trim() || value.trimStart().startsWith('#')) return '';
  try {
    let url = new URL(value, base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    if (/(^|\.)linkedin\.com$/i.test(url.hostname) && /^\/safety\/go\/?$/.test(url.pathname)) {
      url = new URL(url.searchParams.get('url'));
    }
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}
