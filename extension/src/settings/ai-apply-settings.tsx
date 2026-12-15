import {useEffect,useRef,useState} from 'react';
import {DOCUMENT_SETTINGS_KEY,DOCUMENT_FORMATS,normalizeDocumentSettings,patchDocumentSettings,
  RESUME_PARALLEL_TABS_KEY,RESUME_TAB_OPTIONS,normalizeResumeParallelTabs} from '../modules/document-generation/document-settings.mjs';
import {readPageShortcut} from '../apps/apply-workspace/shortcut-settings.mjs';
import '../modules/job-capture/keyword-matcher.js';

function usePreference(key,normalize){
  const [value,setValue]=useState(()=>normalize()),[loaded,setLoaded]=useState(false),[message,setMessage]=useState('');
  const pending=useRef(Promise.resolve()),revision=useRef(0);
  useEffect(()=>{let alive=true;const initial=revision.current;const changed=(changes,area)=>{if(alive&&area==='local'&&changes[key]){revision.current++;setValue(normalize(changes[key].newValue));}};chrome.storage.onChanged.addListener(changed);chrome.storage.local.get(key).then(saved=>{if(alive){if(initial===revision.current)setValue(normalize(saved[key]));setLoaded(true);}}).catch(error=>{if(alive)setMessage(error.message);});return()=>{alive=false;chrome.storage.onChanged.removeListener(changed);};},[key]);
  async function save(next){const snapshot=normalize(next);revision.current++;setValue(snapshot);setMessage('Saving…');pending.current=pending.current.catch(()=>{}).then(()=>chrome.storage.local.set({[key]:snapshot}));try{await pending.current;setMessage('Saved.');}catch(error){setMessage(`Could not save: ${error.message}`);throw error;}}
  return {value,loaded,message,save};
}

export function AIApplySettings(){
  const provider=usePreference('chatProvider',value=>value==='deepseek'?'deepseek':'chatgpt'),documents=usePreference(DOCUMENT_SETTINGS_KEY,normalizeDocumentSettings);
  const parallel=usePreference(RESUME_PARALLEL_TABS_KEY,normalizeResumeParallelTabs);
  const save=(setting,value)=>{void setting.save(value).catch(()=>{});};
  const doc=documents.value;
  return <section className="prompt-settings ai-apply-preferences" aria-labelledby="ai-generation-title"><header className="settings-pane-heading"><div><span className="web-eyebrow">AI settings</span><h2 id="ai-generation-title">Resume Generation</h2><p>Choose your AI provider and how completed application documents are saved.</p></div></header><section className="setup-group" aria-labelledby="ai-apply-settings-title"><h3 id="ai-apply-settings-title">AI provider</h3><label>Chat provider<select disabled={!provider.loaded} value={provider.value} onChange={event=>save(provider,event.target.value)}><option value="chatgpt">ChatGPT</option><option value="deepseek">DeepSeek</option></select></label><p role="status">{provider.message}</p><p>Choose JD in Prompt settings to analyze the job when generating documents.</p></section>
    <section className="setup-group" aria-labelledby="resume-parallel-tabs-title">
      <h3 id="resume-parallel-tabs-title">Parallel resume generation</h3>
      <p id="resume-parallel-tabs-description">Choose how many chats the next automatic batch can run at once.</p>
      <fieldset disabled={!parallel.loaded} aria-describedby="resume-parallel-tabs-description">
        {([['chatgpt','ChatGPT'],['deepseek','DeepSeek']] as const).map(([key,label]) => <label key={key}>
          {label} tabs
          <select id={`resume-parallel-tabs-${key}`} value={parallel.value[key]}
            onChange={event=>save(parallel,{...parallel.value,[key]:Number(event.target.value)})}>
            {RESUME_TAB_OPTIONS.map(count=><option key={count} value={count}>{count}</option>)}
          </select>
        </label>)}
      </fieldset>
      <p role="status">{parallel.message}</p>
    </section>
    <section className="setup-group" aria-labelledby="ai-document-settings-title"><h3 id="ai-document-settings-title">Generated documents</h3><fieldset disabled={!documents.loaded}>{[['includeCoverLetter','Include a cover letter'],['autoDownload','Download completed documents automatically'],['autoPreview','Preview downloaded documents automatically']].map(([key,label])=><label key={key}><input type="checkbox" checked={doc[key]} disabled={key==='autoPreview'&&!doc.autoDownload} onChange={event=>save(documents,patchDocumentSettings(doc,{[key]:event.target.checked}))} /> {label}</label>)}<p>Download formats</p><div className="settings-format-options">{DOCUMENT_FORMATS.map(format=><label key={format}><input type="checkbox" checked={doc.formats.includes(format)} disabled={!doc.autoDownload||doc.formats.length===1&&doc.formats.includes(format)} onChange={event=>save(documents,{...doc,formats:event.target.checked?[...doc.formats,format]:doc.formats.filter(item=>item!==format)})} /> {format.toUpperCase()}</label>)}</div></fieldset><p role="status">{documents.message}</p></section></section>;
}

