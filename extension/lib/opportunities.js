const OPPORTUNITIES_KEY = 'opportunities';
const SEARCHES_KEY = 'opportunitySearches';

export const OPPORTUNITY_STATUSES = {
  saved: 'Saved',
  applied: 'Applied',
  interviewing: 'Interviewing',
  offer: 'Offer',
  rejected: 'Rejected',
};

const text = (value, limit = 1000) => String(value ?? '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&quot;/gi, '"')
  .replace(/&#39;|&apos;/gi, "'")
  .replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, limit);
const multilineText = (value, limit = 5000) => String(value ?? '')
  .replace(/\r\n?/g, '\n')
  .replace(/[ \t]+/g, ' ')
  .replace(/\n{3,}/g, '\n\n')
  .trim()
  .slice(0, limit);

function safeHttpsUrl(value, { optional = false } = {}) {
  if (!value && optional) return '';
  let url;
  try { url = new URL(String(value)); } catch { throw new Error('Enter a valid HTTPS job link, or leave the link blank.'); }
  if (url.protocol !== 'https:') throw new Error('Job links must use HTTPS.');
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.+|ref|source|gh_src|campaign|trk)$/i.test(key)) url.searchParams.delete(key);
  }
  return url.toString();
}

function identifier() {
  return globalThis.crypto?.randomUUID?.()
    || `manual-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeOpportunity(input = {}) {
  const title = text(input.title || input.name, 240);
  const company = text(input.company || input.hiringOrganization, 200);
  if (!title || !company) throw new Error('A job title and company are required.');

  const url = safeHttpsUrl(input.url || input.sourceUrl, { optional: true });
  const status = Object.hasOwn(OPPORTUNITY_STATUSES, input.status) ? input.status : 'saved';
  return {
    id: text(input.id, 500) || url || identifier(),
    title,
    company,
    location: text(input.location, 240),
    description: text(input.description, 10000),
    employmentType: text(input.employmentType, 120),
    datePosted: text(input.datePosted, 80),
    url,
    sourceUrl: url,
    status,
    contactName: text(input.contactName, 160),
    emailDraft: multilineText(input.emailDraft),
    createdAt: Number(input.createdAt) || Date.now(),
    updatedAt: Number(input.updatedAt) || Date.now(),
  };
}

function walk(value, visit) {
  if (Array.isArray(value)) {
    for (const item of value) walk(item, visit);
    return;
  }
  if (!value || typeof value !== 'object') return;
  visit(value);
  for (const child of Object.values(value)) walk(child, visit);
}

function typedAsJobPosting(value) {
  const types = Array.isArray(value['@type']) ? value['@type'] : [value['@type']];
  return types.some(type => /(?:^|\/)jobposting$/i.test(String(type)));
}

function locationText(value) {
  if (!value) return '';
  if (Array.isArray(value)) return value.map(locationText).filter(Boolean).join(' · ');
  if (typeof value === 'string') return text(value, 240);
  const address = value.address || value;
  if (typeof address === 'string') return text(address, 240);
  return [
    address.addressLocality,
    address.addressRegion,
    address.postalCode,
    address.addressCountry?.name || address.addressCountry,
  ].map(part => text(part, 100)).filter(Boolean).join(', ');
}

export function extractOpportunity(jsonLdScripts, pageUrl) {
  const postings = [];
  for (const script of Array.isArray(jsonLdScripts) ? jsonLdScripts : [jsonLdScripts]) {
    if (!script) continue;
    try {
      walk(JSON.parse(String(script)), node => {
        if (typedAsJobPosting(node)) postings.push(node);
      });
    } catch {
      // Pages often contain unrelated or malformed JSON-LD; valid job records can still follow.
    }
  }

  const posting = postings[0];
  if (!posting) return null;
  const organization = Array.isArray(posting.hiringOrganization)
    ? posting.hiringOrganization[0]
    : posting.hiringOrganization;
  const rawUrl = typeof posting.url === 'string'
    ? posting.url
    : posting.mainEntityOfPage?.['@id'] || pageUrl;
  let jobUrl = rawUrl;
  try { jobUrl = new URL(String(rawUrl || ''), pageUrl).toString(); } catch { /* validation below reports unsupported links */ }
  const isRemote = /telecommute/i.test(String(posting.jobLocationType || ''));
  const location = locationText(posting.jobLocation)
    || locationText(posting.applicantLocationRequirements)
    || (isRemote ? 'Remote' : '');

  return normalizeOpportunity({
    title: posting.title || posting.name,
    company: organization?.name,
    location,
    description: posting.description,
    employmentType: Array.isArray(posting.employmentType)
      ? posting.employmentType.join(', ')
      : posting.employmentType,
    datePosted: posting.datePosted,
    url: jobUrl,
  });
}

const splitTerms = value => String(value || '')
  .split(/[,;\n|]+/)
  .map(term => text(term, 100))
  .filter(Boolean);

const words = value => new Set(
  String(value || '').toLowerCase().match(/[a-z0-9+#.]{3,}/g) || [],
);
const STOP_WORDS = new Set([
  'and', 'the', 'for', 'with', 'from', 'have', 'has', 'you', 'your', 'our',
  'are', 'this', 'that', 'will', 'who', 'their', 'about', 'into', 'using',
  'work', 'working', 'experience', 'years', 'year', 'role', 'team', 'company',
  'job', 'jobs', 'looking', 'seeking', 'build', 'built', 'based', 'across',
]);

function includesTerm(haystack, term) {
  const normalized = String(term || '').trim().toLowerCase();
  if (!normalized) return false;
  return haystack.toLowerCase().includes(normalized);
}

export function scoreOpportunity(job, profile = {}, targets = {}) {
  const skills = splitTerms(profile.applicationProfile?.skills);
  const experienceText = [
    profile.applicationProfile?.experience,
    profile.userBio,
    profile.resumeDigest,
  ].filter(Boolean).join(' ');
  if (!skills.length && !experienceText && !String(targets.roles || '').trim()) {
    return { score: null, label: 'Add profile details', evidence: [] };
  }

  const postingText = `${job.title || ''} ${job.description || ''}`;
  const matchedSkills = skills.filter(skill => includesTerm(postingText, skill)).slice(0, 4);
  const experienceWords = [...words(experienceText)]
    .filter(word => !STOP_WORDS.has(word) && includesTerm(postingText, word));
  const matchedExperience = experienceWords.slice(0, 4);
  const roles = splitTerms(targets.roles);
  const matchedRole = roles.find(role => includesTerm(job.title || '', role));
  const locationTarget = text(targets.where, 120);
  const locationMatches = Boolean(locationTarget && job.location
    && (includesTerm(job.location, locationTarget) || /\bremote\b/i.test(locationTarget) && /\bremote\b/i.test(job.location)));

  const evidence = [];
  if (matchedRole) evidence.push(`Target role: ${matchedRole}`);
  if (matchedSkills.length) evidence.push(`Skills: ${matchedSkills.join(', ')}`);
  if (matchedExperience.length) evidence.push(`Experience: ${matchedExperience.join(', ')}`);
  if (locationMatches) evidence.push(`Location: ${job.location}`);

  const score = Math.min(100,
    (matchedRole ? 35 : 0)
    + Math.min(matchedSkills.length * 15, 45)
    + Math.min(matchedExperience.length * 5, 15)
    + (locationMatches ? 5 : 0));
  return {
    score,
    label: score >= 65 ? 'Strong match' : score >= 30 ? 'Some overlap' : 'Explore',
    evidence: evidence.length ? evidence : ['No direct overlap found in the saved profile details'],
  };
}

function googleSearchUrl(query) {
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

export function buildOpportunitySearches(search = {}) {
  const roles = text(search.roles, 300);
  const companies = text(search.companies, 300);
  const location = text(search.location, 160);
  if (!roles && !companies) throw new Error('Add a role or company before searching.');

  const base = [roles, companies, location, search.when && text(search.when, 120)]
    .filter(Boolean).join(' ');
  const jobTerms = [roles, companies, location].filter(Boolean).join(' ');
  const locParam = location ? `&location=${encodeURIComponent(location)}` : '';
  const linkedIn = `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(jobTerms)}${locParam}`;

  return [
    { id: 'web', label: 'Search the web', url: googleSearchUrl(`${base} (jobs OR internships)`) },
    {
      id: 'company-careers',
      label: 'Company career pages & ATS boards',
      url: googleSearchUrl(`${base} (site:boards.greenhouse.io OR site:jobs.lever.co OR site:jobs.ashbyhq.com OR site:myworkdayjobs.com)`),
    },
    { id: 'linkedin', label: 'LinkedIn Jobs', url: linkedIn },
    {
      id: 'startup-boards',
      label: 'Startup & India job boards',
      url: googleSearchUrl(`${base} (site:wellfound.com/jobs OR site:internshala.com OR site:naukri.com)`),
    },
  ];
}

export function createColdEmailDraft(job, profile = {}, contactName = '') {
  const title = text(job.title, 160);
  const company = text(job.company, 160);
  if (!title || !company) throw new Error('A job title and company are needed to draft an email.');
  const name = text(profile.userName, 100);
  const recipient = text(contactName, 100) || 'Hiring Team';
  const pitch = text(profile.userBio, 420)
    || text(profile.applicationProfile?.experience, 300)
    || (profile.applicationProfile?.skills
      ? `My relevant skills include ${text(profile.applicationProfile.skills, 180)}.`
      : '');
  const subject = `Interest in ${title} at ${company}`;
  const paragraphs = [
    `Subject: ${subject}`,
    '',
    `Hello ${recipient},`,
    '',
    `I’m reaching out about the ${title} opportunity at ${company}.`,
  ];
  if (pitch) paragraphs.push('', pitch);
  if (job.url) paragraphs.push('', `I found the role here: ${job.url}`);
  paragraphs.push('', 'Would you be open to sharing who is best to speak with about the role?', '', 'Best,', name || '[Your name]');
  return paragraphs.join('\n');
}

export async function getOpportunities() {
  const stored = await chrome.storage.local.get(OPPORTUNITIES_KEY);
  return Array.isArray(stored[OPPORTUNITIES_KEY]) ? stored[OPPORTUNITIES_KEY] : [];
}

async function persistOpportunity(input, allowStatusChange) {
  const normalized = normalizeOpportunity(input);
  const list = await getOpportunities();
  const index = list.findIndex(item => item.id === normalized.id
    || (normalized.url && item.url && item.url === normalized.url));
  const now = Date.now();
  const existing = index >= 0 ? list[index] : null;
  const saved = {
    ...existing,
    ...normalized,
    id: existing?.id || normalized.id,
    status: existing && !allowStatusChange ? existing.status : normalized.status,
    emailDraft: allowStatusChange
      ? normalized.emailDraft
      : normalized.emailDraft || existing?.emailDraft || '',
    contactName: allowStatusChange
      ? normalized.contactName
      : normalized.contactName || existing?.contactName || '',
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  if (index >= 0) list[index] = saved;
  else list.unshift(saved);
  await chrome.storage.local.set({ [OPPORTUNITIES_KEY]: list });
  return saved;
}

export function saveOpportunity(input) {
  return persistOpportunity(input, false);
}

export async function updateOpportunity(id, patch) {
  const current = (await getOpportunities()).find(item => item.id === id);
  if (!current) throw new Error('This saved opportunity is no longer available. Refresh the list and try again.');
  return persistOpportunity({ ...current, ...patch, id }, true);
}

export async function deleteOpportunity(id) {
  const list = await getOpportunities();
  await chrome.storage.local.set({
    [OPPORTUNITIES_KEY]: list.filter(item => item.id !== id),
  });
}

export async function getOpportunitySearches() {
  const stored = await chrome.storage.local.get(SEARCHES_KEY);
  return Array.isArray(stored[SEARCHES_KEY]) ? stored[SEARCHES_KEY] : [];
}

export async function saveOpportunitySearch(input) {
  const normalized = {
    id: text(input.id, 200) || identifier(),
    roles: text(input.roles, 300),
    companies: text(input.companies, 300),
    location: text(input.location, 160),
    when: text(input.when, 120),
    createdAt: Number(input.createdAt) || Date.now(),
  };
  if (!normalized.roles && !normalized.companies) throw new Error('Add a role or company to save this search.');
  const searches = await getOpportunitySearches();
  const same = searches.findIndex(item => item.id === normalized.id
    || ['roles', 'companies', 'location', 'when'].every(key => item[key] === normalized[key]));
  let saved;
  if (same >= 0) searches[same] = { ...searches[same], ...normalized, id: searches[same].id };
  else searches.unshift(normalized);
  saved = same >= 0 ? searches[same] : searches[0];
  await chrome.storage.local.set({ [SEARCHES_KEY]: searches });
  return saved;
}

export async function deleteOpportunitySearch(id) {
  const searches = await getOpportunitySearches();
  await chrome.storage.local.set({
    [SEARCHES_KEY]: searches.filter(item => item.id !== id),
  });
}

export function opportunitiesToCsv(list) {
  const columns = ['title', 'company', 'location', 'url', 'status', 'employmentType', 'datePosted', 'createdAt', 'updatedAt', 'emailDraft'];
  const cell = value => {
    if (value == null) return '';
    if (typeof value === 'number') value = new Date(value).toISOString();
    const string = String(value);
    return /[",\n]/.test(string) ? `"${string.replace(/"/g, '""')}"` : string;
  };
  return [columns.join(','), ...list.map(item => columns.map(key => cell(item[key])).join(','))].join('\n');
}
