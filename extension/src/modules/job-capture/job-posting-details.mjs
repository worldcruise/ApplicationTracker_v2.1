import { cleanApplicationUrl, cleanJobUrl } from './job-url.js';

const tidy = value => typeof value === 'string' ? value.replace(/[^\S\r\n]+/gu, ' ').trim() : '';
const employmentLabels = new Map([
  ['fulltime', 'Full-time'], ['parttime', 'Part-time'], ['contract', 'Contract'], ['contractor', 'Contract'],
  ['temporary', 'Temporary'], ['temp', 'Temporary'], ['intern', 'Internship'], ['internship', 'Internship'],
  ['freelance', 'Freelance'], ['perdiem', 'Per diem'], ['permanent', 'Permanent'], ['seasonal', 'Seasonal'],
  ['apprentice', 'Apprenticeship'], ['apprenticeship', 'Apprenticeship'], ['volunteer', 'Volunteer'],
  ['other', 'Other'],
]);

export function employmentTypeLabel(value) {
  const values = Array.isArray(value) ? value : [value];
  const labels = values.flatMap(item => tidy(item).split(/[,;/|\n]+|\s+(?:or|and)\s+/i)).map(item =>
    employmentLabels.get(item.toLowerCase().replace(/[\s_-]+/g, ''))).filter(Boolean);
  return [...new Set(labels)].join(', ');
}

// Optional fields shared by the capture form, the queue and submitted records.
export function capturedJobDetails(value = {}) {
  const fields = {};
  if (typeof value.applicationUrl === 'string') fields.applicationUrl = cleanApplicationUrl(value.applicationUrl);
  if (typeof value.sourceUrl === 'string') fields.sourceUrl = cleanJobUrl(value.sourceUrl);
  if (typeof value.employmentType === 'string') fields.employmentType = tidy(value.employmentType).slice(0, 100);
  return fields;
}

const payAmount = /(?:[$€£₹¥]\s*\d|\b(?:USD|CAD|AUD|NZD|GBP|EUR|CHF|INR|SGD|JPY|HKD|CNY|SEK|NOK|DKK|PLN|ZAR|MXN|BRL)\s*\d|\b\d[\d,.]*\s*(?:USD|CAD|AUD|NZD|GBP|EUR|CHF|INR|SGD|JPY|HKD|CNY|SEK|NOK|DKK|PLN|ZAR|MXN|BRL)\b)/i;

export function publishedSalary(value) {
  if (typeof value === 'string') {
    const text = tidy(value).replace(/\s+/g, ' ');
    return payAmount.test(text) && !/\b(?:estimated|estimate|predicted|based on similar jobs|market average)\b/i.test(text) ? text.slice(0, 200) : '';
  }
  const number = amount => (typeof amount === 'number' || (typeof amount === 'string' && /^\d+(?:\.\d+)?$/.test(amount.trim()))) &&
    Number.isFinite(Number(amount)) && Number(amount) > 0 ? Number(amount) : 0;
  const min = number(value?.min);
  const max = number(value?.max);
  const single = number(value?.value);
  if ((!min && !max && !single) || (min && max && min > max)) return '';
  const currency = /^[A-Z]{3}$/i.test(tidy(value.currency)) ? tidy(value.currency).toUpperCase() : '';
  const unit = { hourly:'hour', daily:'day', weekly:'week', monthly:'month', annually:'year', annual:'year', yearly:'year' }[tidy(value.period).toLowerCase()] || tidy(value.period).toLowerCase();
  const period = /^(hour|day|week|month|year)$/.test(unit) ? ` per ${unit}` : '';
  const format = amount => amount.toLocaleString('en-US', { maximumFractionDigits: 4 });
  const amount = min && max && min !== max ? `${format(min)}–${format(max)}` :
    single || min && max ? format(single || min) : min ? `from ${format(min)}` : `up to ${format(max)}`;
  return `${currency ? currency + ' ' : ''}${amount}${period}`;
}

const payLabel = /^(?:(?:base|annual|hourly|listed|starting|expected|total|target|posted)\s+)?(?:salary(?:\s+range)?|pay(?:\s+range|\s+rate)?|compensation(?:\s+range)?|remuneration)\b\s*[:–—-]?\s*/i;
const employmentLabel = /^(?:job\s*type|employment(?:\s*type)?|time\s*type|job\s*commitment|position\s*type)\s*[:–—-]?\s*/i;

function listedSalary(lines) {
  for (const [index, line] of lines.entries()) {
    const label = payLabel.exec(line);
    const text = label ? line.slice(label[0].length) || lines[index + 1] || '' : line;
    if (!payAmount.test(text) || !label && !/\b(?:salary|compensation|pay range|hourly pay|base pay|per (?:hour|year)|\/yr)\b/i.test(text)) continue;
    const salary = publishedSalary(text);
    if (salary) return salary;
  }
  return '';
}

export function jobDetailsFromDescription(description) {
  const lines = tidy(description).split(/\r?\n/).map(line => line.replace(/^\s*[-*•]\s*/, '').trim()).filter(Boolean);
  for (const [index, raw] of lines.entries()) {
    const line = raw.slice(0, 800);
    const type = employmentLabel.exec(line);
    if (!type) continue;
    const employmentType = employmentTypeLabel(line.slice(type[0].length) || lines[index + 1]);
    if (employmentType) return { salary:listedSalary(lines), employmentType };
  }
  return { salary:listedSalary(lines), employmentType:'' };
}
