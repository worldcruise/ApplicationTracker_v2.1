import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { extractJobFromEvidence } from '#runtime/ai-apply/src/job-extraction-core.mjs';
import { createJobExtractionService } from '#runtime/ai-apply/src/job-extraction-service.mjs';
import { collectJobEvidence } from '#runtime/ai-apply/src/job-page-evidence.mjs';
import { jobSiteAdapters } from '#runtime/ai-apply/src/job-site-adapters.mjs';

function fixture(t, url, html) {
  const page = new Window({ url, settings: { disableJavaScriptEvaluation: true } });
  page.HTMLElement.prototype.getClientRects = () => [{}];
  page.document.body.innerHTML = html;
  t.after(() => page.happyDOM.abort());
  const runScript = (func, args) => {
    // Chrome injects the function without its module scope.
    const run = new Function('document', 'location', 'args', 'return (' + func.toString() + ')(...args)');
    return run(page.document, page.location, args);
  };
  return { document: page.document, runScript, read: () => extractJobFromEvidence(runScript(collectJobEvidence, [jobSiteAdapters])) };
}

test('Jobright prefers Original Job Post to a generic Apply link', t => {
  const url = 'https://jobright.ai/jobs/info/1234';
  const result = fixture(t, url, `
    <main>
      <h1>Systems Engineer</h1>
      <span class="index_company-name__fixture">Example Engineering</span>
      <div class="job-description">Design reliable services and support the deployment and operation of distributed systems.</div>
      <a href="https://jobright.ai/apply/1234">Apply</a>
      <a href="https://employer.test/job/1234?source=jobright"><span>Original Job Post</span></a>
    </main>`).read();
  assert.equal(result.fields.url, 'https://employer.test/job/1234?source=jobright');
  assert.equal(result.fields.applicationUrl, 'https://employer.test/job/1234?source=jobright');
});

test('JobPosting JSON-LD supplies all seven job fields and preserves the application query', t => {
  const url = 'https://company.test/jobs/data-engineer?utm_source=feed';
  const description = 'Design and operate data pipelines for a distributed analytics platform.';
  const job = {
    '@type': 'JobPosting',
    title: 'Data Engineer',
    hiringOrganization: { '@id': '#employer' },
    url: '/jobs/data-engineer',
    applyUrl: '/apply/456?source=posting',
    description: '<p>' + description + '</p>',
    baseSalary: { currency: 'USD', value: { minValue: 105000, maxValue: 140000, unitText: 'YEAR' } },
    employmentType: ['FULL_TIME', 'CONTRACTOR'],
    experienceRequirements: { monthsOfExperience: 36 },
    skills: [{ name: 'C++' }, 'SQL', 'sql', '.NET'],
  };
  const json = JSON.stringify({ '@graph': [{ '@id': '#employer', name: 'Sample Labs' }, job] });
  const page = fixture(t, url, '<script type="application/ld+json">' + json + '</script>');
  assert.deepEqual(page.read().fields, {
    role: 'Data Engineer', company: 'Sample Labs', url: 'https://company.test/jobs/data-engineer', description,
    applicationUrl: 'https://company.test/apply/456?source=posting',
    salary: 'USD 105,000–140,000 per year', employmentType: 'Full-time, Contract',
    requiredExperience: '3 years', requiredSkills: ['C++', 'SQL', '.NET'],
  });
});

