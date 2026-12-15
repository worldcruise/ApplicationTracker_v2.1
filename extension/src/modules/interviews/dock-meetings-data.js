import {MEETING_DETAILS_KEY,projectMeetingRecords,compareMeetingBoardRows} from './meeting-model.js';
import {MEETING_TIMEZONE_KEY,resolveMeetingTimezone,localMeetingTime} from './meeting-timezone.js';
import {withRequestDeadline} from '../../platform/chrome/request-deadline.js';
import {applicationSourceRows as meetingSourceRows} from '../applications/application-source-rows.js';
export {meetingSourceRows};

export const MEETING_EVENTS_KEY='application-meetings:v1';
export const DOCK_MEETING_KEYS=['appliedList',MEETING_EVENTS_KEY,MEETING_DETAILS_KEY,MEETING_TIMEZONE_KEY];
export function meetingSources(applications, meetings) {
  const ids = new Set(applications.map(row => row.id));
  const events = meetings.filter(row => ids.has(row.applicationId));
  const scheduled = new Set(events.map(row => row.applicationId));
  return [...applications.filter(row => !scheduled.has(row.id) || ['offer','rejected','archived'].includes(row.status)), ...events];
}
export async function readDockMeetings(browser){
  const saved=await browser.storage.local.get(['appliedList',MEETING_EVENTS_KEY,MEETING_DETAILS_KEY,MEETING_TIMEZONE_KEY]);
  if(saved.appliedList&&!Array.isArray(saved.appliedList))throw Error('The saved applications could not be read.');
  const sources=meetingSources(meetingSourceRows(saved.appliedList||[]),saved[MEETING_EVENTS_KEY]||[]);
  const sourceRecords=sources.map(row=>projectMeetingRecords([row],saved[MEETING_DETAILS_KEY]||{})[0]);
  return {records:projectMeetingRecords(sourceRecords).filter(row=>['screen','interview'].includes(row.status)).sort(compareMeetingBoardRows),sourceRecords,timeZone:resolveMeetingTimezone(saved[MEETING_TIMEZONE_KEY])};
}
export function withSupabaseMeetings(state, sources = []) {
  if (!sources.length) return state;
  const sourceRecords = [...state.sourceRecords, ...sources];
  const records = projectMeetingRecords(sourceRecords).filter(row => ['screen', 'interview'].includes(row.status));
  return { ...state, sourceRecords, records: records.sort(compareMeetingBoardRows) };
}
export function getDockMeetings(browser,timeoutMs=10000){
  return withRequestDeadline(browser.meetings?browser.meetings.read():readDockMeetings(browser),timeoutMs,'Meetings did not respond. Retry, or reopen the extension to reconnect.');
}
export function meetingsToday(state,now=Date.now()){
  const day=localMeetingTime(now,state.timeZone).slice(0,10);
  return state.records.filter(row=>localMeetingTime(row.meeting?.startsAt,state.timeZone).slice(0,10)===day).length;
}
