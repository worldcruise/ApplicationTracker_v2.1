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

function skillList(values) {
  const found = new Map();
  for (const value of values) {
    const skill = tidy(value).replace(/^\s*(?:[•*–-]\s*|and\s+|or\s+)/i, '').replace(/[.;]$/, '').trim();
    if (!skill || skill.length > 180 || /\b(?:preferred|nice to have|not required)\b/i.test(skill)) continue;
    const key = skill.normalize('NFKC').toLowerCase();
    if (!found.has(key)) found.set(key, skill);
    if (found.size === 32) break;
  }
  return [...found.values()];
}

// Optional fields shared by the capture form, the queue and submitted records.
export function capturedJobDetails(value = {}) {
  const fields = {};
  if (typeof value.applicationUrl === 'string') fields.applicationUrl = cleanApplicationUrl(value.applicationUrl);
  if (typeof value.sourceUrl === 'string') fields.sourceUrl = cleanJobUrl(value.sourceUrl);
  if (typeof value.employmentType === 'string') fields.employmentType = tidy(value.employmentType).slice(0, 100);
  if (typeof value.requiredExperience === 'string') fields.requiredExperience = tidy(value.requiredExperience).slice(0, 1500);
  if (typeof value.requiredSkills === 'string' || Array.isArray(value.requiredSkills)) {
    fields.requiredSkills = skillList(Array.isArray(value.requiredSkills) ? value.requiredSkills : value.requiredSkills.split(/\r?\n/));
  }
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
const expertise = /\b(?:(?:proficien\w*|fluen\w*|experience|expertise|knowledge|familiarity|skill(?:ed|s)?)\s+(?:in|with|of|using)|comfortable\s+(?:with|using))\s+(.+)/i;
const timeRequirement = /\b(?:\d{1,2}(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s*(?:[-–—]|to)\s*\d{1,2})?\+?[-\s]*(?:years?|yrs?\.?|months?)\b/i;
const excluded = /\b(?:preferred|nice[- ]to[- ]have|bonus points|a plus|desirable|advantageous|optional)\b/i;
const skillsHeading = /^(?:(?:required|core|technical)\s+)?skills$/i;
const experienceHeading = /^(?:required\s+)?experience(?:\s+requirements)?$/i;
const requiredHeading = /^(?:(?:(?:minimum|basic|required|must[- ]have)\s+)?(?:qualifications|requirements)|what\s+you(?:['’]ll)?\s+(?:bring|need)|what we(?:['’]re| are) looking for|must[- ]haves?)$/i;
const otherHeading = /^(?:preferred(?:\s+(?:qualifications|skills|experience))?|nice[- ]to[- ]haves?|bonus(?:\s+points)?|desired(?:\s+(?:qualifications|skills))?|benefits|responsibilities|about us|about the company|what we offer|what you['’]ll do|equal opportunity|compensation|salary)$/i;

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
  const experience = [], skills = [];
  let section = '', employmentType = '';
  for (const [index, raw] of lines.entries()) {
    let line = raw.slice(0, 800);
    const type = employmentLabel.exec(line);
    if (!employmentType && type) employmentType = employmentTypeLabel(line.slice(type[0].length) || lines[index + 1]);
    const colon = line.indexOf(':');
    const heading = colon < 0 ? line : line.slice(0, colon).trim();
    const nextSection = skillsHeading.test(heading) ? 'skills' : experienceHeading.test(heading) ? 'experience' :
      requiredHeading.test(heading) ? 'required' : otherHeading.test(heading) ? 'other' : '';
    if (nextSection) {
      section = nextSection;
      line = colon < 0 ? '' : line.slice(colon + 1).trim();
      if (!line) continue;
    }
    if (section === 'other' || excluded.test(line)) continue;
    if (section === 'experience' || (timeRequirement.test(line) && (section === 'required' || /\bexperience\b/i.test(line)))) {
      if (line.length <= 350) experience.push(line);
    } else if (/\bno (?:prior |previous |work |professional )?experience (?:is )?(?:required|necessary)\b/i.test(line)) {
      experience.push(line);
    }
    if (section === 'skills') skills.push(...line.split(/[,;|]/));
    else if (section === 'required' || /^(?:minimum|required|must have|proficien\w*|experience with|experience in)\b/i.test(line)) {
      const match = expertise.exec(line);
      if (match && match[1].length <= 200) skills.push(...match[1].split(/[,;|]/));
    }
  }
  return { salary:listedSalary(lines), employmentType,
    requiredExperience:[...new Set(experience)].join('\n').slice(0,1500), requiredSkills:skillList(skills) };
}
