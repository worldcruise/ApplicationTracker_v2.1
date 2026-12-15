(() => {
  if (globalThis.AiAgentReplyFormat) return;
  // A rich editor's empty paragraph can expose three newlines through innerText.
  // Compare paragraph boundaries consistently without discarding words or single line breaks.
  const normal = value => String(value || '').replace(/\r\n?/g, '\n').replace(/[\u200b\ufeff]/g, '').replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trim();

  function completedJSON(raw, run) {
    try {
      const value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i, '$1'));
      if(run.outputFormat==='combined-json'&&run.documentContractVersion>=4)return !!value&&typeof value==='object'&&!Array.isArray(value);
      if(run.outputFormat==='combined-json')return !!(value&&typeof value==='object'&&!Array.isArray(value)&&(value.resume&&typeof value.resume==='object'||value.requestId===run.jobId&&(value.job&&typeof value.job==='object'||typeof value.coverLetter==='string')||typeof value.company==='string'&&Array.isArray(value.experience))&&(value.requestId===undefined||value.requestId===run.jobId)&&(value.runId===undefined||value.runId===run.id));
      const matched = value?.requestId === run.jobId && value?.runId === run.id;
      return matched && (run.kind === 'application-answers' ? Array.isArray(value.answers) : run.kind === 'job-cleanup' ? value.kind === 'job-cleanup' && value.job && typeof value.job.description === 'string' : value.resume && typeof value.coverLetter === 'string');
    } catch { return false; }
  }
  function matchesUserPrompt(raw,run){
    if(run.outputFormat!=='combined-json')return String(raw||'').split(/\s+/).includes(`DOCUMENT_RUN:${run.id}`);
    // Rendered paragraphs can join at punctuation or omit a line break. Match
    // the entire non-whitespace text, never a prefix or a JSON sample in history.
    return normal(raw).replace(/\s+/g,'')===normal(run.prompt).replace(/\s+/g,'');
  }
  function completedAnswerObjects(raw,run){
    if(typeof raw!=='string'||raw.length>500000||!run.questions?.length)return false;
    const objects=[];let start=-1,depth=0,quoted=false,escaped=false;
    for(let index=0;index<raw.length;index++){const char=raw[index];if(start<0){if(char==='{'){start=index;depth=1;}continue;}if(quoted){if(escaped)escaped=false;else if(char==='\\')escaped=true;else if(char==='"')quoted=false;}else if(char==='"')quoted=true;else if(char==='{')depth++;else if(char==='}'&&--depth===0){try{objects.push(JSON.parse(raw.slice(start,index+1)));}catch{return false;}start=-1;}}
    if(start!==-1||objects.length!==run.questions.length)return false;
    const remaining=run.questions.map(field=>normal(field.question));
    for(const object of objects){if(typeof object.question!=='string'||typeof object.answer!=='string')return false;const index=remaining.indexOf(normal(object.question));if(index<0)return false;remaining.splice(index,1);}return true;
  }

  globalThis.AiAgentReplyFormat = { normal, completedJSON, completedAnswerObjects, matchesUserPrompt };
})();
