import { hostMatches } from './job-boards.js';
import { publishedSalary } from './job-posting-details.mjs';

export const normalizeCompanyName = value => typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ').toLowerCase() : '';
export const isJobrightId = value => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
export const jobrightPostingUrl = id => `https://jobright.ai/jobs/info/${id}`;

export function canonicalJobrightPostingUrl(value) {
  const url = value instanceof URL ? value : applicationTarget(value);
  if (!url || !hostMatches(url.hostname, 'jobright.ai')) return '';
  const id = /^\/jobs\/info\/([^/]+)\/?$/.exec(url.pathname)?.[1];
  return isJobrightId(id) ? jobrightPostingUrl(id) : '';
}

export function applicationTarget(value, base) {
  if (typeof value !== 'string' || !value.trim() || value.trimStart().startsWith('#')) return null;
  try {
    const url = new URL(value, base);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch { return null; }
}

const platformDomains = [
  ['Indeed', /(?:^|\.)indeed\.(?:com(?:\.[a-z]{2})?|co\.[a-z]{2}|[a-z]{2}|jobs)$/],
  ['LinkedIn', /(?:^|\.)(?:linkedin\.(?:com|cn)|lnkd\.in)$/],
  ['ZipRecruiter', /(?:^|\.)ziprecruiter\.(?:com(?:\.[a-z]{2})?|co\.[a-z]{2}|[a-z]{2})$/],
];

export function excludedPlatform(url) {
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  return platformDomains.find(([, domain]) => domain.test(host))?.[0] || '';
}

export const isEmployerTarget = url => url && !hostMatches(url.hostname, 'jobright.ai') && !excludedPlatform(url);

export function jobrightFields(details) {
  const section = (heading, entries = []) => {
    const lines = [...new Set(entries.map(value => value.trim()).filter(Boolean))];
    return lines.length ? `${heading}\n${lines.map(line => `• ${line}`).join('\n')}` : '';
  };
  const description = [details.summary, section('Responsibilities', details.responsibilities),
    section('Required qualifications', details.required), section('Preferred qualifications', details.preferred)]
    .filter(Boolean).join('\n\n') || details.description || '';
  return {
    role: details.role, company: details.company, description,
    salary: publishedSalary(details.salary) || null,
    url: details.originalUrl || details.applyUrl || '',
  };
}
