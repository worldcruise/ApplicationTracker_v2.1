export const GENERATION_MODULES=[['job','JD'],['resume','Resume'],['coverLetter','Cover letter']];
export const DOCUMENT_GENERATION_MODULES=GENERATION_MODULES.filter(([key])=>key!=='job');
export const generationResultKey=run=>run.captureRevision>0?run.id+':capture:'+run.captureRevision:run.id;
export function selectedDocumentSettings(job,settings={}){
 const selectedModules=job?.selectedModules??settings.selectedModules??['job','resume',...(settings.includeCoverLetter===false?[]:['coverLetter'])];
 if(!Array.isArray(selectedModules)||!selectedModules.length)throw Error('Select at least one section to generate.');
 if(selectedModules.some(key=>!GENERATION_MODULES.some(([id])=>id===key))||new Set(selectedModules).size!==selectedModules.length)throw Error('Invalid generation selection.');
 return {...settings,selectedModules:[...selectedModules],includeJobAnalysis:selectedModules.includes('job'),includeResume:selectedModules.includes('resume'),includeCoverLetter:selectedModules.includes('coverLetter')};
}

export function newGenerationSettings(job,settings={}){
 const selected=selectedDocumentSettings(job,settings);
 if(!selected.includeJobAnalysis)return selected;
 const documents=selected.selectedModules.filter(key=>key!=='job');
 return selectedDocumentSettings(null,{...selected,selectedModules:documents.length?documents:['resume']});
}

export function retiredJobGeneration(run){
 return run.kind==='job-cleanup'||(!run.sendIntentAt&&['opening','preparing','waiting-login','attention','stopped'].includes(run.phase)&&
  (run.selectedModules??run.documentSettings?.selectedModules??[]).includes('job'));
}

export function sameGenerationSelection(left={},right={}){return ['includeJobAnalysis','includeResume','includeCoverLetter'].every(key=>(left[key]!==false)===(right[key]!==false));}
