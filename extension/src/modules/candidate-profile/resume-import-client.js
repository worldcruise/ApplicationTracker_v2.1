import {resumeCVJSON} from '../resume-studio/resume-cv-json.js';
import {normalizeImportedEducation} from './education-fields.js';

export function validateResumeUpload({base64,fileName}){
  if(typeof fileName!=='string'||!/^.{1,180}\.(pdf|docx)$/i.test(fileName))throw Error('Choose a PDF or DOCX resume.');
  if(typeof base64!=='string'||!base64||!/^[A-Za-z0-9+/]*={0,2}$/.test(base64))throw Error('The resume file could not be read.');
  const pdf=/\.pdf$/i.test(fileName);
  if(base64.length>8*1024*1024)throw Error('Choose a PDF or DOCX resume up to 6 MiB.');
  let binary;
  try{binary=atob(base64);}catch{throw Error('The resume file could not be read.');}
  if(binary.length>(pdf?1024*1024:6*1024*1024))throw Error(pdf?'Application Tracker accepts PDF resumes up to 1 MB. Choose a smaller PDF.':'Choose a DOCX resume up to 6 MiB.');
  if(pdf?!binary.slice(0,1024).includes('%PDF-'):!binary.startsWith('PK'))throw Error('Choose a valid '+(pdf?'PDF':'DOCX')+' resume.');
}

// Use the original multipart /api/ext/resume client and its response schema.
export async function parseResumeUpload(input,{parse}={}){
  if(typeof parse!=='function')throw Error('The Application Tracker resume parser is unavailable. Reload the extension.');
  validateResumeUpload(input);
  let result;
  try{result=await parse({base64:input.base64,fileName:input.fileName});}
  catch(error){
    throw Object.assign(Error('Application Tracker could not parse the resume. '+(error?.message||'Check your connection and try again.'),{cause:error}),{code:error?.code});
  }
  const profile=result?.profile||result;
  if(!profile||typeof profile!=='object'||Array.isArray(profile))throw Error('Application Tracker returned an invalid profile. Try another PDF or enter your details manually.');
  if(!input.includeMetadata)return profile;
  // The optional CV JSON is a separate Studio export; keep the profile response unchanged.
  const cvProfile={...profile,educationData:(profile.educationData||[]).map(normalizeImportedEducation)};
  return {schemaVersion:1,source:{fileName:input.fileName,pageCount:null,parser:'speedyapply'},profile,cv:resumeCVJSON({profile:cvProfile}),warnings:[]};
}
