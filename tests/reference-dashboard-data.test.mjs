import assert from 'node:assert/strict';
import test from 'node:test';
import { countApplicationsToday } from '#runtime/studio/reference-dashboard-data.js';

test('reference dashboard counts saved submissions for the local day', () => {
  const now = new Date(2026, 10, 8, 12), today = new Date(2026, 10, 8, 0).getTime();
  const local = [
    { jobTitle: 'Today', companyName: 'Example', date: today },
    { jobTitle: 'Yesterday', date: today - 1 },
    { jobTitle: 'Future', date: now.getTime() + 1 },
    { jobTitle: 'Undated', date: 'invalid' },
    { jobLink: 'https://example.test/job', appliedAt: now.toISOString() },
    { jobLink: 'javascript:alert(1)', date: today },
    { jobLink: 'chrome-extension://test/options.html', date: today },
  ];
  const cloud = [
    { role: 'Cloud application', createdAt: now.toISOString() },
    { role: 'Older cloud application', createdAt: today - 1 },
  ];
  assert.equal(countApplicationsToday(local, cloud, now), 3);
  assert.throws(() => countApplicationsToday({}), /could not be read/);
});
