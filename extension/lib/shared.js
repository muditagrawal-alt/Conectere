// Shared by the background service worker and the side panel (both load ES modules).

// ─── Message options ──────────────────────────────────────────────────────────
export const MESSAGE_TYPES = [
  { id: 'Networking',    label: 'Networking',
    brief: 'Start a professional relationship. Ask to connect and, if it fits, for a short conversation about their work.' },
  { id: 'CoffeeChat',    label: 'Coffee chat',
    brief: 'Ask for 15 minutes to learn how they got into their role or company. Make it easy to say yes.' },
  { id: 'Referral',      label: 'Referral request',
    brief: 'Ask, directly but politely, whether they would consider referring the sender for a specific role, or point them to the right person. Make it easy to say no.' },
  { id: 'Job',           label: 'Job opportunity',
    brief: 'Express interest in roles on their team or at their company and ask if they are open to a short chat or can point to the hiring manager.' },
  { id: 'Collaboration', label: 'Collaboration',
    brief: 'Propose one concrete way to work together, and why it is worth their time.' },
  { id: 'FollowUp',      label: 'Follow-up',
    brief: 'A short, friendly follow-up to an earlier message that got no reply. Add one new piece of value. No guilt-tripping.' },
];

export const TONES = ['Formal', 'Neutral', 'Casual'];

export const FORMATS = {
  note:    { id: 'note',    label: 'Connection note' },
  message: { id: 'message', label: 'Message' },
  email:   { id: 'email',   label: 'Email' },
};

export const STATUSES = {
  drafted: { label: 'Drafted' },
  sent:    { label: 'Sent' },
  replied: { label: 'Replied' },
};

// Settings keys follow the pattern `${provider}Key` / `${provider}Model`.
export const PROVIDERS = {
  anthropic: { label: 'Claude', name: 'Claude (Anthropic)', defaultModel: 'claude-opus-5-5', keyHint: 'sk-ant-…', origin: 'https://api.anthropic.com/*' },
  openai:    { label: 'OpenAI', name: 'OpenAI',             defaultModel: 'gpt-5-mini',      keyHint: 'sk-…',     origin: 'https://api.openai.com/*' },
  gemini:    { label: 'Gemini', name: 'Gemini (Google)',    defaultModel: 'gemini-flash-latest', keyHint: 'AIza…', origin: 'https://generativelanguage.googleapis.com/*' },
  other:     { label: 'Other', name: 'Other (OpenAI-compatible)', defaultModel: '', keyHint: 'Provider API key', origin: '' },
};

export const DEFAULT_SETTINGS = {
  engine: 'free',             // 'free' = templates, no key; 'own' = user's own API key
  provider: 'anthropic',
  anthropicKey: '',
  openaiKey: '',
  geminiKey: '',
  otherKey: '',
  otherBaseUrl: '',
  otherModel: '',
  keyChecks: {},              // last "Save and test key" result per provider
  anthropicModel: PROVIDERS.anthropic.defaultModel,
  openaiModel: PROVIDERS.openai.defaultModel,
  geminiModel: PROVIDERS.gemini.defaultModel,
  userName: '',
  userBio: '',
  applicationProfile: {
    email: '',
    phone: '',
    location: '',
    employer: '',
    title: '',
    school: '',
    degree: '',
    skills: '',
    experience: '',
  },
  resumeBase64: '',
  resumeFileName: '',
  resumeDigest: '',           // short text summary of the resume (own-key mode), editable by the user
  resumeDigestFor: '',        // fingerprint of the resume the digest was made from
  noteLimit: 300,             // LinkedIn connection-note limit (lower on free accounts)
  followUpDays: 5,
  myStage: 'student',         // the sender's career stage, used to decide who is a peer and who is senior
  links: { resume: '', github: '', portfolio: '', linkedin: '', other: '' },
  targets: { roles: '', industries: '', people: [], where: '', when: '' },
  linksFromResume: '',        // fingerprint of the resume the links were last extracted from
  findScope: 'reachable',     // People → Find people who hire: 'connections' | 'reachable' (1st + 2nd) | 'all'
  onlyMessageable: false,     // People list: show only people you can message without an invite
  lastPrefs: { messageType: 'Networking', tone: 'Neutral', format: 'note', research: false, goal: '', address: 'auto', includeLinks: true },
};