export function KeywordSettings(){
  const keywords=(globalThis as any).AiAgentKeywords;
  const stored=usePreference(keywords.storageKey,keywords.normalize),[draft,setDraft]=useState(keywords.normalize()),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>{if(!dirty)setDraft(stored.value);},[stored.value,dirty]);
  function edit(patch){setDraft({...draft,...patch});setDirty(true);setError('');}
  async function save(event){event.preventDefault();setError('');setBusy(true);try{const next={...draft,groups:draft.groups.map(group=>({...group,keywords:keywords.parseInput(group.keywords.join('\n'),draft.caseSensitive)}))};await stored.save(next);setDirty(false);}catch(reason){setError(reason.message);}finally{setBusy(false);}}
  return <section className="prompt-settings ai-apply-preferences keyword-settings-page" aria-labelledby="ai-keyword-settings-title"><header className="settings-pane-heading"><h2 id="ai-keyword-settings-title">Keyword highlights</h2></header><p>Highlight these words on job pages. Enter one keyword or phrase per line, up to 200 per color.</p><form onSubmit={save}><fieldset disabled={!stored.loaded||busy}>{[['enabled','Enable keyword highlights'],['caseSensitive','Match case'],['wholeWords','Match whole words']].map(([key,label])=><label key={key}><input type="checkbox" checked={draft[key]} onChange={event=>edit({[key]:event.target.checked})} /> {label}</label>)}<div className="keyword-color-groups">{draft.groups.map(group=><details key={group.id} open={group.keywords.filter(Boolean).length>0}><summary><span aria-hidden="true" style={{display:'inline-block',width:12,height:12,borderRadius:3,background:group.color,marginRight:8}} />{keywords.palette.find(item=>item.id===group.id).label} keywords ({group.keywords.filter(Boolean).length})</summary>{group.id==='custom'&&<label>Highlight color<input type="color" value={group.color} onChange={event=>edit({groups:draft.groups.map(item=>item.id===group.id?{...item,color:event.target.value}:item)})} /></label>}<label>{keywords.palette.find(item=>item.id===group.id).label} keywords<textarea rows={4} maxLength={16500} value={group.keywords.join('\n')} onChange={event=>edit({groups:draft.groups.map(item=>item.id===group.id?{...item,keywords:event.target.value.split('\n')}:item)})} /></label></details>)}</div><button type="submit" className="button button-primary" disabled={!dirty}>Save keywords</button></fieldset></form><p role={error?'alert':'status'}>{error||stored.message}</p></section>;
}

export function ShortcutSettings(){
  const [binding,setBinding]=useState(null),[message,setMessage]=useState('');
  useEffect(()=>{let alive=true;const refresh=()=>{readPageShortcut().then(next=>{if(alive)setBinding(next);}).catch(error=>{if(alive)setMessage(error.message);});};refresh();window.addEventListener('focus',refresh);return()=>{alive=false;window.removeEventListener('focus',refresh);};},[]);
  return <section className="prompt-settings ai-apply-preferences keyboard-settings-page" aria-labelledby="ai-shortcuts-title"><header className="settings-pane-heading"><h2 id="ai-shortcuts-title">Keyboard shortcuts</h2></header><p>Read job page: <kbd>{binding?.shortcut||(binding?'Not assigned':'Loading…')}</kbd></p>{binding&&<p>Default: {binding.defaultShortcut}</p>}<button type="button" className="button button-secondary" onClick={()=>{void chrome.tabs.create({url:'chrome://extensions/shortcuts'}).catch(error=>setMessage(error.message));}}>Change shortcut</button><dl>{(globalThis as any).AiAgentWorkspaceKeys.bindings.map(item=><div key={item.action}><dt>{item.label}</dt><dd><kbd>{item.shortcut}</kbd></dd></div>)}</dl><p role="status">{message}</p></section>;
}
