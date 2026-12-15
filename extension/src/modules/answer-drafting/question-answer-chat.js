import {normalizeWritingPrompts,readWritingPrompts} from '../prompt-library/writing-prompts.mjs';
import {substitutePromptPlaceholders} from '../prompt-library/prompt-placeholders.js';
import {isChatGPTUnlinkedPage,jsonObjects,providerHome,providerUrl} from '../document-generation/generation-data.mjs';
import {createGenerationStore} from '../../services/documents/generation-store.mjs';
import {chatGPTReservations,chatGPTReplyTimeout,firstIdleProviderTab,navigateIdleChatGPTTab,providerAdapterScripts,providerTabs,selectChatGPTTab,tabDocument,tabUrl} from '../../platform/provider-chat/ai-tabs.mjs';

function supportedChatPage(value,provider){
  return Boolean(providerUrl(value,provider) || provider==='chatgpt'&&isChatGPTUnlinkedPage(value));
}
const pause=()=>new Promise(resolve=>setTimeout(resolve,250));
const replyTimeout=provider=>provider==='chatgpt'?chatGPTReplyTimeout:300000;
export function answerBatchPrompt(job,fields,id,writingPrompts){
  if(!Array.isArray(fields)||fields.length>500)throw Error('Select up to 500 questions.');
  const questions=fields.filter(field=>!field.filled&&field.type!=='file').map(field=>({id:field.key,question:String(field.label||'').slice(0,2000),type:field.type||'text',...field.multiple||field.type==='select-multiple'?{multiple:true}:{},required:!!field.required||/\*\s*$/.test(field.label||''),answer:String(field.answer||'').slice(0,10000),options:field.type==='checkbox'?[{value:'Yes',label:'Yes'},{value:'No',label:'No'}]:field.options||[]}));
  if(!questions.length||questions.some(field=>typeof field.id!=='string'||!field.id)||new Set(questions.map(field=>field.id)).size!==questions.length)throw Error('Select unanswered application questions.');
  const prompt=[`DOCUMENT_RUN:${id}`,substitutePromptPlaceholders(normalizeWritingPrompts(writingPrompts).autofill,job.input.promptValues||{}),
    ...job.input.autofillInstructions?['APPLICATION INSTRUCTIONS\n'+substitutePromptPlaceholders(job.input.autofillInstructions,job.input.promptValues||{})]:[],
    'Use only factual candidate information already in this conversation. If an essential fact is unknown, use exactly "Needs my answer". Preserve the required answer format below.',
    'Return one separate JSON object per question, in the original question order. Each object must contain only question and answer. Copy each question exactly. Include every question once, including repeated questions. Use double-quoted strings and escape any quotes or line breaks inside answers. Do not add an outer array, IDs, headings or commentary. Use this format:',
    ...questions.some(field=>field.multiple)?[`For a question with multiple=true, answer remains a string containing a JSON array of selected option values. For example: ${JSON.stringify({question:'Work arrangements',answer:JSON.stringify(['remote','hybrid'])})}. Choose only listed, enabled options. Single-select questions take one option value.`]:[],
    questions.map(field=>JSON.stringify({question:field.question,answer:'Your suggested answer'},null,2)).join('\n\n'),
    'JOB: '+JSON.stringify(job.input.job),'QUESTIONS: '+JSON.stringify(questions)].join('\n\n');
  if(prompt.length>200000)throw Error('This batch is too large. Select fewer questions.');
  return {prompt,questions};
}
function choiceAnswer(field,answer){
  if(!field.options?.length)return answer;
  if(field.multiple||field.type==='select-multiple') {
    let values;try{values=JSON.parse(answer);}catch{values=[answer];}
    if(!Array.isArray(values)||!values.length||values.some(value=>typeof value!=='string'))return '';
    const options=values.map(value=>field.options.find(option=>!option.disabled&&(option.value===value||option.label===value)));
    return options.every(Boolean)?JSON.stringify([...new Set(options.map(option=>option.value))]):'';
  }
  return field.options.find(option=>!option.disabled&&(option.value===answer||option.label===answer))?.value||'';
}
export function validateAnswerBatch(raw,run){
  if(run.outputFormat==='question-answer-objects'){
    const objects=jsonObjects(raw),remaining=[...run.questions];
    if(objects.length!==remaining.length)throw Error('The AI reply must include one question and answer block for every selected question.');
    return objects.map(item=>{
      if(typeof item.question!=='string'||typeof item.answer!=='string'||item.answer.length>10000||Object.keys(item).some(key=>!['question','answer'].includes(key)))throw Error('The AI returned an invalid question and answer block.');
      const index=remaining.findIndex(field=>field.question.replace(/\s+/g,' ').trim()===item.question.replace(/\s+/g,' ').trim());
      if(index<0)throw Error('The AI returned an unknown or duplicate question.');
      const [field]=remaining.splice(index,1);let answer=item.answer.trim(),needsUser=!answer||/^needs my answer$/i.test(answer);
      if(!needsUser){answer=choiceAnswer(field,answer);needsUser=!answer;}
      return {id:field.id,answer:needsUser?'':answer,needsUser};
    });
  }
  const matches=jsonObjects(raw).filter(value=>value?.requestId===run.jobId&&value?.runId===run.id);
  if(matches.length!==1)throw Error('The AI reply did not match this question batch. Open the chat to review it.');
  const value=matches[0],expected=new Map(run.questions.map(field=>[field.id,field])),seen=new Set();
  if(!Array.isArray(value.answers)||value.answers.length!==expected.size)throw Error('The AI reply must include every selected question.');
  return value.answers.map(item=>{
    const field=expected.get(item?.id);
    if(!field||seen.has(item.id)||typeof item.answer!=='string'||item.answer.length>10000||typeof item.needsUser!=='boolean')throw Error('The AI returned invalid or duplicate answers.');
    seen.add(item.id);let answer=item.answer.trim(),needsUser=item.needsUser||!answer;
    if(!needsUser){answer=choiceAnswer(field,answer);needsUser=!answer;}
    return {id:item.id,answer:needsUser?'':answer,needsUser};
  });
}
export async function sendQuestionBatch(run){
  const adapter=run.provider==='deepseek'?globalThis.AiAgentDeepSeekGeneration:globalThis.AiAgentChatGPTReply;
  if(!adapter)throw Error('The AI chat adapter is unavailable.');
  if (adapter.accessGate?.() === 'verification') throw Error('Complete browser verification in the ChatGPT tab, then try again.');
  if(adapter.login())return {ready:false};
  const editor=adapter.editor();if(!editor)return {ready:false};
  if (run.provider==='chatgpt'&&run.usesExistingTab===false) {
    const baseline=adapter.baseline();
    if (baseline.users||baseline.answers) return {ready:false};
  }
  if((editor.value??editor.innerText??editor.textContent??'').trim())throw Error('Your AI chat has an unsent draft. Send or clear it, then try again.');
  if(adapter.busy())throw Error('The AI chat is already generating a response. Wait for it to finish.');
  if(adapter.send)await adapter.send(run,{signal:new AbortController().signal,replaceDraft:false});
  else{
    const dom=globalThis.AiAgentGenerationDOM;dom.fill(editor,run.prompt);let submitted=false;
    for(let attempt=0;attempt<60;attempt++){
      await new Promise(resolve=>setTimeout(resolve,250));const current=adapter.editor();
      if(!current||dom.normal(dom.text(current))!==dom.normal(run.prompt)||dom.hasAttachment(current))throw Error('The AI composer changed. Your draft was preserved.');
      const control=adapter.control(current);if(attempt>=1&&control&&!dom.disabled(control)&&!adapter.busy()){control.click();submitted=true;break;}
    }
    if(!submitted)throw Error('The AI Send control is unavailable. Check the prepared draft in the chat.');
  }
  return {ready:true};
}
export function readQuestionBatch(run){
  const adapter=run.provider==='deepseek'?globalThis.AiAgentDeepSeekGeneration:globalThis.AiAgentChatGPTReply;
  if(!adapter)return {missing:true};
  const gate = adapter.accessGate?.();
  if (gate) throw Error(gate === 'verification' ? 'Complete browser verification in the ChatGPT tab.' : 'Sign in to ChatGPT in its browser tab.');
  if (run.url && adapter.conversation() !== run.url) throw Error('The AI tab moved away from this application’s conversation.');
  const answer=adapter.answer(run),objects=run.outputFormat==='question-answer-objects';
  if (answer.failure) throw Error('ChatGPT reported a connection, usage, or generation error. Check the chat before trying again.');
  if (adapter.settled) {
    adapter.clearSubmittedDraft(run, Boolean(answer.user && !answer.nextUser));
    const url = answer.user ? adapter.conversation() : null;
    const complete = Boolean((!objects || answer.user) && adapter.settled(run, answer));
    if (complete && !answer.raw) throw Error('ChatGPT finished, but the answers could not be read. Check the reply in the chat.');
    return {complete, raw: answer.raw, url};
  }
  const contentReady=objects&&!!answer.user&&globalThis.AiAgentGenerationDOM?.completedAnswerObjects?.(answer.raw,run)&&!adapter.busy(answer);
  return {complete:objects?!!answer.user&&(!!answer.complete||!!contentReady):!!answer.complete,raw:answer.raw};
}
export function createQuestionAnswerChat(browser,{
  readPromptValues=async job=>job.input.promptValues||{},
  readGenerations=globalThis.indexedDB ? createGenerationStore().summaries : async()=>[],
}={}){
  const key=id=>`apply-answer-batch:v1:${id}`,active=windowId=>`apply-answer-active:v1:${windowId}`;
  let starts=Promise.resolve();
  const checking=new Map();
  const save=run=>browser.storage.session.set({[key(run.id)]:run});

  async function connect(run, targetUrl) {
    const {provider, windowId}=run;
    const home=providerHome(provider);
    const reserve = async (tab, url) => {
      run.tabId = tab.id;
      await browser.storage.session.set({[key(run.id)]:run,[active(windowId)]:run.id});
      if (url) await navigateIdleChatGPTTab(tab,url,browser);
      else if (!tab.active) await browser.tabs.update(tab.id,{active:true});
    };
    if (provider === 'chatgpt') {
      return selectChatGPTTab(browser,async()=>{
        const {tabs:reserved,conversations}=await chatGPTReservations(browser,await readGenerations(),run.id);
        if (conversations.has(targetUrl)) throw Error('ChatGPT is already working in this application’s conversation.');
        const tabs=await providerTabs(provider,browser,windowId);
        const existing=targetUrl===home ? null : tabs.find(tab=>providerUrl(tabUrl(tab),provider,true)===targetUrl);
        if (existing && reserved.has(existing.id)) throw Error('ChatGPT is already working in this application’s conversation.');
        const idle=existing || await firstIdleProviderTab(provider,{browser,excludeTabIds:reserved,tabs});
        if (idle) await reserve(idle,providerUrl(tabUrl(idle),provider)===targetUrl?null:targetUrl);
        else await reserve(await browser.tabs.create({windowId,url:targetUrl,active:true}));
      });
    }
    const tabs=await browser.tabs.query({windowId}),existing=tabs.find(tab=>tab.url===targetUrl&&targetUrl!==home);
    const tab=existing?await browser.tabs.update(existing.id,{active:true}):await browser.tabs.create({windowId,url:targetUrl,active:true});
    run.tabId=tab.id;
    await browser.storage.session.set({[key(run.id)]:run,[active(windowId)]:run.id});
  }

  async function start(job,fields,windowId,conversationUrl){
    const activeId=(await browser.storage.session.get(active(windowId)))[active(windowId)],previous=activeId&&(await browser.storage.session.get(key(activeId)))[key(activeId)];
    const writing=await readWritingPrompts(browser);
    const promptJob=/{{[^{}]+}}/.test(writing.autofill+'\n'+(job.input.autofillInstructions||''))?{...job,input:{...job.input,promptValues:await readPromptValues(job)}}:job;
    const provider=(await browser.storage.local.get('chatProvider')).chatProvider==='deepseek'?'deepseek':'chatgpt',id=crypto.randomUUID(),batch=answerBatchPrompt(promptJob,fields,id,writing);
    if(previous&&['sending','waiting'].includes(previous.phase)&&Date.now()-previous.createdAt<replyTimeout(previous.provider)){
      if(previous.jobId===job.id&&previous.phase==='waiting'&&previous.provider===provider&&JSON.stringify(previous.questions)===JSON.stringify(batch.questions))return {id:previous.id,phase:previous.phase,provider:previous.provider};
      throw Error('An AI answer batch is already running in this window. Finish that batch before selecting different questions.');
    }
    const url=providerUrl(conversationUrl,provider,true),targetUrl=url||providerHome(provider);
    const run={id,jobId:job.id,windowId,provider,kind:'application-answers',questions:batch.questions,phase:'sending',createdAt:Date.now(),
      outputFormat:'question-answer-objects',...(provider==='chatgpt'?{url,targetUrl,usesExistingTab:Boolean(url)}:{})};
    // Run only this explicitly requested batch; polling never sends it again.
    try{
      await connect(run,targetUrl);
      const deadline=Date.now()+(provider==='chatgpt'?45_000:8000);
      while(Date.now()<deadline){
        const tab=await browser.tabs.get(run.tabId);
        if (provider==='chatgpt'&&(tab.pendingUrl||tab.status==='loading')) {await pause();continue;}
        if(!supportedChatPage(tabUrl(tab),provider))throw Error('Sign in to your AI chat, then try again.');
        if(provider==='chatgpt'&&providerUrl(tab.url,provider)!==targetUrl)throw Error('The ChatGPT tab moved away from the selected conversation.');
        const scripts=providerAdapterScripts(provider);
        const injected=await browser.scripting.executeScript({target:tabDocument(run.tabId),files:scripts});
        const target=tabDocument(run.tabId,injected?.[0]?.documentId);
        if (!run.sendIntentAt) {run.sendIntentAt=Date.now();await save(run);}
        const result=(await browser.scripting.executeScript({target,func:sendQuestionBatch,args:[{...run,prompt:batch.prompt}]}))[0]?.result;
        if(result?.ready){run.phase='waiting';await save(run);return {id,phase:run.phase,provider};}
        await pause();
      }
      throw Error('Sign in to the AI chat and wait for its message box, then try again.');
    }catch(error){run.phase='error';run.error=error.message;await save(run);throw error;}
  }
  async function readStatus(run) {
    const {id}=run;
    if((run.manualPrompt||run.manualAnswer)&&run.phase!=='complete'){run.phase='error';run.error='This batch used a retired copy mode. Start Draft answers with AI again.';delete run.manualPrompt;delete run.manualAnswer;delete run.initialClipboardHash;await save(run);}
    if(run.phase==='waiting')try{
      if(Date.now()-(run.sendIntentAt||run.createdAt)>replyTimeout(run.provider))throw Error('The AI reply timed out. Check the chat before trying again.');
      const tab=await browser.tabs.get(run.tabId);
      const chatgpt=run.provider==='chatgpt';
      if (chatgpt&&(tab.pendingUrl||tab.status==='loading')) return {id,phase:'waiting'};
      if (!supportedChatPage(tab.url,run.provider) || (run.url && providerUrl(tab.url,run.provider,true)!==run.url)) {
        throw Error('The AI chat tab changed or closed.');
      }
      const target=tabDocument(run.tabId);
      const reply=(await browser.scripting.executeScript({target,func:readQuestionBatch,args:[run]}))[0]?.result;
      if(reply?.missing){await browser.scripting.executeScript({target,files:providerAdapterScripts(run.provider)});return {id,phase:'waiting'};}
      if (chatgpt && (reply?.complete || reply?.url && !run.url)) {
        const current=await browser.tabs.get(run.tabId);
        if (current.pendingUrl || current.url!==tab.url) return {id,phase:'waiting'};
      }
      if(reply?.url&&!run.url&&providerUrl(tab.url,run.provider,true)===reply.url){run.url=reply.url;await save(run);}
      if(reply?.complete&&reply.raw){run.answers=validateAnswerBatch(reply.raw,run);run.phase='complete';await save(run);}
    }catch(error){run.phase='error';run.error=error.message;await save(run);}
    return {id,phase:run.phase,...run.phase==='complete'?{answers:run.answers}:{},...run.error?{error:run.error}:{}};
  }

  return {
    start(...args){
      const result=starts.then(()=>start(...args));
      starts=result.catch(()=>{});
      return result;
    },
    async status(id,windowId,jobId){
      const run=(await browser.storage.session.get(key(id)))[key(id)];
      if(!run||run.windowId!==windowId||run.jobId!==jobId)throw Error('This AI answer batch belongs to a different application.');
      let pending=checking.get(id);
      if (!pending) {
        pending=readStatus(run).finally(()=>checking.delete(id));
        checking.set(id,pending);
      }
      return pending;
    },
  };
}