export const TARGET_PEOPLE = {
  recruiters: 'Recruiters & HR',
  managers: 'Hiring managers',
  founders: 'Founders',
  engineers: 'Engineers / team members',
  alumni: 'Alumni',
};

// One line describing what the sender wants, for writing and research prompts.
export function targetsText(t) {
  if (!t) return '';
  const parts = [];
  if (t.roles) parts.push(`roles: ${t.roles}`);
  if (t.industries) parts.push(`industries/companies: ${t.industries}`);
  if (t.where) parts.push(`location: ${t.where}`);
  if (t.when) parts.push(`timing: ${t.when}`);
  if (t.people?.length) parts.push(`reaching out mainly to: ${t.people.map(p => TARGET_PEOPLE[p] || p).join(', ')}`);
  return parts.join('; ');
}

const normaliseEmail = value => String(value || '').trim().toLowerCase();

export function contactForPerson(person, contacts) {
  const key = profileKey(person?.url || person?.profileUrl || person?.key);
  const email = normaliseEmail(person?.email);
  return contacts.find(contact => {
    const contactKey = profileKey(contact.profileUrl || contact.id);
    return (key && contactKey === key) || (email && normaliseEmail(contact.email) === email);
  }) || null;
}

export function possibleContactMatch(person, contacts) {
  const normalise = value => String(value || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  const name = normalise(person?.name);
  const company = normalise(person?.company || person?.currentCompany || splitHeadline(person?.headline).company);
  if (!name || !company) return null;
  return contacts.find(contact => ['sent', 'replied'].includes(contact.status)
    && normalise(contact.name) === name && normalise(contact.company) === company) || null;
}

// ─── Suggesting people from a list page ───────────────────────────────────────
const PERSON_TYPES = [
  { id: 'recruiters', label: 'Recruiter / HR', re: /\b(?:recruit\w*|talent|hr|hrbp|chro|human resources?|people (?:partner|ops|operations|team|&\s*culture|and culture)|acquisition|staffing|sourc(?:er|ing)|headhunt\w*|campus|university relations)\b|\bTA\b/i, type: 'Job' },
  // Founders and CXOs decide on hires at startups, so they count as hiring managers too.
  { id: 'managers', label: 'Hiring manager', re: /\b(?:manager|head|director|vp|vice president|lead|principal|cto|ceo|coo|founder|co-?founder|engineering lead|team lead)\b/i, type: 'Referral' },
  { id: 'founders', label: 'Founder', re: /\b(?:founder|co-?founder|ceo|cto|coo|owner)\b/i, type: 'Job' },
  { id: 'engineers', label: 'Engineer', re: /\b(?:engineer\w*|developer|sde|swe|scientist|architect|programmer)\b/i, type: 'Referral' },
];
// "Hiring" / "We're hiring" in a headline means they're actively hiring: a bonus, not a job title.
const HIRING_RE = /\b(?:hiring|we're hiring|#hiring|open roles?)\b/i;
const STUDENTISH_RE = /\b(?:student|intern|internship|aspiring|pursuing|fresher|final[- ]year|b\.?\s?tech|learning)\b/i;
// A few common synonyms so "AI" also finds "Artificial Intelligence" or "GenAI".
const SYNONYMS = {
  ai: /\b(?:ai|artificial intelligence|gen ?ai|genai|llms?|agentic)\b/i,
  ml: /\b(?:ml|mle|machine learning)\b/i,
  fintech: /\b(?:fintech|payments?|banking|financial)\b/i,
  saas: /\b(?:saas|b2b)\b/i,
  data: /\b(?:data|analytics)\b/i,
  startup: /\b(?:startups?|founding|early[- ]stage)\b/i,
};
const KEYWORD_STOP = new Set(['and', 'or', 'the', 'a', 'an', 'in', 'at', 'for', 'of', 'to', 'with', 'e.g', 'eg', 'internship', 'internships', 'intern', 'interns', 'role', 'roles', 'job', 'jobs', 'position', 'positions', 'opportunity', 'opportunities', 'companies', 'company', 'remote']);

function targetKeywords(t) {
  const words = `${t?.roles || ''} ${t?.industries || ''}`.toLowerCase().split(/[^a-z0-9+#.]+/).filter(w => w.length >= 2 && !KEYWORD_STOP.has(w));
  return [...new Set(words.map(w => (w.endsWith('s') && w.length > 4 ? w.slice(0, -1) : w)))];
}

function keywordHit(word, text) {
  if (SYNONYMS[word]) return SYNONYMS[word].test(text);
  if (word.length >= 6) return new RegExp(`\\b${word.slice(0, Math.max(5, word.length - 3)).replace(/[.+#]/g, '\\$&')}`, 'i').test(text);
  return new RegExp(`\\b${word.replace(/[.+#]/g, '\\$&')}\\b`, 'i').test(text);
}

/**
 * Ranks a person from a list page against what the user is looking for.
 * The people types picked in Settings come first: someone of a picked type is always above someone who isn't.
 * Target words (roles, industries) then order people within that. Returns
 * { score, tier: 'good'|'maybe'|'other', reasons: [...], messageType, format }.
 */
// How many of the user's target words (roles, industries) appear in a piece of text.
export function targetMatches(text, targets) {
  return targetKeywords(targets).filter(w => keywordHit(w, String(text || ''))).length;
}

export function scorePerson(person, targets, contact) {
  const text = `${person.headline || ''} ${person.current || ''}`;
  const wanted = targets?.people?.length ? targets.people : ['recruiters', 'managers', 'founders'];
  const kinds = PERSON_TYPES.filter(p => p.re.test(text));
  const picked = kinds.find(k => wanted.includes(k.id));
  const kind = picked || kinds[0];
  const reasons = [];
  let score = 0;
  let messageType = kind?.type || 'Networking';
  const founderish = /\b(?:founder|co-?founder|ceo|cto|coo)\b/i.test(text);
  if (picked) { score += 10; reasons.push(picked.id === 'managers' && founderish ? 'Founder / CXO' : picked.label); }
  else if (kind) { reasons.push(kind.label); }
  const hits = targetKeywords(targets).filter(w => keywordHit(w, text) && !kinds.some(k => k.re.test(w)));
  score += Math.min(hits.length, 2) * 2;
  reasons.push(...hits.slice(0, 2).map(w => (w.length <= 4 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))));
  if (HIRING_RE.test(text)) { score += 2; reasons.push('Hiring'); }
  const student = STUDENTISH_RE.test(text);
  if (student) { score -= 3; reasons.push('Student / intern'); messageType = 'Networking'; }
  if (person.canMessage) { score += 1; reasons.push('Can message'); }
  // Only real contact (sent / replied) sinks someone; a draft keeps them where they are, marked "Drafted".
  const contacted = contact && contact.status !== 'drafted';
  if (contacted) { score -= 20; reasons.unshift(`Already ${contact.status}`); }
  else if (contact) { score -= 1; reasons.unshift('Drafted'); }
  let tier = 'other';
  if (picked && !student && !contacted) tier = 'good';
  else if ((picked && !contacted) || (!contacted && hits.length >= 2 && !student)) tier = 'maybe';
  return { score, tier, reasons, messageType, format: person.canMessage ? 'message' : 'note' };
}

// ─── Finding people who hire: LinkedIn people searches built from Settings ─────
// LinkedIn's people search returns nothing for long Boolean queries (checked live, Nov 2026); up to three terms for
// who plus two for the field works reliably, e.g. (recruiter OR "talent acquisition" OR HR) AND (AI OR fintech).
const SEARCH_TERMS = {
  recruiters: ['recruiter', '"talent acquisition"', 'HR'],
  managers: ['"engineering manager"', '"hiring manager"', 'CTO'],
  founders: ['founder', '"co-founder"', 'CEO'],
  engineers: ['"senior engineer"', '"staff engineer"', '"lead engineer"'],
  alumni: [],
};
const SEARCH_LABEL = { recruiters: 'Recruiters & HR', managers: 'Hiring managers', founders: 'Founders', engineers: 'Engineers who can refer' };
const FIELD_WORDS = /\b(?:ai|ml|genai|llm|data|nlp|machine learning|computer vision|backend|frontend|full[- ]stack|product|design|fintech|saas)\b/gi;

// Industry/field words for the AND (…) part, e.g. "AI startups, fintech, SaaS" → AI, fintech, SaaS.
function fieldTerms(targets) {
  const words = new Map();
  for (const part of `${targets?.industries || ''},${targets?.roles || ''}`.split(/[,;/|]/)) {
    for (const m of part.match(FIELD_WORDS) || []) words.set(m.toLowerCase(), /^(ai|ml|nlp|llm|saas|genai)$/i.test(m) ? m.toUpperCase().replace('GENAI', 'GenAI').replace('SAAS', 'SaaS') : m);
    const company = part.replace(/\b(?:e\.?g\.?|startups?|companies|company|internships?|roles?|engineering|engineer)\b/gi, '').trim();
    if (company && !FIELD_WORDS.test(company) && /^[A-Z][\w.&-]{2,}$/.test(company)) words.set(company.toLowerCase(), company); // a named company
    FIELD_WORDS.lastIndex = 0;
  }
  return [...words.values()].slice(0, 2);
}

/** One search per people type the user picked, e.g. ("tech recruiter" OR "talent acquisition" …) AND (AI OR fintech). */
export function hiringSearches(targets) {
  const types = (targets?.people?.length ? targets.people : ['recruiters', 'managers', 'founders']).filter(t => SEARCH_TERMS[t]?.length);
  const fields = fieldTerms(targets);
  return types.map(id => {
    const who = `(${SEARCH_TERMS[id].join(' OR ')})`;
    return { id, label: SEARCH_LABEL[id], who, keywords: fields.length ? `${who} AND (${fields.join(' OR ')})` : who, fields };
  });
}

// Who a search covers. Your own connections can be messaged for free (no invite, no Premium), so that scope
// searches every recruiter or manager you're connected to, whatever their industry; ranking still puts fit first.
export const FIND_SCOPES = {
  connections: { label: 'My connections', network: '["F"]', hint: "People you're already connected to. Message them for free: no invite or Premium needed." },
  reachable: { label: '1st + 2nd', network: '["F","S"]', hint: '2nd-degree people need a connection request (LinkedIn limits these each week).' },
  all: { label: 'Everyone', network: null, hint: 'Anyone on LinkedIn. Most will need a connection request first.' },
};

export function peopleSearchUrl(keywords, { page = 1, scope, reachable = true } = {}) {
  const params = new URLSearchParams({ origin: 'GLOBAL_SEARCH_HEADER' });
  if (keywords) params.set('keywords', keywords);
  const network = FIND_SCOPES[scope || (reachable ? 'reachable' : 'all')]?.network;
  if (network) params.set('network', network);
  if (page > 1) params.set('page', String(page));
  return `https://www.linkedin.com/search/results/people/?${params}`;
}

export const CONNECTIONS_URL = 'https://www.linkedin.com/mynetwork/invite-connect/connections/';

export function splitHeadline(headline) {
  if (!headline) return { title: '', company: '' };
  const at = headline.match(/^(.+?)\s+(?:at|@)\s+(.+?)(?:\s*[|·].*)?$/i);
  if (at) return { title: at[1].trim(), company: at[2].trim() };
  const parts = headline.split(/\s*[|·]\s*/);
  return { title: parts[0] || '', company: '' };
}

export const LINK_FIELDS = {
  resume: 'Resume',
  portfolio: 'Portfolio',
  github: 'GitHub',
  linkedin: 'LinkedIn',
  other: 'Other',
};

export const MY_STAGES = {
  student: 'Student, looking for internships',
  early: 'Early career (0-3 years)',
  experienced: 'Experienced (3+ years)',
};

const SETTINGS_KEYS = Object.keys(DEFAULT_SETTINGS);
export const isSettingsKey = k => SETTINGS_KEYS.includes(k);

// A job whose worker was stopped mid-run stays "running" in storage; treat it as dead after this long.
export const JOB_STALE_MS = 6 * 60 * 1000;
export const isJobActive = job => job?.status === 'running' && Date.now() - (job.updatedAt || 0) < JOB_STALE_MS;
const CONTACTS_KEY = 'contacts';
const MAX_CONTACTS = 200;
const DAY = 24 * 60 * 60 * 1000;

// ─── Settings ─────────────────────────────────────────────────────────────────
export async function getSettings() {
  const stored = await chrome.storage.local.get(SETTINGS_KEYS);
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    links: { ...DEFAULT_SETTINGS.links, ...(stored.links || {}) },
    applicationProfile: { ...DEFAULT_SETTINGS.applicationProfile, ...(stored.applicationProfile || {}) },
    targets: { ...DEFAULT_SETTINGS.targets, ...(stored.targets || {}) },
    lastPrefs: { ...DEFAULT_SETTINGS.lastPrefs, ...(stored.lastPrefs || {}) },
  };
}

export async function saveSettings(patch) {
  await chrome.storage.local.set(patch);
}

const providerOf = s => (PROVIDERS[s.provider] ? s.provider : 'anthropic');
export const keyField = s => `${providerOf(s)}Key`;
export const modelField = s => `${providerOf(s)}Model`;

export function activeModel(s) {
  return s[modelField(s)] || PROVIDERS[providerOf(s)].defaultModel;
}

export function activeApiKey(s) {
  return s[keyField(s)] || '';
}

// Recognises a pasted key so it's never sent to the wrong provider (a Gemini key under "Claude" used to fail with 401).
export function providerForKey(key) {
  const k = String(key || '').trim();
  if (/^sk-ant-/.test(k)) return 'anthropic';
  if (/^(?:AIza|AQ\.)/.test(k)) return 'gemini';
  if (/^sk-/.test(k)) return 'openai';
  return null;
}

// Migrate legacy provider/license settings into the standalone provider-key configuration.
export async function migrateLegacySettings() {
  const legacy = await chrome.storage.local.get(['userApiKey', 'engine', 'licenseKey', 'licenseCheck']);
  const s = await getSettings();
  const patch = {};
  const userApiKey = legacy.userApiKey;
  if (userApiKey) {
    const provider = providerForKey(userApiKey) || 'anthropic';
    patch.engine = 'own';
    patch.provider = provider;
    if (!s[`${provider}Key`]) patch[`${provider}Key`] = userApiKey;
  } else if (legacy.engine !== 'free' && legacy.engine !== 'own') {
    const availableProvider = Object.keys(PROVIDERS).find(provider => s[`${provider}Key`]);
    patch.engine = availableProvider ? 'own' : 'free';
    if (availableProvider) patch.provider = availableProvider;
  }
  if (Object.keys(patch).length) await saveSettings(patch);
  await chrome.storage.local.remove(['userApiKey', 'licenseKey', 'licenseCheck']);
  return Boolean(userApiKey);
}

// Moves a key that was saved under the wrong provider (before auto-detection existed) to where it belongs.
export async function repairMisfiledKeys() {
  const s = await getSettings();
  const patch = {};
  for (const p of Object.keys(PROVIDERS)) {
    if (p === 'other') continue;
    const key = s[`${p}Key`];
    const actual = providerForKey(key);
    if (!actual || actual === p) continue;
    patch[`${p}Key`] = '';
    if (!s[`${actual}Key`]) patch[`${actual}Key`] = key;
    if (s.provider === p) patch.provider = actual;
  }
  if (Object.keys(patch).length) await saveSettings(patch);
  return Object.keys(patch).length > 0;
}

export function isConfigured(s) {
  if (s.engine === 'free') return true;
  if (s.engine !== 'own' || !activeApiKey(s)) return false;
  return s.provider !== 'other' || Boolean(String(s.otherBaseUrl || '').trim() && String(s.otherModel || '').trim());
}

export function resumeFingerprint(s) {
  if (!s.resumeBase64) return '';
  return `${s.resumeFileName}:${s.resumeBase64.length}:${s.resumeBase64.slice(-32)}`;
}

// ─── Seniority + how to address someone ───────────────────────────────────────
const TOP_TITLE_RE = /\b(?:head|director|vp|vice[- ]president|chief|c[etfo]o|founder|co-?founder|partner|professor|principal|president|owner|managing|dean|chairman|chairperson)\b/i;
const SENIOR_TITLE_RE = /\b(?:senior|sr\.?|lead|manager|staff|architect|recruiter|talent|hr|hiring|consultant|specialist|scientist|engineer ii|engineer iii|sde[- ]?(?:2|3|ii|iii))\b/i;
const STUDENT_RE = /\b(?:student|intern|internship|trainee|fresher|undergrad(?:uate)?|aspiring|seeking|looking for|class of 20\d\d|final[- ]year|apprentice|b\.?\s?tech|b\.?\s?e\b|bsc|b\.?sc|m\.?\s?tech|new grad)\b/i;
const INTERN_RE = /\b(?:intern|internship|trainee|apprentice|student|volunteer)\b/i;

// Years since the person's first non-internship role, from the experience dates the reader found.
function yearsOfExperience(profile, now) {
  const starts = (profile.experienceEntries || [])
    .filter(e => !INTERN_RE.test(`${e.title} ${e.company || ''}`))
    .map(e => Number(((e.duration || '').match(/\b(?:19|20)\d{2}\b/) || [])[0]))
    .filter(Boolean);
  return starts.length ? now.getFullYear() - Math.min(...starts) : null;
}

/**
 * Is this person a peer of the sender or senior to them? Rules, in order:
 * leadership titles → senior; student/intern headlines → peer; years of experience; other senior titles.
 * Anyone we can't place is treated as senior, so the default is the respectful one.
 */
export function assessSeniority(profile, myStage = 'student', now = new Date()) {
  const title = [profile?.headline, profile?.currentTitle].filter(Boolean).join(' | ');
  const years = yearsOfExperience(profile || {}, now);
  const yrs = years == null ? '' : `, ~${years} yr${years === 1 ? '' : 's'} of experience`;
  const peerMax = { student: 1, early: 4, experienced: 99 }[myStage] ?? 1;
  const role = (profile?.currentTitle || profile?.headline || '').split('|')[0].trim().slice(0, 60);

  if (TOP_TITLE_RE.test(title)) return { level: 'senior', reason: `${role}${yrs}` };
  if (STUDENT_RE.test(title) && (years == null || years <= peerMax + 1)) return { level: 'peer', reason: `${role || 'Student'}${yrs}` };
  if (years != null) {
    if (years > peerMax + 1 || (myStage !== 'experienced' && SENIOR_TITLE_RE.test(title) && years > peerMax)) {
      return { level: 'senior', reason: `${role}${yrs}` };
    }
    if (myStage === 'experienced' || !SENIOR_TITLE_RE.test(title)) return { level: 'peer', reason: `${role}${yrs}` };
  }
  if (myStage === 'experienced') return { level: 'peer', reason: role };
  return { level: 'senior', reason: role || 'Experience not listed' };
}

// choice: 'auto' | 'name' | 'sir' | 'maam'. Returns 'name' | 'sir' | 'maam' | 'formal'
// ('formal' = senior, pronouns not on the profile; the writer picks Sir or Ma'am and the user can switch it).
// genderHint comes from how recommendations and the About section refer to the person ("She leads…").
export function resolveAddress(choice, seniority, pronouns, genderHint) {
  if (choice === 'name' || choice === 'sir' || choice === 'maam') return choice;
  if (seniority?.level === 'peer') return 'name';
  const g = pronouns === 'she' || pronouns === 'he' ? pronouns : genderHint;
  if (g === 'she') return 'maam';
  if (g === 'he') return 'sir';
  return 'formal';
}

// "Dear Ms. Raman," / "Hi Dr. Rao," : the honorific's period is part of the greeting, not its end.
const GREETING_RE = /^\s*(?:hi|hello|hey|dear|respected|greetings|good (?:morning|afternoon|evening))\b(?:\s+(?:mr|mrs|ms|miss|dr|prof)\.?)?[^\n,!.]{0,40}[,!.]?/i;
const FORMAL_WORD_RE = /\b(?:sir|ma'?am|madam)\b/i;

const SUBJECT_RE = /^\s*subject\s*:\s*(.+)\n+/i;

export function splitSubject(message) {
  const text = String(message || '');
  const m = text.match(SUBJECT_RE);
  return m ? { subject: m[1].trim(), body: text.slice(m[0].length) } : { subject: '', body: text };
}

export function joinSubject(subject, body) {
  return subject ? `Subject: ${subject}\n\n${body}` : body;
}

export function firstNameOf(name) {
  return String(name || '').replace(/^(?:dr|mr|mrs|ms|prof)\.?\s+/i, '').split(/\s+/)[0] || '';
}

// Makes the greeting match the chosen form of address.
export function applyGreeting(message, address, firstName) {
  const { subject, body } = splitSubject(message);
  return joinSubject(subject, greetBody(body, address, firstName));
}

function greetBody(message, address, firstName) {
  const text = String(message || '');
  const current = (text.match(GREETING_RE) || [''])[0];
  if (address === 'formal' && FORMAL_WORD_RE.test(current)) return text; // the writer already chose Sir or Ma'am
  const greeting = {
    name: `Hi ${firstName || 'there'},`,
    sir: 'Hello Sir,',
    maam: "Hello Ma'am,",
    formal: "Hello Sir/Ma'am,",
  }[address];
  if (!greeting) return text;
  return current ? text.replace(GREETING_RE, greeting) : `${greeting}\n${text}`;
}

// Which form the message actually uses, for the "Address as" control after writing.
export function detectAddress(message) {
  const g = (splitSubject(message).body.match(GREETING_RE) || [''])[0];
  if (/ma'?am|madam/i.test(g) && /\bsir\b/i.test(g)) return 'formal';
  if (/ma'?am|madam/i.test(g)) return 'maam';
  if (/\bsir\b/i.test(g)) return 'sir';
  return 'name';
}

// ─── Your links ───────────────────────────────────────────────────────────────
const LINK_LINE_RE = /^(?:resume|portfolio|github|linkedin|other|links?)\s*:/i;
const shortUrl = u => String(u).replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '');

// The links line added under a message. Notes get one link (it has to fit), messages a few, emails all of them.
export function linksText(links, format) {
  const order = format === 'email' ? ['resume', 'portfolio', 'github', 'linkedin', 'other']
    : format === 'message' ? ['resume', 'portfolio', 'github', 'other']
      : ['resume', 'portfolio', 'github'];
  const parts = order.filter(k => links?.[k]).map(k => `${LINK_FIELDS[k]}: ${shortUrl(links[k])}`);
  if (!parts.length) return '';
  if (format === 'note') return parts[0];
  return format === 'email' ? parts.join('\n') : parts.join(' | ');
}

export function stripLinks(message) {
  const lines = String(message || '').replace(/\s+$/, '').split('\n');
  while (lines.length && (LINK_LINE_RE.test(lines[lines.length - 1].trim()) || lines[lines.length - 1].includes(' | GitHub:'))) lines.pop();
  return lines.join('\n').replace(/\s+$/, '');
}

// Appends the links (idempotent). A note only gets a link if it still fits LinkedIn's limit.
export function appendLinks(message, links, format, noteLimit) {
  const base = stripLinks(message);
  const line = linksText(links, format);
  if (!line) return { message: base, added: false };
  const next = `${base}\n${format === 'note' ? '' : '\n'}${line}`;
  if (format === 'note' && [...next].length > noteLimit) return { message: base, added: false };
  return { message: next, added: true };
}

// Characters to keep free in a note so the link fits.
export function linkReserve(links, format) {
  return format === 'note' ? [...linksText(links, 'note')].length + 1 : 0;
}

export function findEmail(text) {
  const m = String(text || '').match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return m && !/linkedin\.com$/i.test(m[0]) ? m[0] : '';
}

// ─── Profile URLs ─────────────────────────────────────────────────────────────
// One canonical key per person: https://www.linkedin.com/in/<slug>/
export function profileKey(url) {
  if (!url) return null;
  const m = String(url).match(/linkedin\.com\/in\/([^/?#]+)/i);
  if (!m) return null;
  let slug = m[1];
  try { slug = decodeURIComponent(slug); } catch (_) { /* keep raw */ }
  return `https://www.linkedin.com/in/${slug.toLowerCase()}/`;
}

// The address to open: like profileKey but keeps the case, because member-ID addresses (/in/ACoAA…) are case-sensitive.
export function profileHref(url) {
  const m = String(url || '').match(/linkedin\.com\/in\/([^/?#]+)/i);
  return m ? `https://www.linkedin.com/in/${m[1]}/` : null;
}

// ─── Tracker (contacts) ───────────────────────────────────────────────────────
export async function getContacts() {
  const { [CONTACTS_KEY]: list } = await chrome.storage.local.get(CONTACTS_KEY);
  return Array.isArray(list) ? list : [];
}

async function writeContacts(list) {
  list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  await chrome.storage.local.set({ [CONTACTS_KEY]: list.slice(0, MAX_CONTACTS) });
}

export async function getContact(key) {
  return (await getContacts()).find(c => c.id === key) || null;
}

// Creates or updates a contact. Never downgrades status (a "sent" contact stays sent when re-drafted).
export async function upsertContact(key, patch) {
  if (!key) return null;
  const list = await getContacts();
  const now = Date.now();
  let c = list.find(x => x.id === key);
  if (!c) {
    c = { id: key, profileUrl: key, status: 'drafted', createdAt: now, history: [] };
    list.push(c);
  }
  const { historyEntry, clearFields = [], ...rest } = patch;
  // Missing fields never blank out what's already saved (e.g. a refine without the profile loaded).
  for (const [k, v] of Object.entries(rest)) if (v !== undefined && v !== null) c[k] = v;
  for (const field of clearFields) delete c[field];
  c.updatedAt = now;
  if (historyEntry) {
    c.history = [{ ...historyEntry, at: now }, ...(c.history || [])].slice(0, 10);
  }
  await writeContacts(list);
  return c;
}

export async function setContactStatus(key, status) {
  const current = await getContact(key);
  const now = Date.now();
  const patch = { status, pendingSend: false };
  if (status === 'drafted') patch.clearFields = ['sentAt', 'repliedAt'];
  if (status === 'sent') {
    patch.sentAt = now;
    if (current?.status === 'replied') patch.clearFields = ['repliedAt'];
  }
  if (status === 'replied') {
    patch.sentAt = current?.sentAt || now;
    patch.repliedAt = current?.repliedAt || now;
  }
  return upsertContact(key, patch);
}

// Moves a tracker entry when LinkedIn swaps a member-ID address for the person's own address.
export async function renameContact(fromKey, toKey) {
  if (!fromKey || !toKey || fromKey === toKey) return;
  const list = await getContacts();
  const from = list.find(c => c.id === fromKey);
  if (!from) return;
  const to = list.find(c => c.id === toKey);
  const merged = to ? { ...from, ...to, history: [...(to.history || []), ...(from.history || [])].slice(0, 10) } : { ...from };
  merged.id = toKey;
  merged.profileUrl = toKey;
  await writeContacts([...list.filter(c => c.id !== fromKey && c.id !== toKey), merged]);
}

export async function deleteContact(key) {
  await writeContacts((await getContacts()).filter(c => c.id !== key));
}

export function isFollowUpDue(c, followUpDays, now = Date.now()) {
  return c.status === 'sent' && c.sentAt && now - c.sentAt >= followUpDays * DAY;
}

export function daysAgo(ts, now = Date.now()) {
  if (!ts) return '';
  const d = Math.floor((now - ts) / DAY);
  if (d <= 0) return 'today';
  if (d === 1) return 'yesterday';
  return `${d} days ago`;
}

export function contactsToCsv(list) {
  const cols = ['name', 'headline', 'company', 'profileUrl', 'status', 'messageType', 'createdAt', 'sentAt', 'repliedAt', 'message'];
  const cell = v => {
    if (v == null) return '';
    if (typeof v === 'number') v = new Date(v).toISOString();
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...list.map(c => cols.map(k => cell(c[k])).join(','))].join('\n');
}

// Moves the old "Recent" list (v3.x, max 5 entries) into the tracker so existing users keep their history.
export async function migrateLegacyRecent() {
  const { recentContacts } = await chrome.storage.local.get('recentContacts');
  if (!Array.isArray(recentContacts) || !recentContacts.length) return 0;
  const list = await getContacts();
  let added = 0;
  for (const r of recentContacts) {
    const key = profileKey(r.profileUrl);
    if (!key || list.some(c => c.id === key)) continue;
    list.push({
      id: key, profileUrl: key, name: r.name, headline: r.headline, company: r.company,
      message: r.message, status: 'drafted', createdAt: r.timestamp || Date.now(), updatedAt: r.timestamp || Date.now(),
      history: r.message ? [{ message: r.message, at: r.timestamp || Date.now(), kind: 'generated' }] : [],
    });
    added++;
  }
  await writeContacts(list);
  await chrome.storage.local.remove('recentContacts');
  return added;
}