test('LinkedIn expands only the selected job description and ignores a stale job pane', async t => {
  const url = 'https://www.linkedin.com/jobs/search/?currentJobId=1234';
  const page = fixture(t, url, `
    <section class="jobs-details__main-content" data-job-id="5678">
      <h1 class="job-details-jobs-unified-top-card__job-title">Stale role</h1>
      <div id="job-details">Stale requirements for a role that belongs to a different selected job.</div>
      <a href="https://other.test/apply">Apply</a>
    </section>
    <section class="jobs-details__main-content" data-job-id="1234">
      <h1 class="job-details-jobs-unified-top-card__job-title">Systems Engineer</h1>
      <span class="job-details-jobs-unified-top-card__company-name">Sample Labs</span>
      <button id="unrelated">See more</button>
      <button id="apply-button">Easy Apply</button>
      <section>
        <h2>About the job</h2>
        <div data-testid="expandable-text-box">
          <p>Build reliable software and collaborate on distributed systems and platform tooling.</p>
          <button id="expand" aria-expanded="false">See more</button>
        </div>
      </section>
      <a href="/safety/go/?url=https%3A%2F%2Femployer.test%2Fapply%2F1234">Apply on company website</a>
    </section>`);
  let expanded = 0, otherClicks = 0, reads = 0;
  for (const selector of ['#unrelated', '#apply-button']) page.document.querySelector(selector).onclick = () => { otherClicks++; };
  page.document.querySelector('#expand').onclick = event => {
    expanded++;
    event.currentTarget.setAttribute('aria-expanded', 'true');
    event.currentTarget.insertAdjacentHTML('beforebegin', `
      <p>Employment type: Full-time</p>
      <h3>Required qualifications</h3>
      <p>At least 4 years of engineering experience.</p>
      <p>Required skills: Python, SQL, and C++</p>
      <h3>Preferred qualifications:</h3><p>Experience with Rust is a plus.</p>`);
  };
  const readJob = createJobExtractionService({
    tabs: { get: async () => ({ url }) },
    scripting: { executeScript: async ({ func, args }) => {
      reads++;
      return [{ frameId: 0, result: page.runScript(func, args) }];
    } },
  });
  const { fields } = await readJob(3);
  assert.equal(fields.role, 'Systems Engineer');
  assert.equal(fields.company, 'Sample Labs');
  assert.equal(fields.applicationUrl, 'https://employer.test/apply/1234');
  assert.equal(fields.employmentType, 'Full-time');
  assert.equal(fields.requiredExperience, 'At least 4 years of engineering experience.');
  assert.deepEqual(fields.requiredSkills, ['Python', 'SQL', 'C++']);
  assert.deepEqual([expanded, otherClicks, reads], [1, 0, 2]);
  page.document.querySelector('[data-job-id="1234"]').remove();
  assert.equal(page.read(), null);
});

test('Indeed uses the selected vjk panel and distinguishes listed pay and preferred skills', t => {
  const url = 'https://www.indeed.com/jobs?vjk=selected&jk=previous';
  const page = fixture(t, url, `
    <script type="application/ld+json">
      {"@type":"JobPosting","title":"Previous posting","identifier":{"value":"previous"},
       "hiringOrganization":{"name":"Old employer"},"applyUrl":"https://old.test/apply"}
    </script>
    <aside class="jobsearch-RightPane" data-jk="selected">
      <h2 data-testid="jobsearch-JobInfoHeader-title">Automation Engineer</h2>
      <div data-testid="inlineHeader-companyName">Example Engineering</div>
      <div data-testid="attribute_snippet_compensation">$85,000 a year (estimated)</div>
      <div data-testid="attribute_snippet_job-type">Contract</div>
      <div id="jobDescriptionText">
        <p>Pay range: $45–$60 per hour</p>
        <p>Requirements: 2 years of experience with Python.</p>
        <p>Preferred skills: Rust</p><p>Knowledge of Zig</p>
        <a href="#login">Apply</a>
      </div>
    </aside>`);
  const { fields, missing } = page.read();
  assert.equal(fields.role, 'Automation Engineer');
  assert.equal(fields.company, 'Example Engineering');
  assert.equal(fields.salary, '$45–$60 per hour');
  assert.equal(fields.employmentType, 'Contract');
  assert.equal(fields.requiredExperience, '2 years of experience with Python.');
  assert.deepEqual(fields.requiredSkills, ['Python']);
  assert.ok(missing.includes('applicationUrl'));
});

test('HiringCafe uses the actual listing payload and leaves unpublished compensation blank', t => {
  const url = 'https://hiring.cafe/?job=HC-22';
  const job = {
    id: 'index-entry', requisition_id: 'HC-22',
    apply_url: 'https://employer.test/jobs/22/apply',
    job_information: {
      job_title_raw: 'Backend Engineer',
      company_info: { name: 'Example Engineering' },
      description: '<p>Design APIs and services used by a distributed operations team.</p><p>Required skills: Go, PostgreSQL</p>',
    },
    v5_processed_job_data: { commitment: ['Full Time'], technical_tools: ['Optional framework'] },
    estimatedSalary: { min: 120000, currency: 'USD' },
  };
  const json = JSON.stringify({ props: { pageProps: { job } } });
  const page = fixture(t, url, '<script id="__NEXT_DATA__" type="application/json">' + json + '</script>');
  const { fields, missing } = page.read();
  assert.equal(fields.role, 'Backend Engineer');
  assert.equal(fields.company, 'Example Engineering');
  assert.equal(fields.applicationUrl, 'https://employer.test/jobs/22/apply');
  assert.equal(fields.employmentType, 'Full-time');
  assert.deepEqual(fields.requiredSkills, ['Go', 'PostgreSQL']);
  assert.deepEqual(missing, ['salary', 'requiredExperience']);
});
