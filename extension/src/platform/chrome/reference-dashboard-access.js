export const DASHBOARD_OPERATIONS = new Set(['DASHBOARD_STATE', 'OPEN_STUDIO_PREVIEW', ...DOCK_RECORD_OPERATIONS, ...DOCK_APPLY_OPERATIONS, ...JOBRIGHT_RECORD_OPERATIONS]);
import { DOCK_RECORD_OPERATIONS, JOBRIGHT_RECORD_OPERATIONS } from '../../services/records/dock-records-service.js';
import { DOCK_APPLY_OPERATIONS } from '../../services/apply/dock-apply-service.js';

export { isNativeDockSender } from './settings-access.js';

// A submitted document opens in a separate, read-only Studio view. It never
// receives the editor's ownership or mutation permissions.
export function isSubmittedPreviewSender(sender,browser=globalThis.chrome){
  try {
    const url=new URL(sender.url),base=new URL(browser.runtime.getURL('preview.html'));
    return sender.id===browser.runtime.id&&(sender.frameId??0)===0&&url.protocol===base.protocol&&url.host===base.host&&url.pathname===base.pathname&&
      [...url.searchParams.keys()].every(key=>['submitted','kind'].includes(key))&&url.searchParams.getAll('submitted').length===1&&url.searchParams.get('submitted').length>0&&url.searchParams.get('submitted').length<=300&&
      url.searchParams.getAll('kind').length===1&&['resume','letter'].includes(url.searchParams.get('kind'));
  } catch { return false; }
}
