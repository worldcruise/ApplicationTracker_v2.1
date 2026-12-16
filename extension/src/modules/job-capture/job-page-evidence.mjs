// Serialized by chrome.scripting: keep this function independent of module scope.
export function collectJobEvidence(adapters, expandDescription = false) {
  const clean = value => String(value || '').replace(/\u00a0/g,' ').replace(/[ \t]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{3,}/g,'\n\n').trim();
  const documents = [], blockedFrames = [], visited = new Set();
  let descriptionExpanded = false;
  function inspect(doc, depth) {
    if (!doc?.documentElement || visited.has(doc) || depth > 3 || documents.length >= 8) return;
    visited.add(doc);
    const view = doc.defaultView;
    const roots = [doc];
    for (let i=0; i<roots.length && roots.length<25; i++) {
      for (const element of [...roots[i].querySelectorAll('*')].slice(0,12000)) {
        if (element.shadowRoot && !roots.includes(element.shadowRoot)) roots.push(element.shadowRoot);
      }
    }
    const query = selector => roots.flatMap(root => { try { return [...root.querySelectorAll(selector)]; } catch { return []; } });
    const visible = element => {
      if (element.closest('[hidden],[aria-hidden="true"]')) return false;
      const style = view.getComputedStyle(element);
      return style.display !== 'none' && style.visibility !== 'hidden' && (style.display === 'contents' || element.getClientRects().length > 0);
    };
    const cache = new WeakMap();
    function textOf(element) {
      if (!element || !visible(element)) return '';
      if (cache.has(element)) return cache.get(element);
      const parts = []; let size=0, nodes=0;
      const skip = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|INPUT|TEXTAREA|SELECT|BUTTON|NAV|FOOTER)$/;
      const block = /^(P|DIV|SECTION|ARTICLE|LI|UL|OL|H[1-6]|TR|BLOCKQUOTE|PRE)$/;
      function walk(node, level=0) {
        if (size > 100000 || nodes++ > 8000 || level > 50) return;
        if (node.nodeType === 3) { parts.push(node.data); size += node.length; return; }
        if (node.nodeType !== 1 || skip.test(node.tagName) || node.matches('[contenteditable]:not([contenteditable="false"])') || !visible(node)) return;
        if (node.tagName === 'BR') { parts.push('\n'); return; }
        const boundary = block.test(node.tagName);
        if (boundary) parts.push('\n');
        if (node.tagName === 'LI') parts.push('• ');
        for (const child of node.childNodes) walk(child,level+1);
        if (boundary) parts.push('\n');
      }
      walk(element);
      const text = clean(parts.join('')).slice(0,100000);
      cache.set(element,text);
      return text;
    }
    const first = (selectors, find = query) => {
      for (const selector of selectors || []) {
        for (const element of find(selector)) {
          if (!visible(element)) continue;
          const text = clean(element.tagName === 'IMG' ? element.alt : textOf(element)).split('\n')[0];
          const value = text || element.getAttribute('data-company-name');
          if (value && !/^(true|false)$/i.test(value)) return value.slice(0,300);
        }
      }
      return '';
    };
    const pageUrl = /^https?:/.test(doc.URL) ? doc.URL : doc.baseURI;
    let host = ''; try { host = new URL(pageUrl).hostname; } catch {}
    const adapter = adapters.find(item => new RegExp(item.host,'i').test(host)) ||
      adapters.find(item => item.signature && query(item.signature).some(visible));
    const hiringScope = adapter?.name === 'HiringCafe' ?
      query('[role="dialog"]').filter(node=>visible(node)&&node.querySelector('[data-testid="drawer-header-bar"]')).at(-1) : null;
    const linkedin = adapter?.name === 'LinkedIn';
    const params = host ? new URL(pageUrl).searchParams : new URLSearchParams();
    const currentJobId = params.get('currentJobId') || params.get('vjk') || params.get('jk') ||
      (adapter?.name === 'HiringCafe' && (params.get('job') || params.get('jobId')));
    function jobIdOf(pane) {
      const titleLink = linkedin ? pane?.querySelector('.job-details-jobs-unified-top-card__job-title a[href*="/jobs/view/"]') : null;
      return pane?.getAttribute('data-job-id') || pane?.getAttribute('data-jk') || titleLink?.href?.match(/\/jobs\/view\/(\d+)/)?.[1] || '';
    }
    const panes = adapter?.scope ? query(adapter.scope).filter(visible) : [];
    const scope = hiringScope || (currentJobId && panes.find(pane=>jobIdOf(pane)===currentJobId)) || panes[0];
    const paneJobId = jobIdOf(scope);
    const stalePane = Boolean(currentJobId && paneJobId && currentJobId !== paneJobId);
    const inPosting = selector => stalePane ? [] : scope ? [...scope.querySelectorAll(selector)] : query(selector);
    let linkedinDescription;
    if (linkedin && !stalePane) {
      linkedinDescription = adapter.description.flatMap(inPosting).find(visible);
      const heading = inPosting('h2,h3').find(node=>visible(node)&&/^about the job$/i.test(clean(node.textContent)));
      for (let section = heading?.parentElement, steps = 0; !linkedinDescription && section && steps < 5; section = section.parentElement, steps++) {
        linkedinDescription = [...section.querySelectorAll('[data-testid="expandable-text-box"]')].find(visible);
        if (section === scope) break;
      }
      if (expandDescription && !descriptionExpanded && linkedinDescription) {
        const descriptionSection = linkedinDescription.closest('.jobs-description__container,.jobs-description__content') || linkedinDescription.parentElement;
        const buttons = [...(descriptionSection?.querySelectorAll('button') || [])].filter(node => visible(node) &&
          !node.closest('form,[aria-haspopup]') && node.getAttribute('aria-expanded') !== 'true' &&
          /^(?:(?:see|show)\s+more(?:\s+(?:details|about the job))?|[…]+\s*more|\.{3}\s*more)$/i.test(clean(node.getAttribute('aria-label') || node.textContent)));
        if (buttons.length === 1 && !buttons[0].disabled) { buttons[0].click(); descriptionExpanded = true; }
      }
    }
    const evidence = {url:pageUrl, pageTitle:stalePane?'':doc.title || '', site:adapter?.name || '',
      selectedJobId:currentJobId || paneJobId || '', stalePane,
      role:first(adapter?.role,inPosting), company:first(adapter?.company,inPosting),
      semanticRole:first(['[itemprop="title"]','[data-job-title]','[data-testid="job-title"]'],inPosting),
      semanticCompany:first(['[itemprop="hiringOrganization"] [itemprop="name"]','[itemprop="hiringOrganization"]','[data-company-name]','[data-testid="company-name"]','.company-name'],inPosting),
      headings:inPosting('h1,h2').filter(visible).map(textOf).filter(Boolean).slice(0,12),
      salary:[...(adapter?.salary || []),'[data-testid="salary-range"]','[data-testid="compensation"]']
        .flatMap(inPosting).filter(visible).map(textOf).find(value=>/\d/.test(value))?.slice(0,300) || '',
      employmentType:(adapter?.employmentType || []).flatMap(inPosting).filter(visible).map(textOf).filter(Boolean).slice(0,12),
      meta:{}, structured:[], states:[], descriptions:[]};
    if(adapter?.name==='HiringCafe' && !stalePane) {
      const scope=hiringScope || doc.querySelector('main') || doc.body;
      const headings=[...scope.querySelectorAll(hiringScope ? 'h2.font-extrabold,h2[class*="text-3xl"],[data-testid="job-title"],h1' : '[data-testid="job-title"],h1')].filter(visible);
      const heading=headings.find(node=>!node.closest('nav,header,aside')&&!/^(?:hiring\s?cafe|ai(?:[- ]powered)? job search(?: engine)?)$/i.test(clean(textOf(node))));
      if(heading) {
        evidence.role=textOf(heading).split('\n')[0];
        const sibling=heading.nextElementSibling;
        let company='';
        if(sibling&&visible(sibling)) {
          const name=sibling.matches('.font-bold,[class*="font-bold"],[data-testid="company-name"]') ? sibling : sibling.querySelector(hiringScope ? '[data-testid="company-name"],.font-bold,span' : '[data-testid="company-name"],.font-bold,strong');
          if(name&&visible(name))company=textOf(name).replace(/^@\s*/,'');
        }
        if(!company) {
          const logo=heading.parentElement?.querySelector('img[alt]');
          if(logo&&visible(logo))company=clean(logo.alt).replace(/\s+logo$/i,'');
        }
        const localCompany=heading.parentElement?.querySelector('[data-testid="company-name"],[data-company-name],.company-name');
        evidence.company=company || textOf(localCompany);
        evidence.semanticCompany=evidence.company;
        // Keep a page-wide company marker from a recommended card out of a selected drawer.
        if(hiringScope) {
          const labelled=hiringScope.querySelector('[data-testid="company-name"],[data-company-name],.company-name');
          evidence.company=company || textOf(labelled);
          evidence.semanticCompany='';
        }
      }
    }
    if (!stalePane) {
      if (adapter?.name === 'Jobright') {
        const originalLinks = inPosting('a[href],button,[role="button"]').filter(node =>
          visible(node) && !node.closest('nav,footer') &&
          /^original job post(?:\s*[↗→])?$/i.test(clean(node.getAttribute('aria-label') || node.textContent)));
        evidence.originalPostingUrls = originalLinks.map(node =>
          node.closest('a[href]')?.href || node.getAttribute('data-href') || node.getAttribute('data-url')).filter(Boolean).slice(0,12);
      }
      const applyScope = scope || doc.querySelector('main,[role="main"],article');
      const links = applyScope ? applyScope.querySelectorAll('a[href],button[data-href],button[data-url]') : query('a[href],button[data-href],button[data-url]');
      evidence.applicationUrls = [...new Set([...links].filter(node => visible(node) && !node.closest('nav,footer,form') &&
        /^(?:(?:easy\s+)?apply(?:\s+(?:now|directly|for (?:this |the )?(?:job|position|role)))?|apply on (?:company|employer)(?: website| site)?)(?:\s*[↗→])?$/i.test(clean(node.getAttribute('aria-label') || node.textContent)))
        .map(node=>node.getAttribute('href') || node.getAttribute('data-href') || node.getAttribute('data-url')).filter(Boolean))].slice(0,12);
    }
    for (const key of ['og:title','og:site_name','twitter:title','description','company','author']) {
      const node = doc.querySelector(`meta[property="${key}"],meta[name="${key}"]`);
      if (!stalePane && node?.content) evidence.meta[key] = clean(node.content).slice(0,3000);
    }
    evidence.canonical = doc.querySelector('link[rel="canonical"]')?.href || '';
    // Only return job fields from JSON. Do not relay hydration/session objects.
    let scanned=0;
    const plain = value => typeof value==='string' ? value.trim() : '';
    const scalar = value => typeof value==='number' || typeof value==='string' ? String(value).slice(0,100) : '';
    const terms = value => (Array.isArray(value)?value:[value]).slice(0,40).flatMap(item=>
      plain(typeof item==='string'?item:item?.name || item?.text || item?.value).split(/[,;|\n]/)).map(item=>item.trim().slice(0,180)).filter(Boolean).slice(0,32);
    function experienceText(value) {
      return (Array.isArray(value)?value:[value]).slice(0,12).map(item=>{
        const text=plain(item) || plain(item?.description);
        if (text) return text;
        const months=scalar(item?.monthsOfExperience);
        if (!/^\d+(?:\.\d+)?$/.test(months) || Number(months)>1200) return '';
        if (Number(months)===0) return 'No experience required';
        if (Number(months)%12===0) return `${Number(months)/12} ${Number(months)===12?'year':'years'}`;
        return `${Number(months)} ${Number(months)===1?'month':'months'}`;
      }).filter(Boolean).join('\n').slice(0,1500);
    }
    function payFields(pay, currency) {
      if (typeof pay==='number') return {value:pay,currency:scalar(currency)};
      if (!pay || typeof pay!=='object' || pay.estimated===true || pay.isEstimated===true) return plain(pay).slice(0,300);
      const value=pay.value && typeof pay.value==='object' ? pay.value : pay;
      return {currency:scalar(pay.currency || currency), min:scalar(value.minValue ?? value.min), max:scalar(value.maxValue ?? value.max),
        value:scalar(value.value), period:scalar(value.unitText || value.period || value.interval || pay.interval)};
    }
    function jobObject(node, type) {
      const org = node.hiringOrganization;
      const information = node.job_information;
      const hiringCafe = adapter?.name==='HiringCafe' ? node.v5_processed_job_data : null;
      const company = typeof org==='string' ? org : org?.name || node.companyName || node.company_name ||
        (typeof node.company==='string' ? node.company : node.company?.name) || node.company_info?.name ||
        node.company_information?.name || information?.company_info?.name || hiringCafe?.company_name || node.enriched_company_data?.name || node.organization?.name;
      const title = node.title || node.jobTitle || node.job_title || information?.title || information?.job_title_raw || hiringCafe?.core_job_title;
      let description = node.jobDescription || node.job_description || node.descriptionHtml || information?.description ||
        information?.description_html || node.description || node.descriptionPlain || node.descriptionPlainText;
      if (!description && (node.jobSummary || node.jdResponsibilitySummary)) {
        const sections = [node.jobSummary || node.jdResponsibilitySummary];
        for (const [heading, values] of [['Responsibilities',node.coreResponsibilities],['Requirements',node.skillSummaries || node.qualifications?.mustHave],['Benefits',node.benefitsSummaries]]) {
          if (Array.isArray(values) && values.length) sections.push(`${heading}\n${values.filter(value=>typeof value==='string').map(value=>'• '+value).join('\n')}`);
        }
        description = sections.join('\n\n');
      }
      const ids = [node.identifier?.value || node.identifier,node.id,node._id,node.jobId,node.requisition_id,node.jobReqId,node.objectID,node.original_source_id]
        .map(scalar).filter(Boolean);
      const annual = /^(?:year|yearly|annual|annually)$/i.test(plain(hiringCafe?.listed_compensation_frequency));
      const listedPay = annual && hiringCafe?.listed_compensation_currency ? {
        min:hiringCafe.yearly_min_compensation,max:hiringCafe.yearly_max_compensation,currency:hiringCafe.listed_compensation_currency,period:'year',
      } : null;
      const value = { title:typeof title==='string' ? title.slice(0,500) : '', company:typeof company==='string' ? company.slice(0,300) : '',
        description:typeof description==='string' ? description.slice(0,100000) : '',
        url:(plain(node.url) || plain(node.jobUrl) || plain(node.job_url) || plain(node.hostedUrl) || plain(node.externalUrl)).slice(0,2000),
        id:ids.includes(currentJobId) ? currentJobId : ids[0] || '', type,
        employmentType:terms(node.employmentType || node.employment_type || node.timeType || node.categories?.commitment || information?.employment_type || hiringCafe?.commitment),
        requiredExperience:experienceText(node.experienceRequirements || node.requiredExperience || information?.experience_requirements),
        requiredSkills:terms(node.requiredSkills || node.skills || information?.required_skills),
        salary:payFields(node.baseSalary ?? node.salaryRange ?? node.salary ?? information?.salary ?? listedPay, node.salaryCurrency),
      };
      value.applicationUrl = (plain(node.applyUrl) || plain(node.applicationUrl) || plain(node.apply_url) ||
        plain(information?.apply_url) || (node.directApply === true ? value.url : '')).slice(0,2000);
      if (value.title && (value.description || type==='json-ld')) (type==='json-ld' ? evidence.structured : evidence.states).push(value);
    }
    function walkJson(node, type, level=0, refs=new Map()) {
      if (!node || typeof node!=='object' || level>20 || scanned++>12000) return;
      if (Array.isArray(node)) { for (const value of node) walkJson(value,type,level+1,refs); return; }
      if (type==='json-ld') {
        const types = [].concat(node['@type'] || []);
        if (types.some(value=>/(^|[/#])JobPosting$/.test(value))) {
          const orgRef = node.hiringOrganization?.['@id'];
          jobObject(orgRef && refs.has(orgRef) ? {...node,hiringOrganization:refs.get(orgRef)} : node,type);
        }
      } else jobObject(node,type);
      for (const value of Object.values(node)) if (value && typeof value==='object') walkJson(value,type,level+1,refs);
    }
    for (const script of query('script[type="application/ld+json"],script#__NEXT_DATA__,script[type="application/json"]')) {
      if (script.textContent.length > 2500000 || evidence.structured.length + evidence.states.length > 150) continue;
      try {
        const json = JSON.parse(script.textContent);
        const refs = new Map();
        const index = node => {
          if (!node || typeof node!=='object') return;
          if (Array.isArray(node)) { node.forEach(index); return; }
          if (node['@id']) refs.set(node['@id'],node);
          if (node['@graph']) index(node['@graph']);
        };
        index(json);
        walkJson(json,script.type==='application/ld+json' ? 'json-ld' : 'page-json',0,refs);
      } catch { /* Malformed metadata is not executable code. Continue with DOM. */ }
    }
    for (const scope of query('[itemscope][itemtype*="JobPosting"]').slice(0,40)) {
      const prop = name => {
        const element = scope.querySelector(`[itemprop="${name}"]`);
        return element?.getAttribute('content') || element?.getAttribute('href') || textOf(element);
      };
      const org = scope.querySelector('[itemprop="hiringOrganization"]');
      const orgName = org?.querySelector('[itemprop="name"]');
      const pay = scope.querySelector('[itemprop="baseSalary"]');
      const getPay = name => pay?.querySelector(`[itemprop="${name}"]`)?.getAttribute('content') || textOf(pay?.querySelector(`[itemprop="${name}"]`));
      evidence.structured.push({title:prop('title'),description:prop('description'),url:prop('url'),id:prop('identifier'),
        company:orgName?.getAttribute('content') || textOf(orgName) || textOf(org),type:'microdata',
        employmentType:prop('employmentType'),requiredExperience:experienceText(prop('experienceRequirements') || {monthsOfExperience:prop('monthsOfExperience')}),
        requiredSkills:terms([...scope.querySelectorAll('[itemprop="skills"]')].map(node=>node.getAttribute('content') || textOf(node))),
        salary:getPay('value') || getPay('minValue') || getPay('maxValue') ? {value:getPay('value'),min:getPay('minValue'),max:getPay('maxValue'),currency:getPay('currency') || prop('salaryCurrency'),period:getPay('unitText')} : prop('baseSalary'),
        applicationUrl:/^true$/i.test(prop('directApply'))?prop('url'):''});
    }
    const seen = new Set();
    function add(element, source, rank) {
      if (!element || seen.has(element) || evidence.descriptions.length >= 32) return;
      seen.add(element);
      const text = textOf(element);
      if (text.length < 60) return;
      const links = [...element.querySelectorAll('a')].reduce((total,link)=>total+(link.textContent?.length || 0),0);
      evidence.descriptions.push({text,source,rank,linkRatio:Math.min(1,links/text.length)});
    }
    const specific = [];
    if (linkedinDescription) add(linkedinDescription,'LinkedIn selected posting',100);
    for (const selector of adapter?.description || []) {
      const nodes = inPosting(selector).filter(visible).slice(0,5);
      for (const node of nodes) { add(node,adapter.name,90); specific.push(node); }
      if (nodes.length && !adapter.combine) break;
    }
    if (adapter?.combine && specific.length > 1) {
      const top = [...new Set(specific)].filter(node=>!specific.some(other=>other!==node && other.contains(node)));
      const text = clean(top.map(textOf).join('\n\n'));
      if (text.length >= 60) evidence.descriptions.unshift({text,source:adapter.name,rank:94,linkRatio:0});
    }
    for (const selector of ['[itemprop="description"]','[data-job-description]','[data-testid="job-description"]','[id*="job-description" i]','[class*="job-description" i]','[class*="jobDescription"]']) {
      for (const node of inPosting(selector).slice(0,5)) add(node,'semantic DOM',75);
    }
    for (const heading of inPosting('h2,h3,h4').slice(0,80)) {
      if (/responsibilit|qualification|requirements|about the role|what you.ll do|job description/i.test(heading.textContent || '')) {
        add(heading.parentElement,'section scan',45);
        const section=heading.parentElement?.parentElement;
        if (!scope || scope.contains(section)) add(section,'section scan',40);
      }
    }
    for (const node of inPosting('main,article,[role="main"],section').slice(0,30)) add(node,'main content',30);
    if (!stalePane) {
      if(hiringScope) add(hiringScope,'HiringCafe selected listing',90);
      else add(scope || doc.body,scope?'selected posting':'page body',10);
    }
    documents.push(evidence);
    for (const frame of query('iframe')) {
      try {
        if (frame.contentDocument?.documentElement) inspect(frame.contentDocument,depth+1);
        else if (/^https?:/.test(frame.src)) blockedFrames.push(frame.src);
      } catch { if (/^https?:/.test(frame.src)) blockedFrames.push(frame.src); }
    }
  }
  inspect(document,0);
  return {url:location.href,documents,descriptionExpanded,blockedFrames:blockedFrames.slice(0,8)};
}
