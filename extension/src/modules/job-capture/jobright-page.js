// Chrome serializes this function into the Jobright tab. It only returns listing fields.
export async function jobrightPage(command, { id, listKey, action } = {}) {
  const route = /^\/jobs\/(recommend|search|liked|explore)\/?$/i.exec(location.pathname)?.[1]?.toLowerCase();
  if (!/(^|\.)jobright\.ai$/i.test(location.hostname) || !route) {
    throw Error('Open a Jobright jobs list or Explore chat.');
  }
  const explore = route === 'explore';
  function listIdentity() {
    const query = new URLSearchParams(location.search);
    for (const name of ['jobId', 'job_id', 'imp_id']) query.delete(name);
    query.sort();
    return location.pathname.replace(/\/$/, '') + '?' + query;
  }
  const pageKey = listIdentity();
  if (listKey && pageKey !== listKey) throw Error('The Jobright list changed. Start a new run from this list.');

  const list = () => document.querySelector(explore ? '[class*="results-scroll__"]' : '[data-newuser-touring-list],[class*="jobs-list-scrollable"]');
  const visible = node => node?.isConnected && node.getClientRects().length > 0 && !node.closest('[hidden],[aria-hidden="true"]');
  const validId = value => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
  const text = value => typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
  const para = value => typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim().slice(0, 100000) : '';
  const lines = value => (Array.isArray(value) ? value : [value]).flatMap(item => para(item).split('\n')).map(text).filter(Boolean).slice(0, 100);
  const label = node => text(node?.getAttribute('aria-label') || node?.textContent);
  const field = (node, selector) => text(node?.querySelector(selector)?.textContent);
  const companyOf = node => field(node, '[class*="company-name__"],[class*="companyName__"],[class*="heading-copy__"] p > strong');
  const roleOf = node => field(node, '[class*="job-title__"],[class*="jobTitle__"],h1,[class*="heading-copy__"] h3');
  const postingCompany = data => text(data?.companyResult?.companyName || data?.jobResult?.userCompanyName || data?.jobResult?.companyName);

  function posting(root, jobId) {
    // Explore cards carry their listing ID in the rendered card's props.
    const key = root && Object.keys(root).find(name => name.startsWith('__reactFiber$'));
    for (let fiber = key && root[key], steps = 0; fiber && steps < 14; fiber = fiber.return, steps++) {
      for (const props of [fiber.memoizedProps, fiber.alternate?.memoizedProps]) {
        for (const data of [props?.data, props?.dataSource, props?.jobInfo, props]) {
          const candidate = data?.jobResult?.jobId;
          if (validId(candidate) && (jobId === undefined || candidate === jobId)) return data;
        }
      }
    }
    return null;
  }

  function cards() {
    // Chat messages and links outside the job results pane aren't job cards.
    const container = list() || (explore ? null : document);
    const selector = explore ? '[data-index] > article' : '[data-newuser-touring-job-id],.job-card-flag-classname';
    return [...(container?.querySelectorAll(selector) || [])].filter(visible).flatMap(node => {
      const knownId = explore ? undefined : node.getAttribute('data-newuser-touring-job-id') || node.id;
      if (!explore && !validId(knownId)) return [];
      const data = posting(node, knownId);
      const id = knownId || data?.jobResult.jobId;
      return id ? [{ node, id, data }] : [];
    });
  }

  function readDetails(node, data) {
    const job = data?.jobResult || {};
    const original = [...(node?.querySelectorAll('a[href]') || [])].find(link => visible(link) && /^original job post\b/i.test(label(link)));
    const responsibilities = node?.querySelector('[class*="sectionContent"]:has([title="Responsibilities"])');
    const qualifications = node?.querySelector('#skills-section');
    const sectionLines = section => [...(section?.querySelectorAll('li,[class*="dotContent"]') || [])].map(item => text(item.textContent)).filter(Boolean);
    const qualificationsOf = type => sectionLines([...(qualifications?.querySelectorAll('h4') || [])]
      .find(title => label(title).toLowerCase() === type)?.parentElement);
    const originalUrl = text(job.originalUrl) || original?.href || '';
    return {
      company: postingCompany(data) || companyOf(node),
      role: text(job.jobTitle) || roleOf(node),
      salary: text(job.salaryDesc) || field(node, '[class*="salary-desc__"],[class*="job-metadata-item__"]:has([aria-label="salary"])'),
      originalUrl, applyUrl: text(job.applyLink),
      summary: para(job.jobSummary || data?.jdResponsibilitySummary || job.jdResponsibilitySummary || node?.querySelector('[class*="company-summary__"]')?.textContent),
      responsibilities: lines(job.coreResponsibilities ?? sectionLines(responsibilities)),
      required: lines(job.qualifications?.mustHave ?? job.skillSummaries ?? qualificationsOf('required')),
      preferred: lines(job.qualifications?.preferredHave ?? qualificationsOf('preferred')),
      description: para(job.jobDescription || node?.querySelector('[class*="job-description"]')?.textContent),
      structured: !!data,
    };
  }

  async function explorePosting() {
    try {
      // Read the posting in the current signed-in session while keeping the conversation open.
      const response = await fetch(`/jobs/info/${id}`, { credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(5000) });
      if (!response.ok) return null;
      const json = /<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i.exec(await response.text())?.[1];
      const data = json && JSON.parse(json).props?.pageProps?.dataSource;
      return data?.jobResult?.jobId === id ? data : null;
    } catch { return null; }
  }

  function fillDetails(initial, details) {
    for (const [name, value] of Object.entries(details || {})) {
      if (Array.isArray(value) ? value.length : value) initial[name] = value;
    }
    return initial;
  }

  const getScroller = () => {
    if (explore) return list();
    const card = cards().at(-1)?.node;
    for (let node = card?.parentElement || list(); node && node !== document.body; node = node.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) return node;
    }
    return document.scrollingElement;
  };
  if (command === 'list' || command === 'start' || command === 'advance') {
    const scroller = command === 'list' ? null : getScroller();
    const previous = scroller?.scrollTop || 0;
    if (command === 'start' && scroller) scroller.scrollTop = 0;
    if (command === 'advance' && scroller) {
      const limit = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      if (previous < limit) scroller.scrollTop = Math.min(limit, previous + Math.max(1, Math.floor(scroller.clientHeight * 0.75)));
    }
    if (command === 'advance') {
      const moved = !!scroller && scroller.scrollTop !== previous;
      // Explore loads its next batch through the results pane's scroll handler.
      if (explore && scroller && !moved) scroller.dispatchEvent(new window.Event('scroll'));
      const loading = explore && [...(scroller?.querySelectorAll('[class*="results-loading__"],[class*="load-more__"]') || [])].some(visible);
      return { moved, loading };
    }
    return { listKey: pageKey, rows: cards().map(({ node, id, data }) => ({ id, company: postingCompany(data) || companyOf(node) })) };
  }

  if (!validId(id)) throw Error('The Jobright listing ID is unavailable.');
  const currentCard = () => cards().find(card => card.id === id);
  const entry = currentCard();
  if (!entry) throw Error('The Jobright card is no longer visible.');
  const { node: card, data } = entry;

  const waitFor = async (read, timeout = 5000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 75));
    }
    return null;
  };
  if (command === 'details') {
    const initial = readDetails(card, data);
    if (initial.structured && initial.company && initial.role && initial.originalUrl &&
        (initial.description || initial.summary && initial.responsibilities.length && initial.required.length)) return initial;
    if (explore) {
      const full = await explorePosting();
      if (listIdentity() !== pageKey) throw Error('The Jobright conversation changed while reading this posting.');
      return fillDetails(initial, full && readDetails(null, full));
    }
    const link = card.querySelector('a[class*="job-card-link"]');
    if (!link || link.target && link.target !== '_self' || new URL(link.href).origin !== location.origin ||
        new URL(link.href).pathname !== `/jobs/info/${id}`) return initial;
    link.click();
    const detail = await waitFor(() => {
      const pane = [...document.querySelectorAll('[class*="jobDetailContent"]')].find(visible);
      if (!pane) return null;
      const data = posting(pane, id);
      const agreed = initial.role && initial.company && roleOf(pane) === initial.role && companyOf(pane) === initial.company;
      if (!data && !agreed) return null;
      const fields = readDetails(pane, data);
      return (fields.originalUrl || fields.applyUrl) && (fields.summary || fields.description || fields.responsibilities.length) ? fields : null;
    });
    return fillDetails(initial, detail);
  }

  if (command !== 'track' || !['remove', 'applied'].includes(action)) throw Error('Unknown Jobright action.');
  const names = action === 'remove' ? /^(?:Remove From List|Hide Job)$/i : /^(?:Already Applied|Mark as Applied)$/i;
  const buttons = 'button,[role="button"],[role="menuitem"]';
  const match = root => [...root.querySelectorAll(buttons)].find(node => visible(node) && !node.disabled && names.test(label(node)));
  let control = match(card);
  if (!control) {
    const menus = () => [...document.querySelectorAll('[class*="job-card-more-dropdown"]')].filter(visible);
    const trigger = card.querySelector('[aria-label="more-options"],button[aria-label="More options"]');
    if (!visible(trigger) || menus().length) throw Error('The Jobright card menu could not be selected.');
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    control = await waitFor(() => {
      const open = menus();
      return currentCard()?.node === card && open.length === 1 && match(open[0]);
    }, 2500);
    if (!control) {
      if (currentCard()?.node === card && menus().length === 1) trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      throw Error(`Jobright did not offer ${action === 'remove' ? 'Remove From List' : 'Already Applied'} on this card.`);
    }
  }
  if (currentCard()?.node !== card || listIdentity() !== pageKey) throw Error('The job changed before its status could be updated.');
  control.click();
  const updated = await waitFor(() => {
    const current = currentCard()?.node;
    return listIdentity() === pageKey && (!explore || visible(list())) && (!current || current.className.includes('job-card-fading-out'));
  });
  if (!updated) throw Error('Jobright did not confirm the tracking update.');
  return { updated: true };
}
