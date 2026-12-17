import { cleanJobUrl } from './job-extraction-core.mjs';
import { normalizeProfile } from '../resume-studio/resume-data.mjs';
import {structuredSalary,validateSalary,salaryDisplay} from './salary-data.mjs';

export const isHiringCafe = value => { try { return /(^|\.)(hiring\.cafe|hiringcafe\.com)$/i.test(new URL(value).hostname); } catch { return false; } };
const plain = value => String(value || '').replace(/\s+/gu, ' ').trim();
const webUrl = value => { const url = cleanJobUrl(value); try { return url && !/^(?:localhost|127\.|\[::1\])/.test(new URL(url).hostname) ? url : ''; } catch { return ''; } };
const exactKeys = (object, keys) => object && !Array.isArray(object) && typeof object === 'object' && Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));

export function applicationJobEvidence(input) {
  const raw = input.job, source = webUrl(raw.url);
  return { ...input, job: { ...raw, cleanupEvidence: {
    applyUrls: [...new Set([...(raw.cleanupEvidence?.applyUrls || []), source].map(webUrl).filter(url => url && !isHiringCafe(url)))],
    context: String(raw.cleanupEvidence?.context || '').slice(0, 25000)
  } } };
}

export function cleanupInput(input, evidence = {}) {
  if (!input?.candidateId) throw new Error('Create your profile in Settings first.');
  const sourceUrl = webUrl(input.job.url);
  if (!sourceUrl) throw new Error('The source job URL is invalid.');
  const urls = [...new Set([...(evidence.applyUrls || []), ...(isHiringCafe(sourceUrl) ? [] : [sourceUrl])].map(webUrl).filter(Boolean))].slice(0, 20);
  if (!urls.length || isHiringCafe(sourceUrl) && urls.every(isHiringCafe)) throw new Error('The employer Apply link could not be identified. Open Apply directly or enter its destination manually.');
  const copy = structuredClone(input); copy.profile = normalizeProfile(copy.profile);
  copy.job.company = String(copy.job.company || '').slice(0, 180); copy.job.role = String(copy.job.role || '').slice(0, 220);
  copy.job.description = String(copy.job.description || '').slice(0, 100000); copy.job.url = sourceUrl;
  copy.job.cleanupEvidence = { applyUrls: urls.filter(url => !isHiringCafe(sourceUrl) || !isHiringCafe(url)),
    context: String(evidence.context || '').slice(0, 25000) };
  return copy;
}

export function validateJobFields(fields, input, { allowMissingUrl = false,allowUnknownUrl=false,allowMissingSalary=false } = {}) {
  const salary = fields?.salary;
  if (!exactKeys(fields,['company','title','applyUrl','description','salary']) || !structuredSalary(salary)&&!exactKeys(salary,['value','source','evidence','basis'])) throw new Error('The cleaned job JSON has an unsupported shape.');
  for (const [key,max] of [['company',180],['title',220],['description',100000]]) if (typeof fields[key] !== 'string' || fields[key].length > max) throw new Error(`AI cleanup did not provide a valid ${key}.`);
  const url = webUrl(fields.applyUrl);
  const missing = allowMissingUrl && fields.applyUrl === '';
  if (!missing && !url) throw new Error('Use a valid HTTP or HTTPS application URL.');
  if(structuredSalary(salary)){
    validateSalary(salary);
    const quote=plain(salary.sourceText);
    const display=salaryDisplay(salary),salarySource=quote?'listed':display?'estimated':'unknown';
    return {company:fields.company.trim(),role:fields.title.trim(),url,description:fields.description.trim(),
      salary:display,salaryDetails:structuredClone(salary),salarySource,salaryEvidence:salary.sourceText,
      salaryBasis:salarySource==='estimated'?'AI estimate; not listed by the employer.':'',
      provenance:{company:fields.company.trim()?{kind:'ai',source:'AI-cleaned listing'}:{kind:'missing'},role:fields.title.trim()?{kind:'ai',source:'AI-cleaned listing'}:{kind:'missing'}}};
  }
  const unknown=allowMissingSalary&&salary.source==='unknown'&&salary.value===''&&salary.evidence===''&&salary.basis==='';
  if (!unknown&&(typeof salary.value !== 'string' || !salary.value.trim() || salary.value.length > 250 || !/\d/.test(salary.value) || !['listed','estimated'].includes(salary.source) || typeof salary.evidence !== 'string' || salary.evidence.length > 500 || typeof salary.basis !== 'string' || salary.basis.length > 1000)) throw new Error('The salary must contain numeric pay and identify whether it is listed or estimated.');
  return { company:fields.company.trim(),role:fields.title.trim(),url,description:fields.description.trim(),
    salary:salary.value.trim(),salarySource:salary.source,salaryBasis:salary.source === 'estimated' ? salary.basis.trim() : '',
    salaryEvidence:salary.source === 'listed' ? salary.evidence.trim() : '',
    provenance:{company:fields.company.trim()?{kind:'ai',source:'AI-cleaned listing'}:{kind:'missing'},role:fields.title.trim()?{kind:'ai',source:'AI-cleaned listing'}:{kind:'missing'}} };
}
