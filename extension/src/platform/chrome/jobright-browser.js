import { jobrightPage } from '../../modules/job-capture/jobright-page.js';
import { JOB_BOARDS, boardSearchUrl } from '../../modules/job-capture/job-boards.js';

const jobright = JOB_BOARDS.find(board => board.id === 'jobright');
export const isJobrightList = value => Boolean(boardSearchUrl(jobright, value));

export function createJobrightPage(browser, tabId) {
  let listKey, documentId;
  return async (command, options) => {
    const [injection] = await browser.scripting.executeScript({
      target: { tabId, ...(documentId ? { documentIds: [documentId] } : {}) },
      world: 'MAIN', func: jobrightPage, args: [command, { ...options, listKey }],
    });
    if (!injection?.result) throw Error('The Jobright tab could not be read. Open the list or Explore chat again.');
    documentId = injection.documentId;
    listKey ||= injection.result.listKey;
    return injection.result;
  };
}
