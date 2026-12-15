import {React,createRoot} from '#runtime/vendor/react.js';
import {createWebHeader} from '../navigation/web-header.js';
import {createWebDashboard} from '../../modules/workspace-reporting/web-dashboard.js';
import {createWebApplications} from '../../modules/applications/web-applications.js';
import {createApplicationsPage,createMeetingBoard} from '../../modules/applications/applications-page.js';
import {createMeetingsBoardPage} from '../../modules/interviews/meetings-board-page.js';
import {createProfileResumePage} from '../../modules/candidate-profile/profile-resume-page.js';
import {createPromptSettings,createOtherSettings,createSupabaseAccountGate,createSupabaseSettings,createSupabaseUsers,createCandidatePromptSettings,createAISettings,createKeywordSettings,createKeyboardSettings,createSettingsNavigation} from '#runtime/studio/prompt-settings.js';
import {createAutofillSettings} from '../../modules/autofill/autofill-settings.js';
import {StudioPreviewLink,ResumeStudioPage} from '../../modules/resume-studio/preview-components.js';
import '../../modules/job-capture/keyword-matcher.js';
import '../apply-workspace/workspace-shortcut-keys.js';

const Header=createWebHeader(React),Dashboard=createWebDashboard(React),Profile=createProfileResumePage(React);
const Prompts=createPromptSettings(React),Other=createOtherSettings(React),Candidate=createCandidatePromptSettings(React);
const AccountGate=createSupabaseAccountGate(React);
const Supabase=createSupabaseSettings(React),SupabaseUsers=createSupabaseUsers(React);
const AI=createAISettings(React),Keywords=createKeywordSettings(React),Keyboard=createKeyboardSettings(React),Autofill=createAutofillSettings(React);
function Link({to,children,...props}){return <a {...props} href={'#'+to}>{children}</a>;}
const SettingsNavigation=createSettingsNavigation(React,Link),MeetingBoard=createMeetingBoard(React);
const Meetings=createMeetingsBoardPage(React,{Board:MeetingBoard});
const Applications=createWebApplications(React,{Applications:createApplicationsPage(React),Board:()=> <Meetings boardOnly />});
const aliases={'/settings':'/settings/profile','/profile':'/settings/profile','/profile/new':'/settings/profile','/settings/profile/new':'/settings/profile','/settings/prompts':'/settings/ai/prompt','/settings/ai':'/settings/ai/resume-generation','/settings/autofill':'/settings/ai/autofill'};
function SettingsLayout({route,Page,account}) {
  const canManageUsers=account.connection.role==='admin';
  const refreshAccess=React.useCallback(()=>{
    if(canManageUsers)void account.request('SUPABASE_STATUS');
  },[canManageUsers,account.request]);
  const content=Page===Supabase?<Supabase account={account}/>:Page===SupabaseUsers?<SupabaseUsers onAccessDenied={refreshAccess}/>:<Page/>;
  return <><div className="settings-page-heading"><h1>Settings</h1></div><div className="web-settings-layout">
    <aside className="web-settings-sidebar"><SettingsNavigation pathname={route} canManageUsers={canManageUsers}/></aside>
    <div className="web-settings-content">{content}</div>
  </div></>;
}
function App({account}){
  const [hash,setHash]=React.useState(location.hash||'#/dashboard');
  React.useEffect(()=>{const change=()=>setHash(location.hash||'#/dashboard');window.addEventListener('hashchange',change);window.addEventListener('popstate',change);return()=>{window.removeEventListener('hashchange',change);window.removeEventListener('popstate',change);};},[]);
  const path=(hash.replace(/^#/,'').split('?')[0]||'/'),route=aliases[path]||path;
  React.useEffect(()=>{if(aliases[path])location.replace('#'+route);},[path,route]);
  const settings={
    '/settings/profile':Profile,'/settings/ai/resume-generation':AI,'/settings/ai/autofill':Autofill,
    '/settings/ai/candidate':Candidate,'/settings/ai/prompt':Prompts,'/settings/keywords':Keywords,'/settings/keyboard':Keyboard,
    '/settings/supabase':Supabase,'/settings/users':SupabaseUsers,'/settings/other':Other
  };
  const Page=settings[route];
  const content=Page?<SettingsLayout route={route} Page={Page} account={account}/>:
    route==='/dashboard'?<Dashboard/>:route==='/meetings'?<Meetings/>:route==='/'?<Applications/>:route==='/resume-studio'?<ResumeStudioPage/>:<section><h1>Page not found</h1><Link to="/dashboard">Back to dashboard</Link></section>;
  return <div className="web-app-shell"><div className="web-app-scroll"><Header active={route} Link={Link} StudioLink={StudioPreviewLink}/><main className="web-app-main">{content}</main></div></div>;
}
createRoot(document.getElementById('root')).render(<AccountGate>{account=><App account={account}/>}</AccountGate>);
