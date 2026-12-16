import { safeJobUrl } from '../job-capture/job-url.js';

export function countApplicationsToday(localApplications = [], cloudApplications = [], now = new Date()) {
  if (!Array.isArray(localApplications)) throw new Error('Saved application history could not be read.');
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = now.getTime();

  function appliedToday(record, date) {
    if (!record || typeof record !== 'object') return false;
    const time = typeof date === 'number' ? date : Date.parse(date);
    if (!(time >= start && time <= end)) return false;
    const title = String(record.jobTitle || record.title || record.role || '').trim();
    const company = String(record.companyName || record.company || '').trim();
    return Boolean(title || company || safeJobUrl(record.jobLink || record.url));
  }

  return localApplications.filter(record => appliedToday(record, record?.date ?? record?.appliedAt)).length
    + cloudApplications.filter(record => appliedToday(record, record?.createdAt ?? record?.appliedAt)).length;
}
