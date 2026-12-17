import {PromptEditorForm} from './prompt-editor-form';
import {templateIssue} from './prompt-composer';
import {resumePromptIssue} from './resume-prompt-profile';
import {useEffect,useState} from 'react';
import {PROMPT_SETTINGS_KEY,normalizePromptSettings,defaultPrompts} from '../modules/prompt-library/studio-prompts.mjs';
import {WORKFLOW_PROMPTS_KEY,DEFAULT_WRITING_PROMPTS,normalizeWritingPrompts} from '../modules/prompt-library/writing-prompts.mjs';
import {finalDocumentTemplateIssue} from '../modules/document-generation/document-contract.mjs';

function documentStructureForEditing(source:string){
  try{
    const {resume,coverLetter}=JSON.parse(source);
    return JSON.stringify({resume,coverLetter},null,2);
  }catch{return source;}
}

function mergeDocumentStructure(source:string,previous=DEFAULT_WRITING_PROMPTS.finalJson){
  const value=JSON.parse(source);
  if(!value||Object.keys(value).length!==2||!Object.hasOwn(value,'resume')||!Object.hasOwn(value,'coverLetter')){
    throw Error('The JSON structure must contain resume and coverLetter.');
  }
  const stored=finalDocumentTemplateIssue(previous)?DEFAULT_WRITING_PROMPTS.finalJson:previous;
  return JSON.stringify({...JSON.parse(stored),...value},null,2);
}

function documentStructureIssue(source:string){
  try{return finalDocumentTemplateIssue(mergeDocumentStructure(source));}
  catch(error){return error instanceof SyntaxError?'Enter valid JSON for the final structure.':error.message;}
}

export function WritingPromptEditor({kind,candidate}:{kind:'instruction'|'coverLetter'|'salary'|'autofill'|'finalJson';candidate?:any}){
  const title={instruction:'Instruction',coverLetter:'Cover letter',salary:'Salary',autofill:'Autofill',finalJson:'Final JSON structure'}[kind];
  const structure=kind==='finalJson';
  const preset=structure?documentStructureForEditing(DEFAULT_WRITING_PROMPTS.finalJson):DEFAULT_WRITING_PROMPTS[kind];
  const [text,setText]=useState(preset),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[dirty,setDirty]=useState(false);
  const issue=structure?documentStructureIssue(text):templateIssue(text)||(candidate?resumePromptIssue(candidate)?.message:null);
  useEffect(()=>{let alive=true;chrome.storage.local.get(WORKFLOW_PROMPTS_KEY).then(saved=>{if(alive){const stored=normalizeWritingPrompts(saved[WORKFLOW_PROMPTS_KEY])[kind];setText(structure?documentStructureForEditing(stored):stored);setLoaded(true);}}).catch(error=>setMessage(error.message));return()=>{alive=false;};},[kind,structure]);
  function edit(value:string){setText(value);setDirty(true);setMessage('');}
  async function save(event?){
    event?.preventDefault();
    if(issue){setMessage(issue);return;}
    setBusy(true);setMessage('');
    try{
      const stored=await chrome.storage.local.get(WORKFLOW_PROMPTS_KEY);
      const prompts=normalizeWritingPrompts(stored[WORKFLOW_PROMPTS_KEY]);
      const value=structure?mergeDocumentStructure(text,prompts.finalJson):text.trim();
      await chrome.storage.local.set({[WORKFLOW_PROMPTS_KEY]:{...prompts,[kind]:value}});
      setDirty(false);setMessage(title+' prompt saved.');
    }catch(error){setMessage(error.message);}
    finally{setBusy(false);}
  }
  if(!structure)return <PromptEditorForm id={kind} title={title} value={text} candidate={candidate} disabled={!loaded||busy} dirty={dirty} issue={issue} message={message||(!loaded?'Loading prompt...':'')} onChange={edit} onSave={()=>void save()} onReset={()=>edit(preset)} />;
  return <section className="setup-group"><h3>{title}</h3><p>The combined prompt includes the document sections you select.</p><form onSubmit={save}><fieldset disabled={!loaded||busy}><label>JSON structure<textarea aria-label={title} aria-invalid={!!issue} spellCheck={false} rows={18} required maxLength={32000} value={text} onChange={event=>edit(event.target.value)} /></label><div className="prompt-picker-row"><button className="button button-primary" type="submit" disabled={!dirty||!text.trim()||!!issue}>Save prompt</button><button className="button button-secondary" type="button" onClick={()=>edit(preset)}>Restore default</button></div></fieldset></form><p role={issue?"alert":"status"}>{message||issue||(!loaded?'Loading prompt…':dirty?'Unsaved changes.':'')}</p></section>;
}

export function AIApplyPrompts(){
  const [value,setValue]=useState(normalizePromptSettings()),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[dirty,setDirty]=useState(false);
  useEffect(()=>{let alive=true;chrome.storage.local.get(PROMPT_SETTINGS_KEY).then(saved=>{if(alive){setValue(normalizePromptSettings(saved[PROMPT_SETTINGS_KEY]));setLoaded(true);}}).catch(error=>{if(alive)setMessage(error.message);});return()=>{alive=false;};},[]);
  const selected=value.templates[value.selectedId];
  async function save(event){event.preventDefault();setBusy(true);setMessage('');try{await chrome.storage.local.set({[PROMPT_SETTINGS_KEY]:normalizePromptSettings(value)});setDirty(false);setMessage('AI Apply prompt saved. New jobs will use these instructions.');}catch(error){setMessage(error.message);}finally{setBusy(false);}}
  return <section className="setup-group" aria-labelledby="ai-apply-prompts-title"><h3 id="ai-apply-prompts-title">AI Apply prompts</h3><p>Choose the instructions used when preparing resumes in Apply to Job. Saved jobs keep their original prompt. The required document format and factual checks remain in place.</p><form onSubmit={save}><fieldset disabled={!loaded||busy}><label>Active prompt<select value={value.selectedId} onChange={event=>{setValue({...value,selectedId:event.target.value});setDirty(true);setMessage('');}}>{Object.entries(value.templates).map(([id,item]:any)=><option key={id} value={id}>{item.name}</option>)}</select></label><label>Instructions<textarea rows={9} required maxLength={32000} value={selected.text} onChange={event=>{setValue({...value,templates:{...value.templates,[value.selectedId]:{...selected,text:event.target.value}}});setDirty(true);setMessage('');}} /></label><div className="prompt-picker-row"><button className="button button-primary" type="submit" disabled={!dirty||!selected.text.trim()}>Save prompt</button><button className="button button-secondary" type="button" onClick={()=>{setValue({...value,templates:{...value.templates,[value.selectedId]:{...defaultPrompts[value.selectedId]}}});setDirty(true);setMessage('');}}>Restore preset</button></div></fieldset></form><p role="status">{message||(!loaded?'Loading AI Apply prompts…':dirty?'Unsaved changes.':'')}</p></section>;
}
