import {normalizeProfile} from './profile-model.js';
import {mountAutofillProfile} from './profile-editor.mjs';
import {profileStudioResumePreview} from './resume-profile-upload.mjs';

export const profileEditorValue=profile=>profile?normalizeProfile(profile):null;
export async function profileRequest(operation,payload={}){
  const requestId=crypto.randomUUID();let response;
  try{response=await chrome.runtime.sendMessage({version:1,requestId,operation,payload});}catch{throw Error('The profile service disconnected. Reopen the side panel and try again.');}
  if(!response?.ok||response.requestId!==requestId)throw Object.assign(Error(response?.error?.message||'The profile request could not complete.'),{code:response?.error?.code});
  return response.result;
}
export function saveSingleProfile(profile,expectedProfile){return profileRequest('PROFILE_SAVE',{profile,expectedProfile,mutationId:crypto.randomUUID()});}

export function createProfileResumePage(React){
  const h=React.createElement;
  return function ProfileResumePage({section,navigateSection,onSaved}){
    const host=React.useRef(null);
    const editor=React.useRef(null);
    React.useLayoutEffect(()=>{
      const mounted=mountAutofillProfile(host.current,{mode:'page',navigateSection,
        read:()=>profileRequest('PROFILE_STATE'),
        preview:payload=>profileRequest('PROFILE_RESUME_PREVIEW',payload),
        styledPreview:(profile,options)=>profileStudioResumePreview(profile,{...options,render:payload=>profileRequest('PROFILE_RESUME_RENDER',payload)}),
        save:payload=>profileRequest(payload.importResume?'PROFILE_RESUME_IMPORT':'PROFILE_SAVE',payload),onSaved});
      editor.current=mounted;
      return()=>mounted.dispose();
    },[navigateSection,onSaved]);
    React.useLayoutEffect(()=>{editor.current.setSection(section);},[section,navigateSection]);
    return h('section',{className:'profile-resume-card profile-workspace','aria-label':'Create or update profile'},h('div',{ref:host}));
  };
}
