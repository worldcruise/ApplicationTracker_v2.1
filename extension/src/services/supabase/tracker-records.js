import { safeJobUrl } from '../../modules/job-capture/job-url.js';
import { capturedJobDetails } from '../../modules/job-capture/job-posting-details.mjs';
import { meetingSources } from '../../modules/interviews/dock-meetings-data.js';

const pageSize = 200;

async function readRows(client, table, columns, userId, activeOnly = false) {
  const rows = [];
  let after;
  while (true) {
    let query = client.from(table).select(columns).eq('user_id', userId).order('id').limit(pageSize);
    if (activeOnly) query = query.is('deleted_at', null);
    if (after !== undefined) query = query.gt('id', after);
    const { data, error } = await query;
    if (error || !Array.isArray(data)) throw Error('Supabase could not load your tracker records. Refresh to try again.');
    rows.push(...data);
    if (data.length < pageSize) return rows;
    after = data.at(-1).id;
  }
}

const jobColumns = 'id,candidate_id,company,role,salary,url,status,notes,extra_data,created_at,updated_at,revision';
const text = value => typeof value === 'string' ? value : '';

export async function readTrackerRecords(client, userId) {
  const [applications, jobs, meetings, candidates] = await Promise.all([
    readRows(client, 'application_records', jobColumns, userId, true),
    readRows(client, 'job_records', jobColumns, userId, true),
    readRows(client, 'meeting_records', 'id,application_id,company_name,job_title,status,meeting,meeting_history,conversation_messages,updated_at', userId),
    readRows(client, 'candidate_profiles', 'id,display_name', userId),
  ]);
  const names = new Map(candidates.map(row => [row.id, row.display_name]));

  function jobRecord(row, type) {
    const id = `supabase:${type}:${row.id}`;
    return {
      id, type, readOnly: true,
      ...(type === 'applications' ? { workflowApplicationId: id } : {}),
      candidateId: row.candidate_id, candidateName: names.get(row.candidate_id) || '',
      company: row.company, role: row.role, salary: row.salary, status: row.status,
      url: safeJobUrl(row.url) || '', description: text(row.extra_data?.description), notes: row.notes,
      ...capturedJobDetails(row.extra_data || {}),
      createdAt: row.created_at, updatedAt: row.updated_at, revision: row.revision, events: [],
    };
  }

  const applicationRecords = applications.map(row => jobRecord(row, 'applications'));
  const applicationRoots = new Map(applicationRecords.map(record => [record.id, {
    id: record.id, applicationId: record.id, readOnly: true,
    companyName: record.company, jobTitle: record.role, jobLink: record.url,
    date: record.createdAt, appliedAt: record.createdAt, updatedAt: record.updatedAt, status: record.status,
  }]));
  const meetingRecords = meetings.flatMap(row => {
    const application = applicationRoots.get(`supabase:applications:${row.application_id}`);
    if (!application) return [];
    return [{
      ...application, id: `supabase:meeting:${row.id}`, status: row.status, updatedAt: row.updated_at,
      companyName: row.company_name || application.companyName, jobTitle: row.job_title || application.jobTitle,
      meeting: { ...row.meeting, kind: row.status },
      meetingHistory: Array.isArray(row.meeting_history) ? row.meeting_history : [],
      conversationMessages: Array.isArray(row.conversation_messages) ? row.conversation_messages : [],
    }];
  });
  return {
    companies: [...new Set([...applications, ...jobs].map(row => row.company).filter(Boolean))],
    applications: applicationRecords,
    jobs: jobs.filter(row => row.status !== 'Applied').map(row => jobRecord(row, 'queue')),
    meetingSources: meetingSources([...applicationRoots.values()], meetingRecords),
  };
}
