import {emptyProfile,normalizeProfile,profileToStudio} from './profile-model.js';
import {profileValues} from './profile-values.js';
import {phoneCountryCodes} from './phone-country-codes.js';
import {connectAddressFields} from './profile-address.mjs';
import {resumeUploadPayload,profileResumePreview,changedProfileSections} from './resume-profile-upload.mjs';
import {profileSections} from './profile-sections.js';

const resumeReviewPath=['resume','personal','education','experience','skills'];

export function mountAutofillProfile(root,{read,save,preview,close=()=>{},mode='popup',initialSection,previewPDF=profileResumePreview,styledPreview,navigateSection,onSaved}) {
  const doc=root.ownerDocument,make=(tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
  const paged=Boolean(navigateSection);
  let original=null,profile=null,busy=false,busyLabel='',active=paged?null:initialSection||(mode==='page'?'resume':'personal'),revision=null,pendingResume=null,changed=[],disposed=false,previewUrl=null,addressFields=null,previewRevision=0;
  let failedResumeFile=null;
  root.className='af-profile'+(mode==='page'?' af-profile-page':'')+(paged?' af-profile-paged':'');root.setAttribute('role',mode==='page'?'region':'dialog');if(mode!=='page')root.setAttribute('aria-modal','true');root.setAttribute('aria-label','Autofill profile settings');
  const layout=make('div','af-layout'),nav=make('nav','af-nav'),content=make('form','af-content'),footer=make('footer','af-footer'),message=make('p','af-message');
  const actions=make('div','af-footer-actions'),backButton=make('button','af-link','Back'),submitButton=make('button','af-primary','Save profile');
  nav.setAttribute('aria-label','Profile sections');message.setAttribute('role','status');backButton.type='button';backButton.hidden=true;
  submitButton.type='submit';submitButton.setAttribute('form','af-profile-form');content.id='af-profile-form';
  actions.append(backButton,submitButton);footer.append(message,actions);layout.append(nav,content);root.replaceChildren(layout,footer);
  let dismiss;
  if(!paged){
    const header=make('header','af-header'),heading=make('div'),title=make('h1',null,'Autofill profile'),subtitle=make('p',null,'Review the information used to fill your applications.');heading.append(title,subtitle);
    dismiss=make('button','af-close','×');dismiss.type='button';dismiss.setAttribute('aria-label','Close profile settings');dismiss.addEventListener('click',close);header.append(heading);if(mode!=='page')header.append(dismiss);
    const sidebarToggle=make('button','af-sidebar-toggle');sidebarToggle.type='button';sidebarToggle.setAttribute('aria-label','Collapse profile sidebar');sidebarToggle.setAttribute('aria-expanded','true');nav.id=`af-sidebar-${crypto.randomUUID()}`;sidebarToggle.setAttribute('aria-controls',nav.id);
    const sidebarIcon=doc.createElementNS('http://www.w3.org/2000/svg','svg');sidebarIcon.setAttribute('viewBox','0 0 24 24');sidebarIcon.setAttribute('fill','none');sidebarIcon.setAttribute('stroke','currentColor');sidebarIcon.setAttribute('stroke-width','1.8');sidebarIcon.setAttribute('aria-hidden','true');
    const outline=doc.createElementNS(sidebarIcon.namespaceURI,'rect');for(const [key,value]of Object.entries({x:3,y:4,width:18,height:16,rx:2}))outline.setAttribute(key,value);const divider=doc.createElementNS(sidebarIcon.namespaceURI,'path');divider.setAttribute('d','M9 4v16');sidebarIcon.append(outline,divider);sidebarToggle.append(sidebarIcon);header.prepend(sidebarToggle);
    sidebarToggle.addEventListener('click',()=>{nav.hidden=!nav.hidden;sidebarToggle.setAttribute('aria-expanded',String(!nav.hidden));sidebarToggle.setAttribute('aria-label',nav.hidden?'Expand profile sidebar':'Collapse profile sidebar');});
    root.prepend(header);
  }
  const reviewBanner=make('div','af-review-banner');reviewBanner.hidden=true;layout.before(reviewBanner);
  const previewKey=`preview/profile-resume-${crypto.randomUUID()}.pdf`;
  const reviewStep=()=>pendingResume?resumeReviewPath.indexOf(active):-1;
  function nextReviewSection(){
    const step=reviewStep();
    return step>=0?resumeReviewPath[step+1]:undefined;
  }
  backButton.addEventListener('click',()=>{
    const previous=resumeReviewPath[reviewStep()-1];
    if(previous&&!busy)openSection(previous);
  });
  function updateStatus(){
    const step=reviewStep(),previous=resumeReviewPath[step-1],next=nextReviewSection();
    backButton.hidden=!previous;backButton.disabled=busy||!previous;
    if(previous)backButton.setAttribute('aria-label',`Back to ${profileSections.get(previous)}`);
    submitButton.disabled=busy||!profile;
    submitButton.textContent=busy?busyLabel:next?'Next':original?'Save profile':'Create profile';
    if(next&&!busy)submitButton.setAttribute('aria-label',`Next, ${profileSections.get(next)}`);
    else submitButton.removeAttribute('aria-label');
    root.setAttribute('aria-busy',String(busy));
    for(const control of content.querySelectorAll('button,input,textarea,select'))control.disabled=busy;
    const uploadButton=content.querySelector('.af-upload-drop');
    if(uploadButton){uploadButton.querySelector('strong').textContent=busy?busyLabel:profile?.resumeData.resumeBase64||profile?.resumeData.cvJsonRaw||profile?.resumeData.cv?'Drop a new resume to replace it':'Drop your resume here';uploadButton.querySelector('.af-upload-description').textContent=busy?message.textContent:'or click to choose a file';uploadButton.disabled=busy||!preview;}
    for(const button of nav.children)button.disabled=busy;
    for(const button of nav.children){button.textContent=profileSections.get(button.dataset.section);if(changed.includes(button.dataset.section)){const dot=make('span','af-changed-dot');dot.title='Updated from resume';dot.setAttribute('aria-label','Updated from resume');button.append(dot);}}
    reviewBanner.hidden=!pendingResume;
    if(pendingResume){reviewBanner.replaceChildren(make('strong',null,pendingResume.attachOnly?'Resume ready to attach':'Resume review'));
      if(step>0)reviewBanner.append(make('span',null,`Step ${step} of ${resumeReviewPath.length-1}`));
      const discard=make('button','af-link','Discard upload');discard.type='button';discard.disabled=busy;discard.addEventListener('click',()=>{profile=pendingResume.previous;original=pendingResume.original;revision=pendingResume.revision;pendingResume=null;changed=[];previewUrl=null;message.textContent='Upload discarded. Your saved profile is unchanged.';updateStatus();renderSection();});reviewBanner.append(discard);}
  }
  function showProcess(label,description){busyLabel=label;message.textContent=description;updateStatus();}
  async function upload(file,{attachOnly=false}={}){
    if(busy||!profile||!file||!preview)return;
    busy=true;failedResumeFile=null;showProcess('Reading resume…','Reading and checking your resume file…');
    const previous=structuredClone(profile),previousOriginal=original,previousRevision=revision;
    let uploaded=false;
    try{
      const input=await resumeUploadPayload(file);if(disposed)return;
      if(attachOnly)showProcess('Preparing attachment…','Preparing your resume file for review…');
      else showProcess('Processing resume…','Processing your resume. Waiting for the parsing result…');
      const result=await preview({...input,profile:previous,expectedRevision:revision,...(attachOnly?{attachOnly:true}:{})});if(disposed)return;
      const discardTarget=pendingResume?{previous:pendingResume.previous,original:pendingResume.original,revision:pendingResume.revision}:{previous,original:previousOriginal,revision:previousRevision};
      profile=normalizeProfile(result.profile);original=result.expectedProfile;revision=result.revision;changed=changedProfileSections(discardTarget.previous,profile);previewUrl=null;
      pendingResume={...discardTarget,source:result.source,warnings:result.warnings||[],attachOnly};
      uploaded=true;message.textContent='Your resume is ready to review.';
    }catch(error){
      if(!disposed){
        if(error.code==='RESUME_PARSER_UNAVAILABLE')failedResumeFile=file;
        message.textContent=error.message;
      }
    }finally{
      busy=false;busyLabel='';
      if(!disposed){
        if(uploaded&&active!=='personal'){
          openSection('personal');
          if(paged)updateStatus();
        }else{
          renderSection();
          updateStatus();
        }
      }
    }
  }
  function resumeSection(){
    const resume=profile.resumeData,hasResume=!!(resume?.resumeBase64||resume?.cvJsonRaw||resume?.cv);
    const file=make('input');file.type='file';file.accept='.pdf,.docx';file.hidden=true;file.setAttribute('aria-label','Upload or replace resume');file.disabled=busy;file.addEventListener('change',()=>{void upload(file.files?.[0]);file.value='';});
    const drop=make('button','af-upload-drop');drop.type='button';drop.disabled=busy||!preview;drop.append(make('span','af-upload-symbol','↑'),make('strong',null,busy?busyLabel:hasResume?'Drop a new resume to replace it':'Drop your resume here'),make('span','af-upload-description',busy?message.textContent:'or click to choose a file'),make('small',null,'PDF · up to 1 MB / DOCX · up to 6 MiB'));
    drop.addEventListener('click',()=>file.click());drop.addEventListener('dragover',event=>{event.preventDefault();drop.classList.add('af-dragover');});drop.addEventListener('dragleave',()=>drop.classList.remove('af-dragover'));drop.addEventListener('drop',event=>{event.preventDefault();drop.classList.remove('af-dragover');void upload(event.dataTransfer?.files?.[0]);});content.append(file,drop);
    content.append(make('p','af-help',hasResume?'Replacing your resume updates this same profile. Review extracted details before saving.':'Upload a resume to build your profile, or enter your details in the other profile sections.'));
    if(failedResumeFile){
      const file=failedResumeFile,recovery=make('section','af-resume-file af-resume-recovery'),actions=make('div');
      const retry=make('button','af-link','Retry parsing'),attach=make('button','af-link','Attach file only');
      retry.type=attach.type='button';
      retry.addEventListener('click',()=>void upload(file));
      attach.addEventListener('click',()=>void upload(file,{attachOnly:true}));
      actions.append(retry,attach);recovery.append(make('strong',null,file.name),actions);content.append(recovery);
    }
    if(!hasResume)return;
    const card=make('section','af-resume-file'),text=make('div');text.append(make('strong',null,resume.fileName||'Current resume'),make('span',null,pendingResume?'Ready for review · not saved':'Current resume'));card.append(text);
    if(!styledPreview&&/\.pdf$/i.test(resume.fileName)){const show=make('button','af-link','Preview PDF');show.type='button';show.addEventListener('click',async()=>{show.disabled=true;try{
      previewUrl||=await previewPDF(profile,{key:previewKey});if(disposed||!previewUrl)return;
      const existing=content.querySelector('.af-resume-preview');if(existing){existing.remove();show.textContent='Preview PDF';return;}
      const frame=make('iframe','af-resume-preview');frame.title='Uploaded resume PDF';frame.src=previewUrl;card.after(frame);frame.scrollIntoView?.({block:'start',behavior:'instant'});show.textContent='Hide preview';
    }catch(error){message.textContent=error.message;}finally{show.disabled=false;}});card.append(show);}content.append(card);
    if(styledPreview){
      const version=++previewRevision,area=make('section','af-styled-resume'),loading=make('p','af-help','Preparing your resume in the default Resume Studio style…');loading.setAttribute('role','status');area.append(loading);content.append(area);
      void styledPreview(structuredClone(profile),{key:previewKey.replace(/\.pdf$/,`-${version}.pdf`),expectedRevision:revision}).then(url=>{
        if(disposed||version!==previewRevision||!content.contains(area)||!url)return;
        const frame=make('iframe','af-resume-preview');frame.title='Current resume · Resume Studio style';frame.src=url;area.replaceChildren(frame);
      }).catch(error=>{if(!disposed&&version===previewRevision&&content.contains(area)){loading.textContent=error.message;loading.setAttribute('role','alert');}});
    }
    if(resume.cvJsonRaw){const box=make('details','af-extraction-notes'),heading=make('summary',null,'Resume Studio CV JSON'),json=make('textarea','af-cv-json'),copy=make('button','af-link','Copy CV JSON');json.value=resume.cvJsonRaw;json.readOnly=true;json.rows=12;json.setAttribute('aria-label','Extracted Resume Studio CV JSON');copy.type='button';copy.addEventListener('click',async()=>{try{await doc.defaultView.navigator.clipboard.writeText(json.value);copy.textContent='Copied';}catch{box.open=true;json.focus();json.select();message.textContent='Select and copy the CV JSON below.';}});box.append(heading,copy,json);content.append(box);}
  }
  function field(group,label,parent,key,options){
    const wrap=make('label','af-field'),caption=make('span',null,label),input=make(options?'select':'input');
    input.name=key;input.setAttribute('aria-label',label);
    if(options){for(const option of [['','Not provided'],...options.map(value=>Array.isArray(value)?value:[value,value])]){const node=make('option',null,option[1]);node.value=String(option[0]);input.append(node);}input.value=String(parent[key]??'');}
    else{input.type=/email/i.test(key)?'email':'text';input.value=parent[key]??'';}
    const update=()=>{parent[key]=options&&['eligibilityUS','sponsorship','disability','veteran','hispanicOrLatino'].includes(key)?input.value==='true'?true:input.value==='false'?false:input.value||undefined:input.value;};
    input.addEventListener('change',update);if(!options)input.addEventListener('input',update);wrap.append(caption,input);group.append(wrap);return input;
  }
  function textarea(group,label,value,update){const wrap=make('label','af-field af-wide'),input=make('textarea');input.rows=4;input.value=value;input.setAttribute('aria-label',label);input.addEventListener('input',()=>update(input.value));wrap.append(make('span',null,label),input);group.append(wrap);}
  function checkbox(group,label,parent,key){
    const wrap=make('label','af-checkbox af-wide'),input=make('input');input.type='checkbox';input.name=key;input.checked=parent[key]===true;input.setAttribute('aria-label',label);
    input.addEventListener('change',()=>{parent[key]=input.checked;});wrap.append(input,make('span',null,label));group.append(wrap);
  }
  function listEditor(key,label,defaults,fields){
    for(const [index,item]of profile[key].entries()){
      const card=make('section','af-record'),top=make('div','af-record-top'),remove=make('button','af-link','Remove');remove.type='button';remove.addEventListener('click',()=>{profile[key].splice(index,1);renderSection();});top.append(make('h3',null,`${label} ${index+1}`),remove);card.append(top);
      for(const [caption,name,options]of fields){const input=field(card,caption,item,name,options);if(key==='educationData'&&name==='degree')input.addEventListener('change',()=>{delete item.degreeName;card.querySelector('.af-credential-note')?.remove();});}
      if(key==='jobData'){textarea(card,'Responsibilities & achievements',item.description||'',value=>item.description=value);checkbox(card,'Currently employed here',item,'currentlyWorkHere');}
      if(key==='educationData'){if(item.degreeName)card.append(make('p','af-credential-note af-wide','Qualification: '+item.degreeName));checkbox(card,'Currently attending',item,'currentlyAttending');}
      if(key==='languageData'){const current=field(card,'Fluent',item,'fluent',[[true,'Yes'],[false,'No']]);current.value=String(item.fluent);current.addEventListener('change',()=>item.fluent=current.value==='true');}
      content.append(card);
    }
    const add=make('button','af-link',`+ Add ${label.toLowerCase()}`);add.type='button';add.addEventListener('click',()=>{profile[key].push(structuredClone(defaults));renderSection();});content.append(add);
  }
  function renderSection(){
    addressFields?.dispose();addressFields=null;
    content.replaceChildren();
    if(paged){nav.hidden=active!==null;content.hidden=active===null;}
    else content.append(make('h2',null,profileSections.get(active)));
    for(const button of nav.children)button.setAttribute('aria-current',String(button.dataset.section===active));
    if(!profile||active===null)return;
    if(active==='resume'){resumeSection();return;}
    const grid=make('div','af-grid');content.append(grid);
    if(active==='personal'){
      for(const [label,key]of [['First name','firstName'],['Middle name','middleName'],['Last name','lastName']])field(grid,label,profile.nameData,key);
      field(grid,'Email',profile.contactData,'email');
      const phone=make('div','af-phone-row'),names=new Intl.DisplayNames(['en'],{type:'region'}),codes=[...phoneCountryCodes].sort((a,b)=>a.iso==='US'?-1:b.iso==='US'?1:names.of(a.iso).localeCompare(names.of(b.iso)));
      const selected={phoneCountry:profile.contactData.phoneCountry||codes.find(item=>item.code===profile.contactData.phoneCountryCode)?.iso||''};
      const country=field(phone,'Country code',selected,'phoneCountry',codes.map(item=>[item.iso,`${names.of(item.iso)} (${item.code})`]));country.name='phoneCountryCode';country.setAttribute('aria-label','Phone country code');
      if(profile.contactData.phoneCountryCode&&!selected.phoneCountry){const option=make('option',null,profile.contactData.phoneCountryCode);option.value='saved';country.append(option);country.value='saved';}
      country.addEventListener('change',()=>{const entry=codes.find(item=>item.iso===country.value);if(country.value==='saved')return;profile.contactData.phoneCountryCode=entry?.code||'';profile.contactData.phoneCountry=entry?.iso||'';});
      const phoneInput=field(phone,'Phone number',profile.contactData,'phoneNumber');phoneInput.type='tel';phoneInput.autocomplete='tel-national';grid.append(phone);
      const addressInputs={};for(const [label,key]of [['Street address','line1'],['Address line 2','line2'],['City','city'],['State / province','state'],['Postal code','postalCode']])addressInputs[key]=field(grid,label,profile.addressData,key);
      addressInputs.country=field(grid,'Country',profile.addressData,'country',profileValues.countries);
      addressFields=connectAddressFields({inputs:addressInputs,address:profile.addressData});
      for(const [label,key]of [['LinkedIn','linkedin'],['GitHub','github'],['Portfolio / website','personal']])field(grid,label,profile.websiteData,key);
      if(pendingResume?.warnings.length){
        const notes=make('details','af-extraction-notes'),list=make('ul');
        for(const warning of pendingResume.warnings)list.append(make('li',null,warning));
        notes.append(make('summary',null,'Extraction notes'),list);content.append(notes);
      }
    }
    if(active==='education')listEditor('educationData','Education',{school:'',degree:'',fieldOfStudy:'',startDate:'',endDate:'',gpa:'',currentlyAttending:false},[['School','school'],['Degree','degree',profileValues.degrees],['Field of study','fieldOfStudy'],['Start date (YYYY-MM)','startDate'],['End date (YYYY-MM)','endDate'],['GPA','gpa']]);
    if(active==='experience')listEditor('jobData','Experience',{jobTitle:'',company:'',location:'',startDate:'',endDate:'',currentlyWorkHere:false,description:''},[['Job title','jobTitle'],['Company','company'],['Location','location'],['Start date (YYYY-MM)','startDate'],['End date (YYYY-MM)','endDate']]);
    if(active==='skills'){
      textarea(grid,'Skills (one per line, up to 25)',profile.skillsData.join('\n'),value=>profile.skillsData=value.split('\n').map(value=>value.trim()).filter(Boolean));
      listEditor('languageData','Language',{language:'',proficiency:'',fluent:false},[['Language','language',profileValues.languages],['Proficiency','proficiency',profileValues.proficiencies]]);
    }
    if(active==='employment'){
      content.append(make('p','af-help','Optional answers. Leave a field blank to answer it yourself on the employer page.'));
      field(grid,'Gender',profile.employmentData,'gender',profileValues.genders);field(grid,'Ethnicity',profile.employmentData,'ethnicity',profileValues.ethnicities);
      for(const [label,key]of [['Authorized to work in the United States','eligibilityUS'],['Require visa sponsorship','sponsorship'],['Disability','disability'],['Veteran','veteran'],['Hispanic or Latino','hispanicOrLatino']])field(grid,label,profile.employmentData,key,[[true,'Yes'],[false,'No'],['undisclosed','Prefer not to disclose']]);
    }
    if(active==='preferences'){
      for(const [label,key]of [['Preferred job title','preferredRole'],['Expected salary','expectedSalary'],['Available start date','availableStartDate'],['Preferred location','preferredLocation']])field(grid,label,profile.employmentData,key);
      field(grid,'Work arrangement',profile.employmentData,'workArrangement',['Remote','Hybrid','On-site']);
      textarea(grid,'Additional application context',profile.employmentData.applicationContext||'',value=>profile.employmentData.applicationContext=value);
    }
    content.scrollTop=0;
  }
  function setSection(section){
    active=section;
    renderSection();
    updateStatus();
  }
  const openSection=navigateSection||setSection;
  for(const [id,label]of profileSections){const button=make('button',null,label);button.type='button';button.dataset.section=id;button.addEventListener('click',()=>openSection(id));nav.append(button);}
  content.addEventListener('submit',async event=>{event.preventDefault();if(busy||!profile)return;
    const next=nextReviewSection();
    if(next){openSection(next);return;}
    busy=true;showProcess('Saving profile…','Saving your reviewed profile and resume…');try{
    const result=await save({profile:normalizeProfile(profile),expectedProfile:original,importResume:!!pendingResume,mutationId:crypto.randomUUID()});if(disposed)return;original=structuredClone(result.candidate.profile);profile=structuredClone(original);revision=result.candidate.revision;pendingResume=null;changed=[];message.textContent='Profile saved. Your applications will use these details.';renderSection();
    onSaved?.();
  }catch(error){if(!disposed)message.textContent=error.message;}finally{busy=false;busyLabel='';if(!disposed)updateStatus();}});
  if(paged){message.textContent='Loading profile…';setSection(active);}
  const ready=read().then(result=>{if(disposed)return;original=result.candidate?.profile||null;revision=result.candidate?.revision??null;profile=normalizeProfile(original||emptyProfile());
    const projected=result.candidate?.document||profileToStudio(profile,'profile-editor');
    for(const [key,rows]of [['jobData',projected.companies],['educationData',projected.professionalProfile.education]])profile[key].forEach((row,index)=>{row.id||=rows[index]?.id;});
    if(paged)message.textContent='';else if(!original)active='resume';updateStatus();renderSection();if(mode!=='page')dismiss?.focus();}).catch(error=>{if(!disposed){message.textContent=error.message;submitButton.disabled=true;}});
  return {ready,upload,setSection,dispose(){disposed=true;failedResumeFile=null;addressFields?.dispose();}};
}
