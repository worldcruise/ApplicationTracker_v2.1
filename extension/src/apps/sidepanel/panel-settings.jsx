import { React } from '#runtime/vendor/react.js';
import {
  createAISettings, createCandidatePromptSettings, createKeyboardSettings, createKeywordSettings,
  createOtherSettings, createPromptSettings, createSupabaseSettings, createSupabaseUsers, settingsSections,
} from '#runtime/studio/prompt-settings.js';
import { createProfileResumePage } from '../../modules/candidate-profile/profile-resume-page.js';
import { profileSections } from '../../modules/candidate-profile/profile-sections.js';
import { createAutofillSettings } from '../../modules/autofill/autofill-settings.js';
import { navigatePanel } from '../navigation/dock.js';

const Supabase = createSupabaseSettings(React);
const Users = createSupabaseUsers(React);
const Profile = createProfileResumePage(React);
const profilePath = '/settings/profile';
const aiSettings = settingsSections.find(section => section.path === '/settings/ai');
const pages = new Map([
  ['/settings/ai/resume-generation', createAISettings(React)],
  ['/settings/ai/autofill', createAutofillSettings(React)],
  ['/settings/ai/candidate', createCandidatePromptSettings(React)],
  ['/settings/ai/prompt', createPromptSettings(React)],
  ['/settings/keywords', createKeywordSettings(React)],
  ['/settings/keyboard', createKeyboardSettings(React)],
  ['/settings/supabase', Supabase],
  ['/settings/users', Users],
  ['/settings/other', createOtherSettings(React)],
]);
const aliases = new Map([
  ['/settings/profile/new', `${profilePath}/resume`],
  ['/settings/prompts', '/settings/ai/prompt'],
]);

function openProfileSection(section) {
  navigatePanel(`${profilePath}/${section}`);
}

function openSettings() {
  navigatePanel('/settings');
}

function SettingsMenu({ title, sections }) {
  return <nav className="native-panel-settings-menu" aria-label={title}>
    {sections.map(section => <a key={section.path} href={`#${section.path}`}>{section.label}</a>)}
  </nav>;
}

export function PanelSettings({ path, account }) {
  const canManageUsers = account.connection.role === 'admin';
  const requested = aliases.get(path) || path;
  const route = requested === '/settings/users' && !canManageUsers ? '/settings/supabase' : requested;
  const Page = pages.get(route);
  const settingsHome = route === '/settings';
  const aiHome = route === aiSettings.path;
  const profileSection = route.startsWith(`${profilePath}/`) ? route.slice(profilePath.length + 1) : null;
  const isProfile = route === profilePath || profileSections.has(profileSection);
  const sections = settingsHome ? settingsSections.filter(section => !section.adminOnly || canManageUsers) :
    aiHome ? aiSettings.children : null;
  const [backPath, backLabel] = settingsHome ? ['/dashboard', 'Dashboard'] :
    profileSection ? [profilePath, 'Profile'] :
      route.startsWith(`${aiSettings.path}/`) ? [aiSettings.path, aiSettings.label] : ['/settings', 'Settings'];
  const body = React.useRef(null);
  React.useLayoutEffect(() => {
    body.current.scrollTop = 0;
    const heading = body.current.querySelector('h1, h2');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }, [route]);
  const refreshAccess = React.useCallback(() => {
    void account.request('SUPABASE_STATUS');
  }, [account.request]);
  return <main className="native-panel-settings">
    <header className="native-panel-settings-header">
      <a href={`#${backPath}`} aria-label={`Back to ${backLabel}`}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M19 12H5m7-7-7 7 7 7" />
        </svg>
        {backLabel}
      </a>
    </header>
    <div className="native-panel-settings-body" ref={body}>
      {sections && <>
        <h1>{settingsHome ? 'Settings' : aiSettings.label}</h1>
        <SettingsMenu title={settingsHome ? 'Settings sections' : aiSettings.label} sections={sections} />
      </>}
      {isProfile && <>
        <h1>{profileSections.get(profileSection) || 'Profile'}</h1>
        <Profile section={profileSection} navigateSection={openProfileSection} onSaved={openSettings} />
      </>}
      {Page === Supabase ? <Supabase account={account} /> :
        Page === Users ? <Users onAccessDenied={refreshAccess} /> : Page && <Page />}
    </div>
  </main>;
}
