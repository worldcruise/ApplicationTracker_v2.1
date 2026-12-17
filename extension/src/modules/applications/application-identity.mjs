// Application identity is separate from queue duplicate detection. A wizard's
// route may change while its employer/requisition identity stays the same.
export function applicationUrl(value){
  try{const url=new URL(value);return /^https?:$/.test(url.protocol)&&!url.username&&!url.password?url:null;}catch{return null;}
}
export function applicationPageKey(value){
  const url=applicationUrl(value);if(!url)return '';
  for(const key of [...url.searchParams.keys()])if(/^(utm_.+|jr_id|trk|trackingId|refId|referral|source)$/i.test(key))url.searchParams.delete(key);
  url.searchParams.sort();url.pathname=url.pathname.replace(/\/+$/,'')||'/';return url.href;
}
export function applicationIdentity(value){
  const url=applicationUrl(value);if(!url)return null;
  const host=url.hostname.toLowerCase(),path=url.pathname.replace(/\/+$/,''),query=(...keys)=>keys.map(key=>url.searchParams.get(key)).find(Boolean),result=(provider,tenant,id)=>id?{provider,tenant,id,key:[provider,tenant,id].join(':')}:null;
  let match;
  if(/(^|\.)smartrecruiters\.com$/.test(host)){
    match=path.match(/^\/oneclick-ui\/company\/([^/]+)\/(?:job|publication)\/([^/]+)/i);
    if(match)return result('smartrecruiters',match[1].toLowerCase(),match[2].replace(/^(\d+)-.*$/,'$1'));
    match=path.match(/^\/([^/]+)\/(\d+)(?:-[^/]*)?(?:\/.*)?$/);
    if(match)return result('smartrecruiters',match[1].toLowerCase(),match[2]);
  }
  if(/(^|\.)greenhouse\.io$/.test(host)){
    match=path.match(/^\/([^/]+)\/jobs\/([^/]+)/);return /\/embed\//.test(path)?result('greenhouse',query('for'),query('token')):match?result('greenhouse',match[1],match[2]):null;
  }
  if(/(^|\.)lever\.co$/.test(host)&&(match=path.match(/^\/([^/]+)\/([^/]+)(?:\/(?:apply|thanks))?$/)))return result('lever',host+'/'+match[1],match[2]);
  if(/(^|\.)myworkday(?:jobs(?:-impl)?|site)?\.com$/.test(host)&&(match=path.match(/^(.*?\/job\/.+?)(?:\/apply(?:\/.*)?)?$/)))return result('workday',host,match[1]);
  if(/(^|\.)icims\.com$/.test(host)&&(match=path.match(/^\/jobs\/(\d+)(?:\/|$)/)))return result('icims',host,match[1]);
  if(/(^|\.)adp\.com$/.test(host))return result('adp',host+'/'+(query('cid','client','ncsp')||path.split('/')[1]),query('jobId','jobid','reqId','_reqID','r'));
  if(/\.oraclecloud\.com$/.test(host)&&(match=path.match(/^\/hcmUI\/CandidateExperience\/([^/]+)(?:\/sites\/([^/]+))?\/(?:job|jobs\/preview)\/([^/]+)/)))return result('oracle',host+'/'+match[1]+'/'+(match[2]||'jobsearch'),match[3]);
  if(host==='apply.workable.com'&&(match=path.match(/^\/([^/]+)\/j\/([^/]+)/)))return result('workable',host+'/'+match[1],match[2]);
  if(/(^|\.)ashbyhq\.com$/.test(host)&&(match=path.match(/^\/([^/]+)\/([^/]+)/)))return result('ashby',host+'/'+match[1],match[2]);
  if(/(^|\.)linkedin\.com$/.test(host))return result('linkedin',host,query('currentJobId')||path.match(/\/jobs\/view\/(\d+)/)?.[1]);
  if(query('jobId','jobid','job_id','reqId','requisitionId','pid','token'))return result('query',url.origin+'/'+path.replace(/\/(?:apply|application|step[^/]*)\b.*$/i,'')+'/'+(query('cid','company','tenant','clientId','for')||''),query('jobId','jobid','job_id','reqId','requisitionId','pid','token'));
  match=path.match(/^(.*?\/(?:jobs?|positions?|postings?)\/[^/]+)(?:\/(?:apply|application|step[^/]*|confirmation|thanks|submitted)(?:\/.*)?)?$/i);
  if(match)return result('path',url.origin,match[1]);
  const fallback=new URL(applicationPageKey(url.href));fallback.pathname=path.replace(/\/(?:apply|application)\/?$/i,'')||'/';
  return result('page',url.origin,fallback.pathname+fallback.search+fallback.hash);
}
export function sameApplicationUrl(left,right){
  if(!applicationPageKey(left)||!applicationPageKey(right))return false;
  const a=applicationIdentity(left),b=applicationIdentity(right);return a&&b&&a.key===b.key||applicationPageKey(left)===applicationPageKey(right);
}
export function applicationSessionUrls(session){
  return [session?.listingUrl,session?.applicationUrl,session?.targetUrl,...session?.visitedUrls||[]].filter(Boolean);
}
export function applicationSessionDetails(session){
  if(!session)return null;
  const {id,jobId,candidateId,tabId,phase,listingUrl,applicationUrl,targetUrl,visitedUrls,navigationIntent}=session;
  return {id,jobId,candidateId,tabId,phase,listingUrl,applicationUrl,targetUrl,visitedUrls,navigationIntent};
}
export function matchesApplicationSession(session,url,tabId){
  return !!session&&session.phase!=='cancelled'&&(!Number.isInteger(tabId)||session.tabId===tabId)&&
    [session.listingUrl,session.applicationUrl,...session.visitedUrls||[]].some(saved=>sameApplicationUrl(saved,url));
}
function sameRegistrationSite(previous, next) {
  if (next.protocol !== 'https:' || previous?.origin !== next.origin) return false;
  if (/(^|\.)myworkday(?:jobs(?:-impl)?|site)?\.com$/.test(next.hostname)) {
    const sitePath = path => path.replace(/^\/[a-z]{2}-[a-z]{2}(?=\/)/i, '');
    const site = sitePath(previous.pathname).match(/^(.*?)\/job\//i)?.[1];
    const account = sitePath(next.pathname).match(/^(.*?)\/(?:login|createAccount|register)\/?$/i);
    return !!account && site === account[1];
  }
  if (/\.ultipro\.(?:com|ca)$/.test(next.hostname)) {
    const board = previous.pathname.match(/^(\/[^/]+\/JobBoard\/[^/]+)\//i)?.[1];
    const account = next.pathname.match(/^(\/[^/]+\/JobBoard\/[^/]+)\/Account\/Register\/?$/i);
    return !!board && board.toLowerCase() === account?.[1].toLowerCase();
  }
  return false;
}
const applicationStepPath = /\/(?:apply|application|login|signin|auth|account|register|questions|questionnaire|profile|review|step[-_]?\d*|steps|confirmation|thanks|thank-you|submitted|success|complete|jobTasks)(?:\/|$)/i;

export function isApplicationTransition(session,url,now=Date.now()){
  const next=applicationUrl(url);if(!next)return false;
  if(matchesApplicationSession(session,url))return true;
  if ([session.applicationUrl, session.listingUrl].some(saved => sameRegistrationSite(applicationUrl(saved), next))) return true;
  const intent=session.navigationIntent,previous=applicationUrl(intent?.fromUrl||session.targetUrl);
  if(!intent||!previous||now<intent.at||now-intent.at>120000)return false;
  const a=applicationIdentity(previous.href),b=applicationIdentity(next.href);
  const handoff=applicationUrl(intent.targetUrl),destination=handoff&&applicationIdentity(handoff.href);
  if(intent.kind==='apply'&&destination&&b&&destination.provider!=='page'&&destination.provider===b.provider&&destination.key!==b.key)return false;
  // An explicit Apply handoff can lead to a different ATS. Next must not bind
  // another known requisition simply because it shares the employer's host.
  if(intent.kind!=='apply'&&a&&b&&a.provider===b.provider&&a.provider!=='page'&&a.key!==b.key)return false;
  const established=[session.listingUrl,session.applicationUrl,...session.visitedUrls||[]].map(applicationIdentity).find(identity=>identity&&identity.provider!=='page'&&identity.provider===b?.provider);
  if(intent.kind!=='apply'&&established&&established.key!==b.key)return false;
  if(intent.targetUrl&&applicationPageKey(intent.targetUrl)===applicationPageKey(url))return true;
  return (previous.origin===next.origin||intent.kind==='apply'&&handoff?.origin===next.origin)&&(applicationStepPath.test(next.pathname)||next.pathname===previous.pathname);
}
export function confirmationRoute(value){
  const url=applicationUrl(value);return !!url&&(/\/(?:confirmation|thanks|thank-you|submitted|success|complete|completed)(?:\/|$)/i.test(url.pathname)||/\/jobTasks\/completed\/application/.test(url.pathname));
}

// Capture can stay out of an application's way without granting permission to
// fill or record a submission on an unverified page.
export function matchesApplicationFollowUp(session,url,tabId){
  if(!session||session.phase==='cancelled'||!Number.isInteger(tabId)||session.tabId!==tabId)return false;
  if(sameApplicationUrl(session.targetUrl,url)||isApplicationTransition(session,url))return true;
  const next=applicationUrl(url),previous=applicationUrl(session.targetUrl||session.applicationUrl);
  if(!next||applicationIdentity(url)?.provider!=='page')return false;
  const finishing=['submitting','submission-pending','submitted'].includes(session.phase);
  if(finishing&&confirmationRoute(url))return applicationSessionUrls(session).some(saved=>applicationUrl(saved)?.origin===next.origin);
  return previous?.origin===next.origin&&(applicationStepPath.test(previous.pathname)||confirmationRoute(previous.href))&&applicationStepPath.test(next.pathname);
}
