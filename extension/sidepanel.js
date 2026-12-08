// sidepanel.js: UI only. Jobs run in background.js and are rendered from chrome.storage.session,
// so closing the panel, switching tabs or clicking into LinkedIn never loses a result.
import {
  MESSAGE_TYPES, TONES, FORMATS, PROVIDERS, STATUSES,
  getSettings, saveSettings, isSettingsKey, isConfigured, activeModel, activeApiKey, isJobActive, keyField, modelField, providerForKey, repairMisfiledKeys, migrateLegacySettings,
  profileKey, getContacts, getContact, upsertContact, setContactStatus, deleteContact,
  isFollowUpDue, daysAgo, contactsToCsv, resumeFingerprint,
  MY_STAGES, LINK_FIELDS, TARGET_PEOPLE, splitSubject, scorePerson, contactForPerson, possibleContactMatch, renameContact, hiringSearches, peopleSearchUrl,
  FIND_SCOPES, CONNECTIONS_URL, applyGreeting, detectAddress, firstNameOf,
} from './lib/shared.js';
import { otherProviderOrigin } from './lib/other.js';
import { extractPdfLinks, classifyLinks } from './lib/pdflinks.js';
import { extractResumeProfileLocally } from './lib/resume-import.js';
import { resolveCurrentTabUrl } from './lib/current-tab.js';
import {
  OPPORTUNITY_STATUSES, buildOpportunitySearches, createColdEmailDraft, extractOpportunity,
  getOpportunities, saveOpportunity, updateOpportunity, deleteOpportunity,
  getOpportunitySearches, saveOpportunitySearch, deleteOpportunitySearch, scoreOpportunity, opportunitiesToCsv,
} from './lib/opportunities.js';
import { findListDraftHit, shouldCarryMemberIdState } from './lib/draft-matching.js';

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const state = {
  settings: null,
  tabId: null,
  tabUrl: '',
  key: null,            // canonical profile URL of the active tab, or null
  preview: null,        // light top-of-page read for the person card
  job: null,            // generation job for this profile (from storage.session)
  contact: null,        // tracker entry for this profile
  lastMessage: null,    // last job message written into the textarea (so edits aren't clobbered)
  hookSelection: null,  // the user's hook picks before they rewrite
  hookSelectionFor: null,
  insertedFor: null,
  trackerFilter: 'all',
  opportunities: [],
  opportunitySearches: [],
  opportunitySearchInitialized: false,
  keyStatusOverride: false,
  scan: null,           // { pageUrl, people: [...] } from the last "Scan this page" (raw, scored at render time)
  contactsMap: new Map(), // tracker entries by profile key, so already-contacted people sink
  selected: new Set(),  // keys picked in the People tab
  batch: null,          // drafting progress for the picked people
  formScan: null,       // mapped fields from the explicitly granted active site
  resumeExtracted: null,
  resumeExtractSeq: 0,
  pendingScan: null,    // set when we open a LinkedIn search; the page is scanned once it has loaded
  listInfo: null,       // { more, total } for the list page last scanned: is there more to load, and how many in all
  queue: null,          // { items: [{ key, url, name }], index }: drafts being reviewed one by one in Compose
  autoOpenQueue: false, // set when "Draft" is pressed: open Compose on the first draft as soon as it's ready
  elapsedTimer: null,
};

// ─── Tiny DOM helper ──────────────────────────────────────────────────────────
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'checked' || k === 'disabled') el[k] = Boolean(v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

function send(msg) {
  return new Promise(resolve => {
    chrome.runtime.sendMessage(msg, res => {
      if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
      else resolve(res || { ok: false, error: 'No response from the extension.' });
    });
  });
}

let toastTimer;
function toast(text, ms = 2600) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (_) { return false; }
}

// Segmented control (radio group) with arrow-key support.
function seg(container, options, value, onChange) {
  container.replaceChildren(...options.map(o => h('button', {
    type: 'button', role: 'radio', 'aria-checked': String(o.value === value), tabindex: o.value === value ? '0' : '-1',
    dataset: { value: o.value },
    onclick: () => { setSeg(container, o.value); onChange?.(o.value); },
  }, o.label)));
  container.onkeydown = e => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const btns = [...container.children];
    const i = btns.findIndex(b => b.getAttribute('aria-checked') === 'true');
    const next = btns[(i + (e.key === 'ArrowRight' ? 1 : btns.length - 1)) % btns.length];
    next.click();
    next.focus();
  };
}
function setSeg(container, value) {
  for (const b of container.children) {
    const on = b.dataset.value === value;
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  }
}
const segValue = container => [...container.children].find(b => b.getAttribute('aria-checked') === 'true')?.dataset.value;

// ─── Tabs ─────────────────────────────────────────────────────────────────────
const TABS = ['compose', 'people', 'opportunities', 'tracker', 'forms', 'settings'];
function showTab(name) {
  for (const t of TABS) {
    const on = t === name;
    const btn = $(`tabbtn-${t}`);
    btn.setAttribute('aria-selected', String(on));
    btn.tabIndex = on ? 0 : -1;
    $(`tab-${t}`).hidden = !on;
  }
  if (name === 'tracker') renderTracker();
  if (name === 'people') renderPeople();
  if (name === 'opportunities') void renderOpportunities();
}
function bindTabs() {
  TABS.forEach((t, i) => {
    const btn = $(`tabbtn-${t}`);
    btn.addEventListener('click', () => showTab(t));
    btn.addEventListener('keydown', e => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
      showTab(next);
      $(`tabbtn-${next}`).focus();
    });
  });
  document.querySelectorAll('[data-goto]').forEach(b => b.addEventListener('click', () => showTab(b.dataset.goto)));
}

// ─── Header ───────────────────────────────────────────────────────────────────
function renderHeader() {
  const s = state.settings;
  const chip = $('engine-chip');
  let text;
  let tone;
  if (!isConfigured(s)) {
    text = 'Set up'; tone = 'warn';
  } else if (s.engine === 'free') {
    text = 'Free mode'; tone = 'ok';
  } else if (s.engine === 'own') {
    text = `Your key · ${(PROVIDERS[s.provider] || PROVIDERS.anthropic).label}`; tone = 'ok';
  }
  chip.textContent = text;
  chip.className = `engine-chip ${tone}`;
  chip.title = 'Change how messages are written';
  $('setup-banner').hidden = isConfigured(s);
  $('setup-text').textContent = 'Add your API key in Settings to start writing.';
  const hasProfile = Boolean(s.userName || s.userBio
    || Object.values(s.applicationProfile || {}).some(value => String(value || '').trim()));
  $('profile-onboarding').hidden = hasProfile;
}

// ─── Active tab tracking ──────────────────────────────────────────────────────
let refreshSeq = 0;
async function refreshActiveTab() {
  const seq = ++refreshSeq;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (seq !== refreshSeq) return;
  const previousTabId = state.tabId;
  const tabId = tab?.id ?? null;
  const tabUrl = tab?.url || '';
  if (state.formScan && (state.formScan.tabId !== tabId || state.formScan.url !== tabUrl)) {
    state.formScan = null;
    $('form-origin').textContent = '';
    $('form-fields').replaceChildren();
    $('fill-form-btn').hidden = true;
    setStatus('form-status', '', 'The page changed. Scan it again before filling fields.');
  }
  state.tabId = tabId;
  state.tabUrl = tabUrl;
  const key = profileKey(tab?.url);
  if (key === state.key) return;

  const prevName = state.preview?.name || state.job?.profile?.name;
  // Possibly LinkedIn swapping a member-ID address for the vanity one. Only carried over once the new page is
  // confirmed to be the same person (same name), never when you've moved to someone else.
  state.swapFrom = shouldCarryMemberIdState({
    previousTabId, currentTabId: tabId, previousKey: state.key, currentKey: key,
  })
    ? { key: state.key, name: prevName || null }
    : null;
  Object.assign(state, { key, preview: null, job: null, contact: null, lastMessage: null, hookSelection: null, insertedFor: null });
  // The ask is about one person: reset it for a new profile (restored below if this person has a saved form).
  $('goal').value = '';
  renderCompose();
  if (!key) return;

  const [sessionJob, contact] = await Promise.all([readJob(key), getContact(key)]);
  const job = sessionJob || jobFromContact(key, contact);
  if (key !== state.key) return;
  state.job = job;
  state.contact = contact;
  if (!(await restoreForm(key))) $('goal').value = job?.prefs?.goal || '';
  await applyPreset(key);
  renderCompose();
  void loadPreview(key, prevName);
}

// Everything typed in Compose is kept per person in session storage, so nothing is lost when the panel
// re-renders, is closed and reopened, or LinkedIn swaps the profile address.
const formKey = key => `form:${key}`;
const saveForm = debounce(() => {
  if (state.key) void chrome.storage.session.set({ [formKey(state.key)]: readPrefs() });
}, 250);

async function restoreForm(key) {
  const saved = (await chrome.storage.session.get(formKey(key)))[formKey(key)];
  if (!saved) return false;
  if (saved.messageType) $('message-type').value = saved.messageType;
  if (saved.tone) setSeg($('tone'), saved.tone);
  if (saved.format) setSeg($('format'), saved.format);
  $('goal').value = saved.goal || '';
  $('research').checked = Boolean(saved.research);
  // "Add my links" is a general preference, not per person, so it isn't restored here.
  updateCounter();
  return true;
}

// Links from the followers/search pages use a member-ID address (/in/ACoAA…) that LinkedIn then swaps for the
// person's own address. Treat that swap as the same person and carry their state over.
const sameName = (a, b) => Boolean(a && b) && a.trim().toLowerCase() === b.trim().toLowerCase();
async function carryOver(fromKey, toKey) {
  const keys = [`job:${fromKey}`, formKey(fromKey)];
  const got = await chrome.storage.session.get(keys);
  const patch = {};
  if (got[keys[0]]) patch[`job:${toKey}`] = { ...got[keys[0]], key: toKey };
  if (got[keys[1]]) patch[formKey(toKey)] = got[keys[1]];
  if (Object.keys(patch).length) await chrome.storage.session.set(patch);
  await renameContact(fromKey, toKey);
}

// A draft made from the People list is stored under the address the list linked to. If the person is opened some
// other way, adopt it only when URL, headline, or role and company corroborate the identity.
async function adoptListDraft(key, profile) {
  if (!profile?.name) return null;
  const all = await chrome.storage.session.get(null);
  const hit = findListDraftHit(Object.entries(all), key, profile);
  if (!hit) return null;
  const fromKey = hit[0].slice(4);
  await carryOver(fromKey, key);
  await chrome.storage.session.remove([hit[0], formKey(fromKey)]);
  return readJob(key);
}

// A saved draft from the Tracker, shown in Compose like a finished job so it can be edited, inserted or sent.
function jobFromContact(key, c) {
  if (!c?.message) return null;
  return {
    key, mode: 'quick', status: 'done', stage: null, stages: ['write'], source: 'tracker',
    prefs: { ...state.settings.lastPrefs, messageType: c.messageType || 'Networking', format: c.format || 'note', goal: '' },
    format: c.format || 'note', engine: state.settings.engine, canRefine: state.settings.engine === 'own',
    profile: { name: c.name, headline: c.headline, currentCompany: c.company, photo: c.photo || '' },
    message: c.message, hooks: [], selectedHooks: [], startedAt: c.updatedAt, updatedAt: c.updatedAt,
  };
}

async function readJob(key) {
  const k = `job:${key}`;
  return (await chrome.storage.session.get(k))[k] || null;
}

// LinkedIn swaps profiles without reloading, so the old heading can linger for a moment; retry until it changes.
async function loadPreview(key, prevName) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await sleep(attempt === 0 ? 300 : 700);
    if (key !== state.key || !state.tabId) return;
    const res = await send({ type: 'PREVIEW', tabId: state.tabId });
    if (key !== state.key) return;
    const data = res.ok && res.success ? res.data : null;
    const swapping = state.swapFrom && sameName(state.swapFrom.name, data?.name);
    if (data?.name && profileKey(data.profileUrl) === key && (data.name !== prevName || attempt >= 2 || swapping)) {
      state.preview = data;
      if (swapping) {
        const from = state.swapFrom.key;
        state.swapFrom = null;
        await carryOver(from, key);
        if (key !== state.key) return;
        state.contact = await getContact(key);
        state.job = (await readJob(key)) || jobFromContact(key, state.contact);
        await restoreForm(key);
        renderJob();
        renderReadCheck();
      }
      if (!state.job) {
        const adopted = await adoptListDraft(key, data);
        if (adopted && key === state.key) { state.job = adopted; renderJob(); renderReadCheck(); }
      }
      renderPerson();
      void fixGreetingFromPronouns();
      return;
    }
  }
}

// The profile says "(She/Her)" but the draft (written from a headline) guessed "Sir", or vice versa: fix it in place.
async function fixGreetingFromPronouns() {
  const job = state.job;
  const pron = state.preview?.pronouns;
  if (!job?.message || !['she', 'he'].includes(pron) || isJobActive(job)) return;
  const current = detectAddress(job.message);
  if (current === 'name') return; // peers are greeted by name; nothing to fix
  const want = pron === 'she' ? 'maam' : 'sir';
  if (current === want) return;
  const fixed = applyGreeting(job.message, want, firstNameOf(job.profile?.name));
  state.job = { ...job, message: fixed };
  state.lastMessage = null;
  await chrome.storage.session.set({ [`job:${state.key}`]: state.job });
  if (state.contact) await upsertContact(state.key, { message: fixed });
  renderJob();
}

// A follow-up started from the Tracker leaves a preset for the profile it opens.
async function applyPreset(key) {
  const k = `preset:${key}`;
  const preset = (await chrome.storage.session.get(k))[k];
  if (!preset) return;
  await chrome.storage.session.remove(k);
  if (preset.messageType) $('message-type').value = preset.messageType;
  if (preset.format) setSeg($('format'), preset.format);
  $('research').checked = false;
  updateCounter();
}

// ─── Compose ──────────────────────────────────────────────────────────────────
function buildComposeForm() {
  const p = state.settings.lastPrefs;
  $('message-type').replaceChildren(...MESSAGE_TYPES.map(t => h('option', { value: t.id }, t.label)));
  $('message-type').value = p.messageType;
  seg($('tone'), TONES.map(t => ({ value: t, label: t })), p.tone, savePrefs);
  seg($('format'), Object.values(FORMATS).map(f => ({ value: f.id, label: f.label })), p.format, () => { updateCounter(); savePrefs(); });
  $('include-links').checked = p.includeLinks !== false;
  $('research').checked = Boolean(p.research);
  $('write-btn').querySelector('.kbd').textContent = /Mac/i.test(navigator.platform) ? '⌘↵' : 'Ctrl ↵';
}

function readPrefs() {
  return {
    messageType: $('message-type').value,
    tone: segValue($('tone')) || 'Neutral',
    format: segValue($('format')) || 'note',
    goal: $('goal').value.trim(),
    research: $('research').checked,
    address: 'auto', // peer → first name, senior → Sir / Ma'am: decided in the background, not shown
    includeLinks: $('include-links').checked,
  };
}

// The ask is about one person, so it's kept per profile (in the job), not carried over to the next profile.
const savePrefs = debounce(() => saveSettings({ lastPrefs: { ...readPrefs(), goal: '', address: 'auto' } }), 400);

function slugName(key) {
  const slug = (key.match(/\/in\/([^/]+)/) || [])[1] || '';
  return slug.split('-').filter(w => !/\d/.test(w)).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function firstName(name) { return (name || '').split(' ')[0] || 'their'; }

function personData() {
  const j = state.job?.profile || {};
  const p = state.preview || {};
  const c = state.contact || {};
  return {
    name: j.name || p.name || c.name || slugName(state.key),
    headline: j.headline || p.headline || c.headline || '',
    company: j.currentCompany || c.company || '',
    location: j.location || p.location || '',
    photo: p.photo || j.photo || c.photo || '',
    loading: !j.name && !p.name && !c.name,
  };
}

function setAvatar(el, name, photo) {
  // Photo URLs come from the page, so only LinkedIn's image CDN is allowed.
  const safe = /^https:\/\/media\.licdn\.com\/[^"'()\\\s]+$/.test(photo || '') ? photo : '';
  el.textContent = safe ? '' : (name || '?').charAt(0).toUpperCase();
  el.style.backgroundImage = safe ? `url("${safe}")` : '';
}

function renderPerson() {
  if (!state.key) return;
  const d = personData();
  setAvatar($('avatar'), d.name, d.photo);
  $('person-name').textContent = d.name;
  $('person-headline').textContent = d.headline;
  $('person-headline').classList.toggle('skeleton', d.loading && !d.headline);
  if (d.loading && !d.headline) $('person-headline').textContent = 'Loading their headline…';
  $('person-meta').textContent = [d.company, d.location].filter(Boolean).join(' · ');
}

function renderHistory() {
  const note = $('history-note');
  const c = state.contact;
  if (!c) { note.hidden = true; return; }
  const due = isFollowUpDue(c, state.settings.followUpDays);
  let text;
  if (c.status === 'replied') text = [h('strong', {}, 'They replied'), ` ${daysAgo(c.repliedAt)}. Nice work.`];
  else if (c.status === 'sent') text = [h('strong', {}, `Sent ${daysAgo(c.sentAt)}`), due ? '. No reply yet, so a follow-up is due.' : '. Waiting for a reply.'];
  else text = [h('strong', {}, `Drafted ${daysAgo(c.updatedAt)}`), ', not marked as sent yet.'];
  const action = due
    ? h('button', { type: 'button', class: 'link', onclick: () => { $('message-type').value = 'FollowUp'; setSeg($('format'), 'message'); updateCounter(); savePrefs(); } }, ' Write follow-up')
    : null;
  note.replaceChildren(...text, action || '');
  note.hidden = false;
}

function renderTargetCard() {
  $('target-card').hidden = Boolean(state.settings.targets?.roles);
}

async function saveTargets(patch) {
  const targets = { ...state.settings.targets, ...patch };
  state.settings.targets = targets;
  await saveSettings({ targets });
}

function renderTargetsSettings() {
  const t = state.settings.targets || {};
  for (const input of document.querySelectorAll('[data-target]')) {
    if (document.activeElement !== input) input.value = t[input.dataset.target] || '';
  }
  const chosen = new Set(t.people || []);
  $('target-people').replaceChildren(...Object.entries(TARGET_PEOPLE).map(([id, label]) => h('button', {
    type: 'button', class: 'chip', role: 'checkbox', 'aria-checked': String(chosen.has(id)),
    onclick: async () => {
      const set = new Set(state.settings.targets.people || []);
      if (set.has(id)) set.delete(id); else set.add(id);
      await saveTargets({ people: [...set] });
      renderTargetsSettings();
    },
  }, label)));
}

function renderLinksHint() {
  const links = state.settings.links || {};
  const set = Object.keys(LINK_FIELDS).filter(k => links[k]).map(k => LINK_FIELDS[k]);
  $('links-hint').textContent = set.length ? set.join(', ') : 'none yet: add them in Settings';
}

// Shows what the reader extracted, so the user (or a tester) can spot a misread profile at a glance.
function renderReadCheck() {
  const box = $('read-check');
  const p = state.job?.profile;
  if (!p || !p.name) { box.hidden = true; return; }
  const rows = [];
  const row = (label, value) => { if (value) rows.push(h('dt', {}, label), h('dd', {}, value)); };
  row('Headline', p.headline);
  row('Location', p.location);
  row('Current role', [p.currentTitle, p.currentCompany].filter(Boolean).join(' @ '));
  const exp = p.experienceEntries || [];
  if (exp.length) {
    rows.push(h('dt', {}, `Experience (${exp.length})`), h('dd', {}, h('ul', {}, ...exp.map(e =>
      h('li', {}, [e.title, e.company && `@ ${e.company}`, e.duration && `· ${e.duration}`].filter(Boolean).join(' '))))));
  }
  row('Education', (p.educationEntries || []).join('; '));
  row('Skills', (p.skills || []).join(', '));
  row('About', p.about && (p.about.length > 160 ? `${p.about.slice(0, 160)}…` : p.about));
  row('Page text', p.rawText ? `${p.rawText.length.toLocaleString()} characters also sent as backup` : '');
  $('read-list').replaceChildren(...rows);
  box.hidden = false;
}

function renderCompose() {
  renderHeader();
  renderResearchAvailability();
  $('no-profile').hidden = Boolean(state.key);
  $('compose').hidden = !state.key;
  if (!state.key) { clearInterval(state.elapsedTimer); return; }
  renderPerson();
  renderJourney();
  renderHistory();
  renderJob();
  renderReadCheck();
  renderLinksHint();
  renderTargetCard();
}

function renderResearchAvailability() {
  const unavailable = state.settings.provider === 'other';
  $('research').disabled = unavailable;
  $('research-hint').textContent = unavailable
    ? 'Not available with the OpenAI-compatible provider'
    : 'finds recent news to mention · ~20s';
  if (unavailable && $('research').checked) {
    $('research').checked = false;
    saveForm();
  }
}

function renderJourney() {
  const stages = ['Profile', 'Draft', 'Sent', 'Replied'];
  const status = state.contact?.status;
  const active = status === 'replied' ? 3
    : status === 'sent' ? 2
      : state.job?.message || isJobActive(state.job) || status === 'drafted' ? 1
        : 0;
  $('journey-rail').replaceChildren(...stages.map((label, index) => h('li', {
    class: index < active ? 'complete' : index === active ? 'active' : '',
    'aria-current': index === active ? 'step' : null,
  }, h('span', { class: 'journey-mark', 'aria-hidden': 'true' }), label)));
}

const STAGES = {
  read: d => `Reading ${firstName(d.name)}'s profile`,
  resume: () => 'Reading your resume (one-time)',
  research: d => `Researching ${d.company || 'their work and company'}`,
  write: () => 'Writing your message',
};

function renderProgress(job, active) {
  const el = $('progress');
  clearInterval(state.elapsedTimer);
  if (!active) { el.hidden = true; return; }
  const d = personData();
  const idx = job.stages.indexOf(job.stage);
  el.replaceChildren(...job.stages.map((st, i) => {
    let cls = '';
    if (i < idx) cls = 'done';
    else if (i === idx) cls = 'active';
    return h('li', { class: cls }, h('span', { class: 'dot' }), STAGES[st](d), i === idx ? h('span', { class: 'elapsed', id: 'elapsed' }) : null);
  }));
  el.hidden = false;
  const tick = () => {
    const e = $('elapsed');
    if (e) e.textContent = `${Math.max(0, Math.round((Date.now() - job.startedAt) / 1000))}s`;
  };
  tick();
  state.elapsedTimer = setInterval(tick, 1000);
}

function showError(text) {
  const err = $('error');
  const needsSettings = /settings/i.test(text);
  err.replaceChildren(h('span', {}, text), needsSettings ? h('button', { type: 'button', class: 'link', onclick: () => showTab('settings') }, 'Open settings') : '');
  err.hidden = false;
}

// Hook sources come from model output: only plain web links become clickable.
function hostOf(url) {
  try {
    const u = new URL(url);
    return ['http:', 'https:'].includes(u.protocol) ? u.hostname.replace(/^www\./, '') : null;
  } catch (_) {
    return null;
  }
}

function hookSource(src) {
  if (!src || src === 'research') return null;
  if (src === 'profile') return h('span', { class: 'hook-source' }, 'from their profile');
  const host = hostOf(src);
  return host ? h('span', { class: 'hook-source' }, h('a', { href: src, target: '_blank', rel: 'noopener noreferrer' }, host)) : null;
}

function currentHookSelection() {
  return state.hookSelection ?? state.job?.selectedHooks ?? [];
}

function renderHooks(job, active) {
  const box = $('hooks');
  const show = job?.mode === 'deep' && (job.hooks?.length || job.research);
  box.hidden = !show;
  if (!show) return;
  if (state.hookSelectionFor !== job.startedAt && !active) { state.hookSelection = null; }
  if (!job.hooks.length) {
    $('hook-list').replaceChildren(h('p', { class: 'hooks-empty' }, 'Nothing recent turned up, so the message leans on their profile.'));
    $('rewrite-btn').hidden = true;
    return;
  }
  const selected = new Set(currentHookSelection());
  const rows = job.hooks.map((hk, i) => h('label', { class: 'hook' },
    h('input', {
      type: 'checkbox', checked: selected.has(i), disabled: active,
      onchange: e => {
        const set = new Set(currentHookSelection());
        if (e.target.checked) set.add(i); else set.delete(i);
        state.hookSelection = [...set].sort((a, b) => a - b);
        state.hookSelectionFor = job.startedAt;
        updateRewriteButton();
      },
    }),
    h('span', { class: 'hook-text' }, hk.text, hookSource(hk.source)),
  ));
  if (job.research && job.research.usedWebSearch === false) {
    rows.push(h('p', { class: 'hooks-empty' }, job.engine === 'free'
      ? 'Free mode: these come from their profile. Add an API key to research recent news too.'
      : 'Web search was unavailable, so these come from their profile.'));
  }
  $('hook-list').replaceChildren(...rows);
  updateRewriteButton();
}

function updateRewriteButton() {
  const job = state.job;
  const changed = state.hookSelection && JSON.stringify(state.hookSelection) !== JSON.stringify(job?.selectedHooks || []);
  $('rewrite-btn').hidden = !changed || isJobActive(job);
}

function renderJob() {
  const job = state.job;
  renderJourney();
  const active = isJobActive(job);
  const stale = job?.status === 'running' && !active;
  const configured = isConfigured(state.settings);

  $('write-btn').disabled = active || !configured;
  $('write-btn').classList.toggle('primary', !job?.message || active);
  $('write-label').textContent = active ? 'Working…' : (job?.message ? 'Write a new message' : 'Write message');
  renderProgress(job, active);

  if (stale) showError('That took too long and was stopped. Try again.');
  else if (job?.status === 'error') showError(job.error);
  else $('error').hidden = true;

  renderHooks(job, active);

  const hasMsg = Boolean(job?.message);
  $('result').hidden = !hasMsg;
  if (!hasMsg) return;
  if (job.message !== state.lastMessage) {
    $('message').value = job.message;
    state.lastMessage = job.message;
    // Opened from the Tracker or People list: bring the waiting draft into view.
    if (state.revealDraft === state.key && !active) {
      state.revealDraft = null;
      requestAnimationFrame(() => $('result').scrollIntoView({ block: 'start' }));
    }
  }
  $('message').readOnly = active;
  $('refine').hidden = !job.canRefine;
  for (const b of $('refine').children) b.disabled = active;
  $('regen-btn').disabled = active;
  $('insert-btn').disabled = active;
  $('copy-btn').disabled = active;
  const isEmail = job.format === 'email';
  $('insert-btn').hidden = isEmail;
  $('gmail-btn').hidden = !isEmail;
  $('gmail-btn').disabled = active;
  $('email-meta').hidden = !isEmail;
  if (isEmail) {
    $('email-to').textContent = job.recipientEmail
      ? `To: ${job.recipientEmail} (found on their profile)`
      : 'No email address on their profile. Add it in Gmail, or look under "Contact info".';
  }
  $('attach-row').hidden = !(isEmail && state.settings.resumeBase64);
  renderAfterInsert();
  const q = [];
  if (job.engine === 'own') q.push(`Written with ${job.modelUsed || activeModel(state.settings)} on your own key`);
  if (job.engine === 'free') q.push('Free mode: written from their profile, no AI. Add an API key in Settings for AI-written messages');
  $('quota').textContent = q.join(' · ');
  $('list-note').hidden = !['list', 'tracker'].includes(job.source);
  $('list-note').textContent = job.source === 'tracker'
    ? 'Your saved draft from the Tracker. Click "Write a new message" to write a fresh one from their full profile.'
    : 'Drafted from the People list using their headline. Click "Write a new message" to use their full profile.';
  updateCounter();
}

function currentLimit() {
  return segValue($('format')) === 'note' ? Number(state.settings.noteLimit) || 300 : null;
}

function updateCounter() {
  const text = $('message').value;
  const n = [...text].length;
  const limit = currentLimit();
  const counter = $('counter');
  const fill = $('meter-fill');
  const warn = $('limit-warning');
  if (limit) {
    counter.textContent = `${n} / ${limit}`;
    const over = n > limit;
    counter.classList.toggle('over', over);
    $('meter').hidden = false;
    fill.style.width = `${Math.min(100, (n / limit) * 100)}%`;
    fill.className = `meter-fill${over ? ' over' : n > limit * 0.9 ? ' near' : ''}`;
    warn.hidden = !over;
    if (over) {
      warn.textContent = `LinkedIn will cut this off: it's ${n - limit} characters over the ${limit} limit for connection notes. `
        + (state.job?.canRefine ? 'Try "Shorter", or switch to Message.' : 'Trim it, or switch to Message.');
    }
  } else {
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    counter.textContent = `${words} words · ${n} characters`;
    counter.classList.remove('over');
    $('meter').hidden = true;
    warn.hidden = true;
  }
}

// Keeps hand edits when the panel re-renders, and saves them to the job and the tracker.
const persistEdit = debounce(async (key, text) => {
  // A rewrite already started from this text owns the job now; saving the edit would overwrite its result.
  // Also skip edits the box no longer shows (a rewrite replaced them before this delayed save ran).
  if (key !== state.key || !state.job || isJobActive(state.job) || $('message').value !== text) return;
  state.lastMessage = text;
  const job = { ...state.job, message: text };
  state.job = job;
  await chrome.storage.session.set({ [`job:${key}`]: job });
  await upsertContact(key, { message: text });
}, 600);

async function onWrite() {
  if (!state.key || isJobActive(state.job) || $('write-btn').disabled) return;
  const prefs = readPrefs();
  state.insertedFor = null;
  $('error').hidden = true;
  const res = await send({ type: 'START_JOB', tabId: state.tabId, mode: prefs.research ? 'deep' : 'quick', prefs });
  if (!res.ok) showError(res.error);
}

async function onRegenerate() {
  if (!state.key || !state.job?.profile) return onWrite();
  state.insertedFor = null;
  const res = await send({ type: 'REWRITE', key: state.key, selectedHooks: currentHookSelection(), prefs: readPrefs() });
  if (!res.ok) showError(res.error);
  else state.hookSelection = null;
  return undefined;
}

async function onRefine(instruction) {
  const { includeLinks } = readPrefs();
  state.lastMessage = null; // always show the result, even if it matches an earlier draft
  const res = await send({ type: 'REFINE', key: state.key, instruction, message: $('message').value, includeLinks });
  if (!res.ok) showError(res.error);
}

// LinkedIn shows each account's note limit (200 on free accounts, 300 on Premium). Remember it for future notes.
async function learnNoteLimit(detected) {
  if ((detected !== 200 && detected !== 300) || detected === Number(state.settings.noteLimit)) return false;
  state.settings = { ...state.settings, noteLimit: detected };
  await saveSettings({ noteLimit: detected });
  updateCounter();
  return true;
}

// "Mark as sent" after an Insert or "Open in Gmail". The prompt is saved with the person (pendingSend), so it's
// still there after you switch to the Gmail tab or LinkedIn's messaging page and come back.
function renderAfterInsert() {
  const c = state.contact;
  const pending = Boolean(state.key && c?.pendingSend && c.status === 'drafted');
  const fresh = state.insertedFor === state.key;
  $('after-insert').hidden = !(fresh || pending);
  if (pending && !fresh) {
    $('after-insert-text').textContent = c.pendingSend === 'gmail' ? 'You opened this in Gmail. Sent it?' : 'You inserted this on LinkedIn. Sent it?';
  }
}

async function onInsert({ fitTry = 0 } = {}) {
  const text = $('message').value.trim();
  if (!text || !state.tabId) return;
  const copied = await copyText(text);
  const res = await send({ type: 'INSERT', tabId: state.tabId, text });
  if (res.ok && (res.success || res.overLimit)) await learnNoteLimit(res.maxLength);
  if (res.ok && res.success) {
    state.insertedFor = state.key;
    $('after-insert-text').textContent = 'Inserted. Review it on LinkedIn and hit Send.';
    $('after-insert').hidden = false;
    $('error').hidden = true;
    state.contact = await upsertContact(state.key, { message: text, pendingSend: 'linkedin' });
    const left = res.notesLeft != null ? ` ${res.notesLeft} personalised note${res.notesLeft === 1 ? '' : 's'} left this month on your LinkedIn plan.` : '';
    toast(`Inserted into LinkedIn.${left}`, left ? 6000 : undefined);
    return;
  }
  if (res.ok && res.overLimit && fitTry < 2 && state.key && state.job?.profile) {
    // Too long for this account: shorten it to fit, then insert again automatically.
    state.reinsert = { key: state.key, fitTry: fitTry + 1 };
    state.lastMessage = null;
    toast(`Your LinkedIn notes can be ${res.maxLength} characters. Shortening it to fit, then inserting…`, 6000);
    const r = state.job.canRefine
      ? await send({ type: 'REFINE', key: state.key, message: text, includeLinks: readPrefs().includeLinks,
        instruction: `cut it to at most ${Math.round(res.maxLength * 0.85)} characters including spaces and line breaks. Keep the greeting, one sentence about them, one about the sender, and the ask.` })
      : await send({ type: 'REWRITE', key: state.key, selectedHooks: currentHookSelection(), prefs: readPrefs() });
    if (!r.ok) { state.reinsert = null; showError(r.error); }
    return;
  }
  const over = res.overLimit ? ` Shorten it to ${res.maxLength} characters (try "Shorter"), then press Insert again.` : '';
  showError(`${res.error || "Couldn't insert the message."}${over}${copied && !res.overLimit ? ' It is copied, so you can paste it yourself.' : ''}`);
}

function bindCompose() {
  $('write-btn').addEventListener('click', onWrite);
  $('regen-btn').addEventListener('click', onRegenerate);
  $('insert-btn').addEventListener('click', () => onInsert());
  $('copy-btn').addEventListener('click', async () => {
    const text = $('message').value;
    if (await copyText(text)) toast('Copied');
    if (state.key) await upsertContact(state.key, { message: text });
  });
  $('gmail-btn').addEventListener('click', async () => {
    // Asked on this click (it needs one): lets the extension notice Gmail's "Message sent" in the tab it opens.
    const canWatch = await chrome.permissions.request({ origins: ['https://mail.google.com/*'] }).catch(() => false);
    const key = state.key;
    const { subject, body } = splitSubject($('message').value);
    const to = state.job?.recipientEmail || '';
    const url = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    const tab = await chrome.tabs.create({ url });
    if (key) {
      state.contact = await upsertContact(key, { message: $('message').value, pendingSend: 'gmail' });
      if (canWatch) await send({ type: 'WATCH_GMAIL', tabId: tab.id, key });
    }
    state.insertedFor = key;
    const attach = state.settings.resumeBase64 ? 'Attach your resume and send it. ' : 'Send it there. ';
    $('after-insert-text').textContent = canWatch
      ? `Opened in Gmail. ${attach}The tracker updates when Gmail says "Message sent", or`
      : `Opened in Gmail. ${attach}Then`;
    $('after-insert').hidden = false;
  });
  $('download-resume-btn').addEventListener('click', () => {
    const s = state.settings;
    if (!s.resumeBase64) return;
    const bytes = Uint8Array.from(atob(s.resumeBase64), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const a = h('a', { href: url, download: s.resumeFileName || 'resume.pdf' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Resume downloaded. Drag it into the Gmail draft.');
  });
  $('quick-target-save').addEventListener('click', async () => {
    const roles = $('quick-roles').value.trim();
    if (!roles) { $('quick-roles').focus(); return; }
    await saveTargets({ roles, industries: $('quick-industries').value.trim() });
    renderTargetCard();
    renderTargetsSettings();
    toast('Saved. Change it any time in Settings.');
  });
  $('include-links').addEventListener('change', savePrefs);
  for (const id of ['message-type', 'goal', 'research']) {
    $(id).addEventListener('input', saveForm);
    $(id).addEventListener('change', saveForm);
  }
  for (const id of ['tone', 'format']) $(id).addEventListener('click', saveForm);
  $('mark-sent-btn').addEventListener('click', async () => {
    await setContactStatus(state.key, 'sent');
    state.contact = await upsertContact(state.key, { pendingSend: false });
    renderJourney();
    state.insertedFor = null;
    $('after-insert').hidden = true;
    toast(`Marked as sent. I'll remind you to follow up in ${state.settings.followUpDays} days.`);
  });
  $('rewrite-btn').addEventListener('click', onRegenerate);
  $('refine').addEventListener('click', e => {
    const b = e.target.closest('[data-refine]');
    if (b && !b.disabled) onRefine(b.dataset.refine);
  });
  $('message').addEventListener('input', () => {
    updateCounter();
    persistEdit(state.key, $('message').value);
  });
  $('message-type').addEventListener('change', savePrefs);
  $('goal').addEventListener('input', savePrefs);
  $('research').addEventListener('change', savePrefs);
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !$('tab-compose').hidden) {
      e.preventDefault();
      void onWrite();
    }
  });
}

// ─── People: suggestions from the page you're on ──────────────────────────────
const TIER_LABEL = { good: 'Good matches', maybe: 'Worth a look', other: 'Others on this page' };

// Adds people to the one growing list (scans, next pages, "load more", imports). Returns how many were new.
async function mergePeople(found, source) {
  const known = new Map((state.scan?.people || []).map(p => [p.key, p]));
  const fresh = found.filter(p => p.key && !known.has(p.key));
  for (const p of found) if (p.key) known.set(p.key, { ...known.get(p.key), ...p });
  state.scan = { pageUrl: source || state.tabUrl, people: [...known.values()] };
  state.selected = new Set([...state.selected].filter(k => known.has(k)));
  state.contactsMap = new Map((await getContacts()).map(c => [c.id, c]));
  await chrome.storage.session.set({ scan: { ...state.scan, selected: [...state.selected] } });
  renderPeople();
  return fresh.length;
}

const withKeys = people => people.map(p => ({ ...p, key: profileKey(p.url) })).filter(p => p.key);

async function scanPage() {
  $('scan-btn').disabled = true;
  $('scan-btn').textContent = 'Scanning…';
  try {
    if (!/linkedin\.com/.test(state.tabUrl)) throw new Error('Open a LinkedIn page with people on it first.');
    const res = await send({ type: 'SCAN_PEOPLE', tabId: state.tabId });
    if (!res.ok || !res.success) throw new Error(res.error || "Couldn't read this page. Reload the LinkedIn tab and try again.");
    state.listInfo = { more: res.more, total: res.total };
    const hadList = Boolean(state.scan?.people?.length);
    const found = withKeys(res.people);
    const fresh = await mergePeople(found);
    if (!found.length) toast('No people found here. Scroll the LinkedIn list a little, then scan again.');
    else if (hadList) toast(fresh ? `Found ${fresh} more (${state.scan.people.length} in total)` : 'No new people here. Try the next page or another search.');
    else toast(`Found ${found.length} people`);
  } catch (err) {
    toast(err.message);
  } finally {
    $('scan-btn').disabled = false;
    $('scan-btn').textContent = state.scan ? 'Scan again' : 'Scan this page';
  }
}

async function loadMoreFromList() {
  const btn = $('load-more-btn');
  btn.disabled = true;
  btn.textContent = 'Loading… (about 30 seconds)';
  try {
    const res = await send({ type: 'LOAD_MORE', tabId: state.tabId });
    if (!res.ok || !res.success) throw new Error(res.error || "Couldn't load more from this page.");
    state.listInfo = { more: res.more, total: res.total };
    const fresh = await mergePeople(withKeys(res.people));
    const good = scoredPeople().filter(p => p.tier === 'good').length;
    toast(fresh ? `Loaded ${fresh} more. ${good} good matches so far.` : 'Nothing more loaded. You may have reached the end of the list.');
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Load 100 more from this list';
    renderPeople();
  }
}

// LinkedIn's data export: a few "Notes" lines, then
// First Name,Last Name,URL,Email Address,Company,Position,Connected On
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function connectionsFromCsv(text) {
  const rows = parseCsv(text);
  const h0 = rows.findIndex(r => r.some(c => /^first name$/i.test(c.trim())) && r.some(c => /^url$/i.test(c.trim())));
  if (h0 === -1) throw new Error("That doesn't look like LinkedIn's Connections.csv (no First Name / URL columns).");
  const head = rows[h0].map(c => c.trim().toLowerCase());
  const col = name => head.indexOf(name);
  return rows.slice(h0 + 1).map(r => {
    const name = `${r[col('first name')] || ''} ${r[col('last name')] || ''}`.trim();
    const company = (r[col('company')] || '').trim();
    const position = (r[col('position')] || '').trim();
    const headline = [position, company && `at ${company}`].filter(Boolean).join(' ');
    return { url: (r[col('url')] || '').trim(), name, headline, current: '', degree: '1st', canMessage: true, canConnect: false, lines: [headline] };
  }).filter(p => p.name && p.url);
}

// Scores are worked out each time the list is shown, from the current Settings, so changing
// "Who you're reaching out to" re-ranks the list straight away.
// The ranked list. With "Only people I can message" on, people who'd need a connection request are left out.
function scoredPeople({ all = false } = {}) {
  const contacts = [...state.contactsMap.values()];
  const people = (state.scan?.people || [])
    .map(p => {
      const contact = contactForPerson(p, contacts);
      const possibleDuplicate = !contact && possibleContactMatch(p, contacts);
      const score = scorePerson(p, state.settings.targets, contact);
      if (possibleDuplicate) {
        score.score -= 5;
        score.tier = 'other';
        score.reasons.unshift(`Possible duplicate of ${possibleDuplicate.name}`);
      }
      return { ...p, ...score, contactStatus: contact?.status };
    })
    .sort((a, b) => b.score - a.score);
  const eligible = people.filter(p => !['sent', 'replied'].includes(p.contactStatus));
  return all || !state.settings.onlyMessageable ? eligible : eligible.filter(p => p.canMessage);
}

function saveSelection() {
  if (state.scan) void chrome.storage.session.set({ scan: { ...state.scan, selected: [...state.selected] } });
}

function personRow(p) {
  const item = state.batch?.items?.find(i => i.key === p.key);
  const input = h('input', { type: 'checkbox', checked: state.selected.has(p.key), 'aria-label': `Select ${p.name}`,
    onchange: e => { if (e.target.checked) state.selected.add(p.key); else state.selected.delete(p.key); saveSelection(); renderPeopleFoot(); } });
  const chips = p.reasons.filter(r => r !== 'Can message').slice(0, 4).map(r => h('span', {
    class: `pr-chip${/^Already|^Drafted|^Possible duplicate|Student/.test(r) ? ' warn' : (p.tier === 'good' ? ' good' : '')}`,
  }, r));
  // How you'd reach them: a message needs no invite (your connections, open profiles); a note uses one of your invites.
  chips.push(h('span', { class: `pr-chip${p.canMessage ? ' free' : ''}` }, p.canMessage ? 'Message, no invite' : 'Connection note'));
  let status = null;
  if (item) {
    const open = h('button', { type: 'button', class: 'link', onclick: e => { e.preventDefault(); e.stopPropagation(); void openPerson(p); } }, 'Open');
    const words = { queued: 'Queued', writing: 'Writing…', done: 'Draft ready', error: 'Failed', skipped: 'Skipped' };
    status = h('div', { class: `pr-status ${item.status}`, title: item.error || '' }, words[item.status] || item.status, item.status === 'done' ? open : null);
  }
  return h('label', { class: 'person-row' }, input,
    h('div', { class: 'pr-main' }, h('div', { class: 'pr-name' }, p.name), h('div', { class: 'pr-headline' }, p.headline || ''), h('div', { class: 'pr-chips' }, ...chips)),
    status);
}

// ─── Reviewing drafts one by one ──────────────────────────────────────────────
const queueStatus = key => state.batch?.items?.find(i => i.key === key)?.status || 'done';

async function saveQueue() {
  if (state.queue) await chrome.storage.session.set({ queue: state.queue });
  else await chrome.storage.session.remove('queue');
}

// The nearest draft that's ready, looking forward (dir 1) or back (dir -1) from `from`.
function readyIndex(from, dir) {
  const items = state.queue?.items || [];
  for (let i = from + dir; i >= 0 && i < items.length; i += dir) if (queueStatus(items[i].key) === 'done') return i;
  return -1;
}

function renderQueueBar() {
  const q = state.queue;
  if (!q?.items?.length) { $('queue-bar').hidden = true; $('after-next-btn').hidden = true; return; }
  $('queue-bar').hidden = false;
  $('queue-pos').textContent = `${q.index + 1} of ${q.items.length} · ${q.items[q.index]?.name || ''}`;
  const next = readyIndex(q.index, 1);
  const stillWriting = q.items.slice(q.index + 1).some(it => ['queued', 'writing'].includes(queueStatus(it.key)));
  $('queue-prev').disabled = readyIndex(q.index, -1) === -1;
  $('queue-next').disabled = next === -1;
  $('queue-next').textContent = next === -1 && stillWriting ? 'Next (writing…)' : 'Next →';
  $('after-next-btn').hidden = next === -1;
}

async function openQueueItem(i) {
  const item = state.queue?.items?.[i];
  if (!item) return;
  state.queue.index = i;
  await saveQueue();
  renderQueueBar();
  await openPerson(item, { fromQueue: true });
}

// When "Draft" was pressed: go to Compose on the first draft as soon as it's ready (the rest keep drafting).
function maybeStartQueue() {
  if (!state.autoOpenQueue || !state.batch?.items?.length) return;
  const items = state.batch.items.map(({ key, url, name }) => ({ key, url, name }));
  const first = state.batch.items.findIndex(i => i.status === 'done');
  if (first === -1) return;
  state.autoOpenQueue = false;
  state.queue = { items, index: first };
  void openQueueItem(first);
}

function bindQueue() {
  $('queue-next').addEventListener('click', () => openQueueItem(readyIndex(state.queue.index, 1)));
  $('after-next-btn').addEventListener('click', () => openQueueItem(readyIndex(state.queue.index, 1)));
  $('queue-prev').addEventListener('click', () => openQueueItem(readyIndex(state.queue.index, -1)));
  $('queue-done').addEventListener('click', async () => { state.queue = null; await saveQueue(); renderQueueBar(); });
}

async function openPerson(p, { fromQueue = false } = {}) {
  // Opening someone from the People list who is in the review queue moves the queue to them.
  const at = fromQueue ? -1 : (state.queue?.items || []).findIndex(it => it.key === p.key);
  if (at !== -1) { state.queue.index = at; await saveQueue(); renderQueueBar(); }
  state.revealDraft = p.key;
  showTab('compose');
  if (state.tabId && /linkedin\.com/.test(state.tabUrl)) await chrome.tabs.update(state.tabId, { url: p.url });
  else await chrome.tabs.create({ url: p.url });
}

function renderPeopleFoot() {
  const running = Boolean(state.batch?.running);
  const n = state.selected.size;
  $('draft-btn').textContent = running ? 'Drafting…' : `Draft for ${n} ${n === 1 ? 'person' : 'people'}`;
  $('draft-btn').disabled = running || n === 0 || !isConfigured(state.settings);
  $('stop-batch-btn').hidden = !running;
}

// ─── Finding people who hire ──────────────────────────────────────────────────
const isPeopleSearch = url => /linkedin\.com\/search\/results\/people/.test(url || '');

async function openSearch(url, message = 'Opening LinkedIn search…') {
  state.pendingScan = { at: Date.now() };
  toast(message);
  if (state.tabId && /linkedin\.com/.test(state.tabUrl)) await chrome.tabs.update(state.tabId, { url });
  else await chrome.tabs.create({ url });
}

function renderFindButtons() {
  const scope = FIND_SCOPES[state.settings.findScope] ? state.settings.findScope : 'reachable';
  setSeg($('find-scope'), scope);
  $('find-scope-hint').textContent = FIND_SCOPES[scope].hint;
  $('browse-connections-btn').hidden = scope !== 'connections';
  const searches = hiringSearches(state.settings.targets);
  $('find-buttons').replaceChildren(...searches.map(q => {
    // Among your own connections every recruiter or manager is worth seeing, so the industry filter is left off.
    const keywords = scope === 'connections' ? q.who : q.keywords;
    const sub = scope === 'connections' ? 'among your connections'
      : q.fields.length ? `in ${q.fields.join(', ')}` : 'add roles or industries in Settings to narrow this';
    return h('button', {
      type: 'button', class: 'btn find-btn', title: keywords,
      onclick: () => openSearch(peopleSearchUrl(keywords, { scope })),
    }, h('span', {}, `Search ${q.label}`), h('span', { class: 'find-sub' }, sub));
  }));
  const count = state.scan?.people?.length || 0;
  $('people-more').hidden = !count;
  $('next-page-btn').hidden = !isPeopleSearch(state.tabUrl);
  $('load-more-btn').hidden = !(state.listInfo?.more && !isPeopleSearch(state.tabUrl) && /linkedin\.com/.test(state.tabUrl));
  $('list-count').textContent = count ? `${count} people in your list${state.listInfo?.total ? ` · this page has ${state.listInfo.total.toLocaleString()}` : ''}` : '';
}

function nextSearchPage() {
  if (!isPeopleSearch(state.tabUrl)) return;
  const u = new URL(state.tabUrl);
  u.searchParams.set('page', String(Number(u.searchParams.get('page') || 1) + 1));
  void openSearch(u.toString());
}

function renderPeople() {
  renderFindButtons();
  $('people-target-banner').hidden = Boolean(state.settings.targets?.roles);
  if (!$('scan-btn').disabled) $('scan-btn').textContent = state.scan ? 'Scan again' : 'Scan this page';
  const everyone = scoredPeople({ all: true });
  const eligibleKeys = new Set(everyone.map(person => person.key));
  const selected = new Set([...state.selected].filter(key => eligibleKeys.has(key)));
  if (selected.size !== state.selected.size) {
    state.selected = selected;
    saveSelection();
  }
  const messageable = everyone.filter(p => p.canMessage).length;
  $('people-filter').hidden = !everyone.length;
  $('only-messageable').checked = Boolean(state.settings.onlyMessageable);
  $('only-messageable-hint').textContent = `${messageable} of ${everyone.length} · no invite needed`;
  const people = scoredPeople();
  $('people-foot').hidden = !people.length;
  $('people-note').hidden = !people.length;
  const groups = { good: [], maybe: [], other: [] };
  for (const p of people) groups[p.tier].push(p);
  const blocks = [];
  for (const tier of ['good', 'maybe']) {
    if (groups[tier].length) blocks.push(h('div', { class: 'group-label' }, `${TIER_LABEL[tier]} (${groups[tier].length})`), ...groups[tier].map(personRow));
  }
  if (groups.other.length) {
    blocks.push(h('details', { class: 'people-others' }, h('summary', {}, `${TIER_LABEL.other} (${groups.other.length})`), ...groups.other.map(personRow)));
  }
  if (!people.length && everyone.length) {
    blocks.push(h('p', { class: 'hint empty-filter' }, 'No one in this list can be messaged without a connection request. Switch "Search in" to My connections, or browse your connections.'));
  }
  $('people-list').replaceChildren(...blocks);
  renderPeopleFoot();
}

function bindPeople() {
  seg($('find-scope'), Object.entries(FIND_SCOPES).map(([value, sc]) => ({ value, label: sc.label })), state.settings.findScope || 'reachable', async value => {
    state.settings = { ...state.settings, findScope: value };
    renderFindButtons();
    await saveSettings({ findScope: value });
  });
  $('browse-connections-btn').addEventListener('click', () => openSearch(CONNECTIONS_URL, 'Opening your connections…'));
  $('only-messageable').addEventListener('change', async e => {
    state.settings = { ...state.settings, onlyMessageable: e.target.checked };
    if (e.target.checked) {
      const shown = new Set(scoredPeople().map(p => p.key));
      state.selected = new Set([...state.selected].filter(k => shown.has(k)));
      saveSelection();
    }
    renderPeople();
    await saveSettings({ onlyMessageable: e.target.checked });
  });
  $('scan-btn').addEventListener('click', scanPage);
  $('next-page-btn').addEventListener('click', nextSearchPage);
  $('load-more-btn').addEventListener('click', loadMoreFromList);
  $('import-btn').addEventListener('click', () => $('import-input').click());
  $('export-page-btn').addEventListener('click', () => chrome.tabs.create({ url: 'https://www.linkedin.com/mypreferences/d/download-my-data' }));
  $('import-input').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const people = withKeys(connectionsFromCsv(await file.text()));
      const fresh = await mergePeople(people, 'import:connections');
      const good = scoredPeople().filter(p => p.tier === 'good').length;
      toast(`Imported ${people.length} connections (${fresh} new). ${good} good matches.`);
    } catch (err) {
      toast(err.message);
    }
  });
  $('clear-list-btn').addEventListener('click', async () => {
    state.scan = null;
    state.selected = new Set();
    state.listInfo = null;
    await chrome.storage.session.remove('scan');
    renderPeople();
  });
  $('select-suggested').addEventListener('click', () => {
    for (const p of scoredPeople()) if (p.tier === 'good' && !state.contactsMap.has(p.key)) state.selected.add(p.key);
    saveSelection();
    renderPeople();
  });
  $('draft-btn').addEventListener('click', async () => {
    const picked = scoredPeople().filter(p => state.selected.has(p.key))
      .map(({ key, url, name, headline, lines, messageType, format }) => ({ key, url, name, headline, lines, messageType, format }));
    state.autoOpenQueue = true;
    const res = await send({ type: 'DRAFT_BATCH', people: picked });
    if (!res.ok) { state.autoOpenQueue = false; toast(res.error); }
  });
  $('stop-batch-btn').addEventListener('click', () => send({ type: 'CANCEL_BATCH' }));
}

// ─── Tracker ──────────────────────────────────────────────────────────────────
function whenText(c) {
  if (c.status === 'replied') return `Replied ${daysAgo(c.repliedAt)}`;
  if (c.status === 'sent') return `Sent ${daysAgo(c.sentAt)}`;
  return `Drafted ${daysAgo(c.updatedAt)}`;
}

async function openProfile(url) {
  if (/linkedin\.com/.test(state.tabUrl) && state.tabId) await chrome.tabs.update(state.tabId, { url });
  else await chrome.tabs.create({ url });
}

async function startFollowUp(c) {
  await chrome.storage.session.set({ [`preset:${c.id}`]: { messageType: 'FollowUp', format: 'message' } });
  showTab('compose');
  if (state.key === c.id) {
    await applyPreset(c.id);
    renderCompose();
  } else {
    await openProfile(c.profileUrl);
  }
}

function statusSelect(c) {
  const sel = h('select', { class: `status-select ${c.status}`, 'aria-label': `Status for ${c.name || 'contact'}` },
    ...Object.entries(STATUSES).map(([v, s]) => h('option', { value: v }, s.label)));
  sel.value = c.status;
  sel.addEventListener('change', async () => {
    await setContactStatus(c.id, sel.value);
    toast(`${firstName(c.name)} marked as ${STATUSES[sel.value].label.toLowerCase()}`);
  });
  return sel;
}

function contactCard(c, due) {
  const avatar = h('div', { class: 'avatar small', 'aria-hidden': 'true' });
  setAvatar(avatar, c.name, c.photo);
  const del = h('button', { type: 'button', class: 'link danger' }, 'Delete');
  del.addEventListener('click', async () => {
    if (del.dataset.armed) { await deleteContact(c.id); return; }
    del.dataset.armed = '1';
    del.textContent = 'Click again to delete';
    setTimeout(() => { delete del.dataset.armed; del.textContent = 'Delete'; }, 3000);
  });
  return h('article', { class: `contact${due ? ' due' : ''}` },
    h('div', { class: 'contact-top' },
      avatar,
      h('div', { class: 'contact-main' },
        h('button', { type: 'button', class: 'contact-name', title: 'Open in Compose', onclick: () => openPerson({ key: c.id, url: c.profileUrl }) }, c.name || 'Unknown'),
        h('div', { class: 'contact-headline' }, c.headline || c.company || ''),
        h('div', { class: 'contact-when' }, whenText(c), due ? h('span', { class: 'due-badge' }, ' · follow-up due') : null),
      ),
      statusSelect(c),
    ),
    c.message ? h('div', { class: 'contact-message', title: 'Click to expand', onclick: e => e.currentTarget.classList.toggle('open') }, c.message) : null,
    h('div', { class: 'contact-actions' },
      c.message ? h('button', { type: 'button', class: 'link', onclick: () => openPerson({ key: c.id, url: c.profileUrl }) }, c.status === 'drafted' ? 'Open draft' : 'Open') : null,
      c.message ? h('button', { type: 'button', class: 'link', onclick: async () => { if (await copyText(c.message)) toast('Copied'); } }, 'Copy') : null,
      c.status === 'sent' ? h('button', { type: 'button', class: 'link', onclick: () => startFollowUp(c) }, 'Write follow-up') : null,
      c.status === 'drafted' && c.pendingSend ? h('button', { type: 'button', class: 'link', title: c.pendingSend === 'gmail' ? 'You opened this in Gmail' : 'You inserted this on LinkedIn',
        onclick: async () => { await setContactStatus(c.id, 'sent'); await upsertContact(c.id, { pendingSend: false }); toast('Marked as sent.'); } }, 'Sent it? Mark sent') : null,
      h('span', { class: 'spacer' }),
      del,
    ),
  );
}

async function renderTracker() {
  const [contacts, opportunities] = await Promise.all([getContacts(), getOpportunities()]);
  const days = state.settings.followUpDays;
  const now = Date.now();
  const dueIds = new Set(contacts.filter(c => isFollowUpDue(c, days, now)).map(c => c.id));
  const count = st => contacts.filter(c => c.status === st).length;
  const sent = count('sent') + count('replied');
  const replied = count('replied');
  const rate = sent ? Math.round((replied / sent) * 100) : 0;

  $('stats').replaceChildren(...[
    [contacts.length, 'People'],
    [sent, 'Sent'],
    [replied, 'Replied'],
    [sent ? `${rate}%` : '–', 'Reply rate'],
  ].map(([v, l]) => h('div', { class: 'stat' }, h('div', { class: 'stat-value' }, v), h('div', { class: 'stat-label' }, l))));

  const filters = [
    ['all', `All ${contacts.length}`],
    ...(dueIds.size ? [['due', `Follow up ${dueIds.size}`]] : []),
    ['drafted', `Drafted ${count('drafted')}`],
    ['sent', `Sent ${count('sent')}`],
    ['replied', `Replied ${replied}`],
  ];
  if (!filters.some(([id]) => id === state.trackerFilter)) state.trackerFilter = 'all';
  $('filters').replaceChildren(...filters.map(([id, label]) => h('button', {
    type: 'button', class: 'chip', role: 'radio', 'aria-checked': String(state.trackerFilter === id),
    onclick: () => { state.trackerFilter = id; renderTracker(); },
  }, label)));

  const f = state.trackerFilter;
  const list = contacts
    .filter(c => f === 'all' || (f === 'due' ? dueIds.has(c.id) : c.status === f))
    .sort((a, b) => (dueIds.has(b.id) - dueIds.has(a.id)) || (b.updatedAt - a.updatedAt));
  $('contact-list').replaceChildren(...list.map(c => contactCard(c, dueIds.has(c.id))));
  $('application-count').textContent = `${opportunities.length} saved`;
  $('application-tracker-list').replaceChildren(...opportunities.map(opportunityCard));
  $('applications-empty').hidden = !contacts.length || opportunities.length > 0;
  $('export-applications-btn').hidden = opportunities.length === 0;

  $('tracker-empty').hidden = list.length > 0 || contacts.length === 0 && opportunities.length > 0;
  $('filters').hidden = contacts.length === 0;
  $('stats').hidden = contacts.length === 0;
  $('export-btn').hidden = contacts.length === 0;
  if (!contacts.length) {
    $('tracker-empty-title').textContent = 'No one here yet';
    $('tracker-empty-text').textContent = 'Every message you write is saved here, so you can see who replied and when to follow up.';
  } else if (!list.length) {
    $('tracker-empty-title').textContent = 'Nothing in this view';
    $('tracker-empty-text').textContent = 'Try another filter.';
  }
}

async function renderDueCount() {
  const contacts = await getContacts();
  const due = contacts.filter(c => isFollowUpDue(c, state.settings.followUpDays)).length;
  $('due-count').textContent = String(due);
  $('due-count').hidden = !due;
}

function bindTracker() {
  $('export-btn').addEventListener('click', async () => {
    const csv = contactsToCsv(await getContacts());
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = h('a', { href: url, download: `outreach-tracker-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $('export-applications-btn').addEventListener('click', async () => {
    const csv = opportunitiesToCsv(await getOpportunities());
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = h('a', { href: url, download: `conectere-applications-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

// ─── Opportunity discovery and application tracking ───────────────────────────
function opportunitySearchForm() {
  return {
    roles: $('opportunity-roles').value.trim(),
    companies: $('opportunity-companies').value.trim(),
    location: $('opportunity-location').value.trim(),
    when: $('opportunity-when').value.trim(),
  };
}

function initializeOpportunitySearchForm() {
  if (state.opportunitySearchInitialized) return;
  const targets = state.settings.targets || {};
  $('opportunity-roles').value = targets.roles || '';
  $('opportunity-companies').value = targets.industries || '';
  $('opportunity-location').value = targets.where || '';
  $('opportunity-when').value = targets.when || '';
  state.opportunitySearchInitialized = true;
}

async function openOpportunitySearchSet(search) {
  const sources = buildOpportunitySearches(search);
  let opened = 0;
  try {
    for (const [index, source] of sources.entries()) {
      await chrome.tabs.create({ url: source.url, active: index === 0 });
      opened++;
    }
  } catch (error) {
    setStatus('opportunity-search-status', 'bad',
      `Opened ${opened} of ${sources.length} searches. ${error?.message || String(error)}`);
    return;
  }
  setStatus('opportunity-search-status', 'ok',
    `Opened ${sources.length} source searches. Page through each source; only your search terms were shared.`);
}

function renderOpportunitySearches(searches) {
  state.opportunitySearches = searches;
  $('opportunity-search-list').replaceChildren(...searches.map(search => {
    const summary = [
      search.roles,
      search.companies,
      search.location,
      search.when,
    ].filter(Boolean).join(' · ');
    return h('div', { class: 'opportunity-search' },
      h('div', {},
        h('strong', {}, search.roles || search.companies),
        h('span', {}, summary)),
      h('div', { class: 'opportunity-actions' },
        h('button', { type: 'button', class: 'link', onclick: () => {
          void openOpportunitySearchSet(search).catch(error => {
            setStatus('opportunity-search-status', 'bad', error?.message || String(error));
          });
        } }, 'Run'),
        h('button', { type: 'button', class: 'link danger', onclick: async () => {
          try {
            await deleteOpportunitySearch(search.id);
            await renderOpportunities();
          } catch (error) {
            setStatus('opportunity-search-status', 'bad', error?.message || String(error));
          }
        } }, 'Remove')));
  }));
}

function opportunityCard(job) {
  const fit = scoreOpportunity(job, {
    applicationProfile: state.settings.applicationProfile,
    userBio: state.settings.userBio,
    resumeDigest: state.settings.resumeDigest,
  }, state.settings.targets);
  const status = h('select', {
    class: 'status-select',
    'aria-label': `Application status for ${job.title} at ${job.company}`,
    onchange: async event => {
      try {
        await updateOpportunity(job.id, { status: event.currentTarget.value });
        toast(`${job.title} marked ${OPPORTUNITY_STATUSES[event.currentTarget.value].toLowerCase()}.`);
      } catch (error) {
        setStatus('job-read-status', 'bad', error?.message || String(error));
      }
    },
  }, ...Object.entries(OPPORTUNITY_STATUSES).map(([value, label]) => h('option', { value }, label)));
  status.value = job.status;

  const remove = h('button', { type: 'button', class: 'link danger' }, 'Remove');
  remove.addEventListener('click', async () => {
    if (!remove.dataset.armed) {
      remove.dataset.armed = '1';
      remove.textContent = 'Click again to remove';
      setTimeout(() => {
        delete remove.dataset.armed;
        remove.textContent = 'Remove';
      }, 3000);
      return;
    }
    try {
      await deleteOpportunity(job.id);
      await renderOpportunities();
    } catch (error) {
      setStatus('job-read-status', 'bad', error?.message || String(error));
    }
  });

  const title = job.url
    ? h('a', { class: 'opportunity-title opportunity-source', href: job.url, target: '_blank', rel: 'noopener noreferrer' }, job.title)
    : h('strong', { class: 'opportunity-title' }, job.title);
  const fitChip = fit.score == null
    ? h('span', { class: 'fit-chip low' }, 'Add profile details')
    : h('span', { class: `fit-chip${fit.score < 30 ? ' low' : ''}`, title: fit.evidence.join(' · ') }, `${fit.score}% fit`);
  const peopleSearch = h('button', {
    type: 'button',
    class: 'link',
    onclick: () => {
      const company = job.company.trim();
      const keywords = `${company} (recruiter OR "talent acquisition" OR "hiring manager" OR founder)`;
      void openSearch(peopleSearchUrl(keywords, { scope: state.settings.findScope || 'reachable' }), `Searching LinkedIn for people at ${company}…`)
        .catch(error => setStatus('job-read-status', 'bad', error?.message || String(error)));
    },
  }, 'Find people at company');

  const contactName = h('input', {
    class: 'input',
    type: 'text',
    maxlength: '100',
    placeholder: 'Contact name, if known',
    value: job.contactName || '',
    'aria-label': `Contact name for ${job.company}`,
  });
  const emailDraft = h('textarea', {
    class: 'input',
    rows: '7',
    maxlength: '5000',
    placeholder: 'Your editable email draft will appear here.',
    'aria-label': `Cold email draft for ${job.company}`,
  });
  emailDraft.value = job.emailDraft || '';
  emailDraft.addEventListener('change', async () => {
    try { await updateOpportunity(job.id, { emailDraft: emailDraft.value }); }
    catch (error) { setStatus('job-read-status', 'bad', error?.message || String(error)); }
  });
  const draftDetails = h('details', {
    class: 'opportunity-email',
    open: Boolean(job.emailDraft),
  },
  h('summary', {}, 'Prepare cold email'),
  h('p', { class: 'hint' }, 'Uses only this listing and details you approved in Settings. It will not guess a person or email address. Review and edit before copying.'),
  h('label', { class: 'label' }, 'Contact name (optional)', contactName),
  h('button', { type: 'button', class: 'btn small', onclick: async () => {
    try {
      const draft = createColdEmailDraft(job, state.settings, contactName.value);
      await updateOpportunity(job.id, { contactName: contactName.value.trim(), emailDraft: draft });
      emailDraft.value = draft;
      draftDetails.open = true;
      toast('Email draft saved for review.');
    } catch (error) {
      setStatus('job-read-status', 'bad', error?.message || String(error));
    }
  } }, 'Draft email'),
  emailDraft,
  h('div', { class: 'opportunity-email-actions' },
    h('button', { type: 'button', class: 'btn small', onclick: async () => {
      if (!emailDraft.value.trim()) { toast('Draft an email first.'); return; }
      if (await copyText(emailDraft.value)) toast('Email draft copied.');
      else toast('Could not copy. Select the draft text and copy it.');
    } }, 'Copy draft')));

  return h('article', { class: 'opportunity-item' },
    h('div', { class: 'opportunity-head' },
      h('div', { class: 'opportunity-copy' },
        title,
        h('div', { class: 'opportunity-company' }, job.company),
        h('div', { class: 'opportunity-meta' }, [job.location, job.employmentType, job.datePosted && `Posted ${job.datePosted}`].filter(Boolean).join(' · '))),
      fitChip),
    h('ul', { class: 'opportunity-evidence' }, ...fit.evidence.map(item => h('li', {}, item))),
    h('div', { class: 'opportunity-actions' },
      status,
      peopleSearch,
      remove,
      job.url ? h('a', { class: 'opportunity-source', href: job.url, target: '_blank', rel: 'noopener noreferrer' }, 'Source') : null),
    draftDetails);
}

async function renderOpportunities() {
  initializeOpportunitySearchForm();
  try {
    const [opportunities, searches] = await Promise.all([getOpportunities(), getOpportunitySearches()]);
    state.opportunities = opportunities;
    renderOpportunitySearches(searches);
    $('opportunity-count').textContent = `${opportunities.length} saved`;
    $('opportunity-list').replaceChildren(...opportunities.map(opportunityCard));
    $('opportunity-empty').hidden = opportunities.length > 0;
  } catch (error) {
    setStatus('job-read-status', 'bad', `Could not load saved opportunities: ${error?.message || String(error)}`);
  }
}

async function readJobPostingFromPage() {
  const button = $('read-job-posting');
  const tabId = state.tabId;
  let pageUrl = state.tabUrl;
  if (!tabId) {
    setStatus('job-read-status', 'bad', 'Open a job listing in the current tab first.');
    return;
  }
  if (!pageUrl) {
    // Chrome may hide the URL until the user invokes Conectere on the active tab.
    // The activeTab grant lets this user-triggered read recover it without `tabs` permission.
    pageUrl = await resolveCurrentTabUrl(tabId, pageUrl, chrome.scripting);
    if (!pageUrl) {
      setStatus('job-read-status', 'bad', 'Open Conectere from the job page to allow temporary access to this tab, then try again.');
      return;
    }
  }
  let origin;
  try { origin = new URL(pageUrl).origin; }
  catch { setStatus('job-read-status', 'bad', 'This page does not have a supported web address.'); return; }
  if (!origin.startsWith('https://')) {
    setStatus('job-read-status', 'bad', 'Job listing access is available on HTTPS websites only.');
    return;
  }

  button.disabled = true;
  setStatus('job-read-status', 'wait', `Requesting access to ${new URL(origin).host}…`);
  try {
    const granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
    if (!granted) throw new Error('Site access was not granted. You can still add the listing manually.');
    const currentTab = await chrome.tabs.get(tabId);
    if (!currentTab?.url || currentTab.url !== pageUrl) {
      throw new Error('This tab navigated. Reopen the job listing and read it again.');
    }
    await chrome.scripting.executeScript({ target: { tabId }, files: ['opportunity_assist.js'] });
    const result = await chrome.tabs.sendMessage(tabId, { type: 'CONECTERE_READ_JOB_POSTING' });
    if (!result?.ok) throw new Error(result?.error || 'Could not read this job listing.');
    const job = extractOpportunity(result.jsonLdScripts, result.url);
    if (!job) {
      setStatus('job-read-status', 'bad', 'No supported public JobPosting data was found. Enter the listing details below to save it.');
      return;
    }
    $('job-title').value = job.title;
    $('job-company').value = job.company;
    $('job-location').value = job.location;
    $('job-url').value = job.url;
    $('job-description').value = job.description;
    $('job-employment-type').value = job.employmentType;
    $('job-date-posted').value = job.datePosted;
    setStatus('job-read-status', 'ok', 'Listing read from public structured data. Review the fields, then save it.');
  } catch (error) {
    setStatus('job-read-status', 'bad', error?.message || String(error));
  } finally {
    button.disabled = false;
  }
}

function bindOpportunityDiscovery() {
  $('run-opportunity-search').addEventListener('click', () => {
    void openOpportunitySearchSet(opportunitySearchForm()).catch(error => {
      setStatus('opportunity-search-status', 'bad', error?.message || String(error));
    });
  });
  $('save-opportunity-search').addEventListener('click', async () => {
    try {
      await saveOpportunitySearch(opportunitySearchForm());
      await renderOpportunities();
      setStatus('opportunity-search-status', 'ok', 'Search saved in this browser.');
    } catch (error) {
      setStatus('opportunity-search-status', 'bad', error?.message || String(error));
    }
  });
  $('read-job-posting').addEventListener('click', readJobPostingFromPage);
  $('opportunity-form').addEventListener('submit', async event => {
    event.preventDefault();
    try {
      await saveOpportunity({
        title: $('job-title').value,
        company: $('job-company').value,
        location: $('job-location').value,
        url: $('job-url').value.trim(),
        description: $('job-description').value,
        employmentType: $('job-employment-type').value,
        datePosted: $('job-date-posted').value,
      });
      $('opportunity-form').reset();
      setStatus('job-read-status', 'ok', 'Opportunity saved in this browser.');
      await renderOpportunities();
    } catch (error) {
      setStatus('job-read-status', 'bad', error?.message || String(error));
    }
  });
}

// ─── Cross-site form assistance ───────────────────────────────────────────────
function renderFormScan() {
  const scan = state.formScan;
  $('form-fields').replaceChildren();
  $('fill-form-btn').hidden = !scan?.fields.some(field => field.matched);
  if (!scan) return;
  $('form-fields').replaceChildren(...scan.fields.map(field => h('label', {
    class: `form-field-row${field.matched ? '' : ' unmapped'}`,
  },
  h('input', {
    type: 'checkbox', checked: field.matched && field.empty, disabled: !field.matched,
    dataset: { fieldId: field.id },
    'aria-label': field.matched ? `Fill ${field.label}` : `${field.label} is not mapped`,
  }),
  h('span', { class: 'form-field-copy' },
    h('strong', {}, field.label),
    h('span', {}, field.matched
      ? field.empty ? `Suggested: ${field.value}` : 'Already has a value — left unchanged unless selected'
      : 'Not mapped — left untouched')))));
}

async function scanApplicationForm() {
  const button = $('scan-form-btn');
  const tabId = state.tabId;
  const url = state.tabUrl;
  if (!tabId || !url) { setStatus('form-status', 'bad', 'Open a website with a form first.'); return; }
  let origin;
  try { origin = new URL(url).origin; } catch { setStatus('form-status', 'bad', 'This page does not have a supported web address.'); return; }
  if (!origin.startsWith('https://')) {
    setStatus('form-status', 'bad', 'For safety, form assistance is available on HTTPS websites only.');
    return;
  }
  button.disabled = true;
  setStatus('form-status', 'wait', `Requesting access to ${new URL(origin).host}…`);
  try {
    // Permission is requested only after the user presses Scan and only for this site's origin.
    const granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
    if (!granted) throw new Error('Site access was not granted. You can still use the rest of Conectere.');
    const currentTab = await chrome.tabs.get(tabId);
    const currentUrl = currentTab?.url || '';
    if (!currentUrl || new URL(currentUrl).origin !== origin) {
      throw new Error('This tab navigated to another site. Reopen Forms and scan the current page.');
    }
    await chrome.scripting.executeScript({ target: { tabId }, files: ['form_assist.js'] });
    const result = await chrome.tabs.sendMessage(tabId, {
      type: 'CONECTERE_SCAN_FORM',
      profile: {
        name: state.settings.userName,
        applicationProfile: state.settings.applicationProfile,
        links: state.settings.links,
      },
    });
    if (!result?.ok) throw new Error(result?.error || 'Could not scan this page.');
    state.formScan = { tabId, origin, url: currentUrl, fields: result.fields || [] };
    $('form-origin').textContent = `Scanned ${new URL(origin).host}`;
    const mapped = state.formScan.fields.filter(field => field.matched).length;
    setStatus('form-status', mapped ? 'ok' : '', mapped
      ? `${mapped} field${mapped === 1 ? '' : 's'} matched. Review the selections before filling.`
      : 'No clearly labelled fields matched your saved details. Nothing was changed.');
    renderFormScan();
  } catch (error) {
    state.formScan = null;
    renderFormScan();
    setStatus('form-status', 'bad', error?.message || String(error));
  } finally {
    button.disabled = false;
  }
}

async function fillApplicationForm() {
  const scan = state.formScan;
  if (!scan || !state.tabId) return;
  let currentOrigin;
  try { currentOrigin = new URL(state.tabUrl).origin; } catch { currentOrigin = ''; }
  if (scan.tabId !== state.tabId || scan.url !== state.tabUrl || scan.origin !== currentOrigin) {
    state.formScan = null;
    renderFormScan();
    setStatus('form-status', '', 'The page changed. Scan it again before filling fields.');
    return;
  }
  const fields = [...$('form-fields').querySelectorAll('input[type="checkbox"]:checked')]
    .map(input => scan.fields.find(field => field.id === input.dataset.fieldId))
    .filter(field => field?.matched)
    .map(({ id, value }) => ({ id, value }));
  if (!fields.length) { setStatus('form-status', '', 'Select at least one matched field.'); return; }
  const button = $('fill-form-btn');
  button.disabled = true;
  try {
    const result = await chrome.tabs.sendMessage(state.tabId, { type: 'CONECTERE_FILL_FORM', fields });
    if (!result?.ok) throw new Error(result?.error || 'Could not fill those fields.');
    const filled = result.results.filter(item => item.filled).length;
    setStatus('form-status', filled ? 'ok' : 'bad',
      filled ? `Filled ${filled} field${filled === 1 ? '' : 's'}. Review the form; it was not submitted.` : 'No fields were filled. The page may have changed; scan again.');
  } catch (error) {
    setStatus('form-status', 'bad', error?.message || String(error));
  } finally {
    button.disabled = false;
  }
}

function bindFormAssist() {
  $('scan-form-btn').addEventListener('click', scanApplicationForm);
  $('fill-form-btn').addEventListener('click', fillApplicationForm);
}

// ─── Settings ─────────────────────────────────────────────────────────────────
function setStatus(id, tone, text) {
  const el = $(id);
  el.className = `field-status ${tone}`;
  el.textContent = text;
}

function renderKeyStatus() {
  if (state.keyStatusOverride) return;
  const s = state.settings;
  const check = s.keyChecks?.[s.provider];
  if (!activeApiKey(s)) setStatus('key-status', '', '');
  else if (!check) setStatus('key-status', 'wait', 'Saved. Not tested yet.');
  else setStatus('key-status', check.ok ? 'ok' : 'bad', check.ok ? `Working · ${check.detail}` : check.detail);
}

function renderResume() {
  const s = state.settings;
  $('resume-row').hidden = !s.resumeFileName;
  $('drop').hidden = Boolean(s.resumeFileName);
  $('resume-name').textContent = s.resumeFileName ? `✓ ${s.resumeFileName}` : '';
  $('extract-resume-btn').disabled = !s.resumeBase64 || s.engine !== 'own' || !activeApiKey(s) || s.provider === 'other';
  $('resume-extract-hint').textContent = s.provider === 'other'
    ? 'Local extraction works without a key. This optional AI step needs a PDF-capable provider and sends the PDF only after you click it.'
    : 'The PDF is read locally when you upload it. Optional AI extraction sends it to your selected provider only after you click “Refine with AI”.';
  $('summarize-resume-btn').disabled = !s.resumeBase64 || s.engine !== 'own' || !activeApiKey(s) || s.provider === 'other';
  const showDigest = s.engine === 'own' && Boolean(s.resumeBase64);
  $('digest-wrap').hidden = !showDigest;
  if (showDigest && document.activeElement !== $('digest')) {
    $('digest').value = s.resumeDigest || '';
    $('digest').placeholder = activeApiKey(s) ? 'Click “Summarize with AI” to create an optional provider summary.' : 'Add and test your API key to use provider summaries.';
  }
}

const RESUME_PROFILE_FIELDS = [
  { key: 'name', label: 'Name', target: 'userName' },
  { key: 'email', label: 'Email', target: 'applicationProfile.email' },
  { key: 'phone', label: 'Phone', target: 'applicationProfile.phone' },
  { key: 'location', label: 'Location', target: 'applicationProfile.location' },
  { key: 'employer', label: 'Current employer', target: 'applicationProfile.employer' },
  { key: 'title', label: 'Current title', target: 'applicationProfile.title' },
  { key: 'school', label: 'School', target: 'applicationProfile.school' },
  { key: 'degree', label: 'Degree / qualification', target: 'applicationProfile.degree' },
  { key: 'skills', label: 'Skills', target: 'applicationProfile.skills' },
  { key: 'experience', label: 'Experience summary', target: 'applicationProfile.experience' },
  { key: 'bio', label: 'One-line pitch', target: 'userBio' },
  { key: 'github', label: 'GitHub', target: 'links.github' },
  { key: 'portfolio', label: 'Portfolio', target: 'links.portfolio' },
  { key: 'linkedin', label: 'LinkedIn', target: 'links.linkedin' },
  { key: 'other', label: 'Other link', target: 'links.other' },
];

function resumeExtractValue(profile, key) {
  return ['github', 'portfolio', 'linkedin', 'other'].includes(key)
    ? profile?.links?.[key] || ''
    : profile?.[key] || '';
}

function settingValue(path) {
  return path.split('.').reduce((value, part) => value?.[part], state.settings) || '';
}

function renderResumeExtractReview() {
  const extracted = state.resumeExtracted;
  const root = $('resume-extract-fields');
  $('resume-extract-review').hidden = !extracted;
  root.replaceChildren();
  if (!extracted) return;
  const rows = RESUME_PROFILE_FIELDS.filter(field => resumeExtractValue(extracted, field.key));
  root.replaceChildren(...rows.map(field => {
    const current = settingValue(field.target);
    const proposed = resumeExtractValue(extracted, field.key);
    return h('label', { class: 'form-field-row' },
      h('input', {
        type: 'checkbox', checked: !current || current === proposed,
        dataset: { profileKey: field.key },
        'aria-label': `Use extracted ${field.label}`,
      }),
      h('span', { class: 'form-field-copy' },
        h('strong', {}, field.label),
        h('span', {}, proposed),
        current && current !== proposed
          ? h('span', {}, `Currently saved: ${current} · leave unchecked to keep it`) : null));
  }));
  $('apply-resume-extract-btn').disabled = rows.length === 0;
  if (!rows.length) setStatus('resume-extract-status', '', 'No usable profile details were found in the resume.');
}

async function extractResumeProfile() {
  const button = $('extract-resume-btn');
  if (button.disabled) {
    setStatus('resume-extract-status', 'bad', 'Upload a resume and configure your own AI provider in Settings first.');
    return;
  }
  const requestId = ++state.resumeExtractSeq;
  button.disabled = true;
  state.resumeExtracted = null;
  renderResumeExtractReview();
  setStatus('resume-extract-status', 'wait', `Reading ${state.settings.resumeFileName} with ${PROVIDERS[state.settings.provider].label}…`);
  try {
    const resumeSettings = await getSettings();
    const sourceFingerprint = resumeFingerprint(resumeSettings);
    const result = await send({ type: 'EXTRACT_RESUME_PROFILE' });
    if (!result.ok) throw new Error(result.error || 'Could not extract profile details from this resume.');
    const currentSettings = await getSettings();
    if (requestId !== state.resumeExtractSeq) return;
    state.settings = currentSettings;
    if (resumeFingerprint(currentSettings) !== sourceFingerprint) {
      setStatus('resume-extract-status', '', 'The resume changed while it was being read. Extract the current resume again.');
      return;
    }
    state.resumeExtracted = result.profile;
    renderResumeExtractReview();
    const count = RESUME_PROFILE_FIELDS.filter(field => resumeExtractValue(state.resumeExtracted, field.key)).length;
    setStatus('resume-extract-status', count ? 'ok' : '', count
      ? `${count} details found. Review them and choose what to save.`
      : 'No profile details were found. Check that the PDF is legible and try again.');
  } catch (error) {
    if (requestId === state.resumeExtractSeq) {
      setStatus('resume-extract-status', 'bad', error?.message || String(error));
    }
  } finally {
    if (requestId === state.resumeExtractSeq) renderResume();
  }
}

async function applyResumeExtract() {
  if (!state.resumeExtracted) return;
  const selected = new Set([...$('resume-extract-fields').querySelectorAll('input[type="checkbox"]:checked')]
    .map(input => input.dataset.profileKey));
  const patch = {};
  const applicationProfile = { ...state.settings.applicationProfile };
  const links = { ...state.settings.links };
  for (const field of RESUME_PROFILE_FIELDS) {
    if (!selected.has(field.key)) continue;
    const value = resumeExtractValue(state.resumeExtracted, field.key);
    if (field.target === 'userName') patch.userName = value;
    else if (field.target === 'userBio') patch.userBio = value;
    else if (field.target.startsWith('applicationProfile.')) applicationProfile[field.target.split('.')[1]] = value;
    else if (field.target.startsWith('links.')) links[field.target.split('.')[1]] = value;
  }
  if (Object.keys(applicationProfile).some(key => applicationProfile[key] !== state.settings.applicationProfile[key])) patch.applicationProfile = applicationProfile;
  if (Object.keys(links).some(key => links[key] !== state.settings.links[key])) patch.links = links;
  if (!selected.size) {
    setStatus('resume-extract-status', '', 'Select at least one detail to save.');
    return;
  }
  if (!Object.keys(patch).length) {
    setStatus('resume-extract-status', 'ok', 'Those details are already saved. Nothing changed.');
    return;
  }
  await saveSettings(patch);
  state.settings = await getSettings();
  renderSettings();
  renderHeader();
  renderResumeExtractReview();
  setStatus('resume-extract-status', 'ok', 'Selected profile details saved. You can review or edit them above.');
}

// Clears errors left on Compose by an earlier setup (e.g. a key that was sent to the wrong provider).
async function clearErrorJobs() {
  const all = await chrome.storage.session.get(null);
  const patch = {};
  for (const [k, job] of Object.entries(all)) {
    if (k.startsWith('job:') && job?.status === 'error') patch[k] = { ...job, status: 'idle', error: null };
  }
  if (Object.keys(patch).length) await chrome.storage.session.set(patch);
}

async function switchProvider(provider, key) {
  const prev = state.settings.provider;
  state.keyStatusOverride = false;
  const patch = { provider };
  if (key) {
    patch[`${provider}Key`] = key;
    // Don't leave the key stored under a provider it doesn't belong to.
    if (prev !== provider && state.settings[`${prev}Key`] === key) patch[`${prev}Key`] = '';
  }
  Object.assign(state.settings, patch);
  await saveSettings(patch);
  renderSettings();
  renderHeader();
  renderCompose();
  await clearErrorJobs();
}

function renderSettings() {
  const s = state.settings;
  seg($('engine-seg'), [{ value: 'free', label: 'Free' }, { value: 'own', label: 'Your API key' }], s.engine, async v => {
    state.settings.engine = v;
    await saveSettings({ engine: v });
    renderSettings();
    renderCompose();
    await clearErrorJobs();
  });
  $('free-settings').hidden = s.engine !== 'free';
  $('own-settings').hidden = s.engine !== 'own';

  seg($('provider-seg'), Object.entries(PROVIDERS).map(([value, p]) => ({ value, label: p.label })), s.provider, v => switchProvider(v));
  $('api-key').value = activeApiKey(s) || '';
  $('api-key').placeholder = PROVIDERS[s.provider].keyHint;
  $('model').value = activeModel(s);
  $('model').placeholder = s.provider === 'other' ? 'e.g. llama-3.3-70b' : PROVIDERS[s.provider].defaultModel;
  $('provider-note').hidden = s.provider !== 'gemini';
  $('other-provider-settings').hidden = s.provider !== 'other';
  $('other-provider-note').hidden = s.provider !== 'other';
  $('other-base-url').value = s.otherBaseUrl || '';
  renderKeyStatus();

  $('user-name').value = s.userName || '';
  $('user-bio').value = s.userBio || '';
  for (const input of document.querySelectorAll('[data-application-field]')) {
    input.value = s.applicationProfile?.[input.dataset.applicationField] || '';
  }
  renderResumeExtractReview();
  $('my-stage').replaceChildren(...Object.entries(MY_STAGES).map(([v, label]) => h('option', { value: v }, label)));
  $('my-stage').value = s.myStage || 'student';
  for (const input of document.querySelectorAll('[data-link]')) input.value = s.links?.[input.dataset.link] || '';
  renderTargetsSettings();
  renderResume();
  $('note-limit').value = String(s.noteLimit);
  $('followup-days').value = String(s.followUpDays);
}

// Reads the links (GitHub, portfolio, LinkedIn…) out of the resume PDF, locally. Only fills empty fields.
async function fillLinksFromResume() {
  const s = state.settings;
  if (!s.resumeBase64 || s.linksFromResume === resumeFingerprint(s)) return;
  let found = {};
  try { found = classifyLinks(await extractPdfLinks(s.resumeBase64)); } catch (_) { /* unreadable PDF: links stay manual */ }
  const links = { ...s.links };
  const added = [];
  for (const [k, v] of Object.entries(found)) {
    if (v && !links[k]) { links[k] = v; added.push(LINK_FIELDS[k]); }
  }
  await saveSettings({ links, linksFromResume: resumeFingerprint(s) });
  state.settings = await getSettings();
  for (const input of document.querySelectorAll('[data-link]')) {
    if (document.activeElement !== input) input.value = state.settings.links[input.dataset.link] || '';
  }
  $('links-found').textContent = added.length ? `found ${added.join(', ')} in your resume` : 'none found in your resume; add them here';
  renderLinksHint();
  if (added.length) toast(`Found ${added.join(', ')} in your resume`);
}

async function summarizeResumeWithAI() {
  const s = state.settings;
  if (s.engine !== 'own' || s.provider === 'other' || !s.resumeBase64 || !activeApiKey(s)) {
    setStatus('digest-status', 'bad', 'Choose a PDF-capable provider and test its API key first.');
    return;
  }
  const button = $('summarize-resume-btn');
  button.disabled = true;
  button.textContent = 'Summarizing…';
  setStatus('digest-status', 'wait', 'Sending the PDF to your selected AI provider…');
  try {
    const result = await send({ type: 'BUILD_DIGEST' });
    if (!result.ok) throw new Error(result.error || 'Could not summarize this resume.');
    state.settings = await getSettings();
    $('digest').value = result.digest || '';
    setStatus('digest-status', 'ok', 'AI summary saved. You can edit it below.');
  } catch (error) {
    setStatus('digest-status', 'bad', error?.message || String(error));
  } finally {
    button.textContent = 'Summarize with AI';
    renderResume();
    button.disabled = false;
  }
}

function readResume(file) {
  if (!file) return;
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) { toast('Please choose a PDF'); return; }
  if (file.size > 4 * 1024 * 1024) { toast('That PDF is over 4 MB'); return; }
  const uploadId = ++state.resumeExtractSeq;
  state.resumeExtracted = null;
  setStatus('resume-extract-status', '', '');
  renderResumeExtractReview();
  const reader = new FileReader();
  reader.onload = async () => {
    if (uploadId !== state.resumeExtractSeq) return;
    const resumeBase64 = String(reader.result).split(',')[1];
    // Save immediately so the resume isn't lost if the panel closes before Settings are saved.
    await saveSettings({ resumeBase64, resumeFileName: file.name, resumeDigest: '', resumeDigestFor: '' });
    if (uploadId !== state.resumeExtractSeq) return;
    state.settings = await getSettings();
    renderResume();
    renderHeader();
    setStatus('resume-extract-status', 'wait', 'Reading your resume locally…');
    try {
      state.resumeExtracted = await extractResumeProfileLocally(resumeBase64);
      if (uploadId !== state.resumeExtractSeq) return;
      renderResumeExtractReview();
      const count = RESUME_PROFILE_FIELDS.filter(field => resumeExtractValue(state.resumeExtracted, field.key)).length;
      setStatus('resume-extract-status', count ? 'ok' : '', count
        ? `${count} details found locally. Review them and choose what to save.`
        : 'No common profile details were found. Add them manually or use Refine with AI.');
      toast(`Resume saved · ${count} details found locally`);
      $('resume-extract-review').scrollIntoView({ block: 'nearest' });
    } catch (error) {
      setStatus('resume-extract-status', 'bad', error?.message || 'Could not read this PDF locally.');
      toast('Resume saved; local extraction could not read it');
    }
    await fillLinksFromResume();
    renderResume();
    renderResumeExtractReview();
  };
  reader.onerror = () => toast("Couldn't read that file");
  reader.readAsDataURL(file);
}

function bindSettings() {
  // Own API key
  $('api-key').addEventListener('change', () => saveSettings({ [keyField(state.settings)]: $('api-key').value.trim() }));
  // Pasting a key picks the matching provider, so a Gemini key never goes to Claude.
  $('api-key').addEventListener('input', () => {
    state.keyStatusOverride = false;
    if (state.settings.provider === 'other') return;
    const key = $('api-key').value.trim();
    const detected = providerForKey(key);
    if (detected && detected !== state.settings.provider) {
      const label = PROVIDERS[detected].label;
      void switchProvider(detected, key).then(() => toast(`That's a ${label} key, so I switched to ${label}.`));
    }
  });
  $('other-base-url').addEventListener('input', () => { state.keyStatusOverride = false; });
  $('other-base-url').addEventListener('change', () => saveSettings({ otherBaseUrl: $('other-base-url').value.trim() }));
  $('model').addEventListener('change', () => {
    state.keyStatusOverride = false;
    saveSettings({ [modelField(state.settings)]: $('model').value.trim() || PROVIDERS[state.settings.provider].defaultModel });
  });
  $('show-key-btn').addEventListener('click', () => {
    const show = $('api-key').type === 'password';
    $('api-key').type = show ? 'text' : 'password';
    $('show-key-btn').textContent = show ? 'Hide' : 'Show';
  });
  $('test-key-btn').addEventListener('click', () => {
    state.keyStatusOverride = true;
    const apiKey = $('api-key').value.trim();
    if (!apiKey) { setStatus('key-status', 'bad', 'Paste your API key first.'); return; }
    const provider = state.settings.provider === 'other'
      ? 'other'
      : providerForKey(apiKey) || state.settings.provider;
    const model = $('model').value.trim() || PROVIDERS[provider].defaultModel;
    if (provider === 'other' && !model) {
      setStatus('key-status', 'bad', 'Enter the model name for this provider.');
      return;
    }
    let origins;
    try {
      origins = provider === 'other'
        ? [otherProviderOrigin($('other-base-url').value.trim())]
        : [PROVIDERS[provider].origin];
    } catch (error) {
      setStatus('key-status', 'bad', error.message);
      return;
    }
    // Ask for access to the provider's API host only now, when the user opts in (least privilege).
    // Must be called inside the click; the requests also work without it (the APIs allow CORS), so don't block on it.
    const permissionRequest = chrome.permissions.request({ origins }).catch(() => false);
    $('test-key-btn').disabled = true;
    setStatus('key-status', 'wait', 'Requesting API host access…');
    void (async () => {
      try {
        if (provider === 'other' && !(await permissionRequest)) {
          throw new Error('Permission to contact this API host was not granted.');
        }
        if (provider !== state.settings.provider) await switchProvider(provider, apiKey);
        const baseUrl = $('other-base-url').value.trim();
        await saveSettings({
          [`${provider}Key`]: apiKey,
          [`${provider}Model`]: model,
          ...(provider === 'other' ? { otherBaseUrl: baseUrl } : {}),
        });
        setStatus('key-status', 'wait', 'Testing…');
        const res = await send({
          type: 'TEST_KEY', provider, apiKey, model,
          ...(provider === 'other' ? { baseUrl } : {}),
        });
        const check = { ok: Boolean(res.ok), detail: res.detail || res.error || '', at: Date.now() };
        await saveSettings({ keyChecks: { ...(state.settings.keyChecks || {}), [provider]: check } });
        state.settings = await getSettings();
        state.keyStatusOverride = false;
        renderKeyStatus();
        if (check.ok) {
          await clearErrorJobs();
        }
      } catch (error) {
        setStatus('key-status', 'bad', error?.message || String(error));
      } finally {
        $('test-key-btn').disabled = false;
      }
    })();
  });

  // About you
  // Saved on every keystroke (not debounced) so closing the panel right after typing never loses anything.
  const saveName = () => saveSettings({ userName: $('user-name').value.trim() });
  const saveBio = () => saveSettings({ userBio: $('user-bio').value.trim() });
  const saveDigest = () => saveSettings({ resumeDigest: $('digest').value.trim() });
  $('user-name').addEventListener('input', saveName);
  $('user-bio').addEventListener('input', saveBio);
  $('digest').addEventListener('input', saveDigest);
  for (const input of document.querySelectorAll('[data-application-field]')) {
    input.addEventListener('input', () => {
      const applicationProfile = { ...state.settings.applicationProfile, [input.dataset.applicationField]: input.value.trim() };
      state.settings.applicationProfile = applicationProfile;
      void saveSettings({ applicationProfile });
    });
  }
  for (const id of ['user-name', 'user-bio', 'digest']) $(id).addEventListener('change', () => toast('Saved'));

  const drop = $('drop');
  drop.addEventListener('click', () => $('resume-input').click());
  drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('resume-input').click(); } });
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); readResume(e.dataTransfer.files[0]); });
  $('resume-input').addEventListener('change', e => readResume(e.target.files[0]));
  $('profile-import-btn').addEventListener('click', () => {
    showTab('settings');
    $('resume-input').click();
  });
  $('resume-remove').addEventListener('click', async () => {
    ++state.resumeExtractSeq;
    state.resumeExtracted = null;
    await saveSettings({ resumeBase64: '', resumeFileName: '', resumeDigest: '', resumeDigestFor: '' });
    state.settings = await getSettings();
    $('resume-input').value = '';
    renderResume();
    renderResumeExtractReview();
    setStatus('resume-extract-status', '', '');
    toast('Resume removed');
  });
  $('extract-resume-btn').addEventListener('click', extractResumeProfile);
  $('apply-resume-extract-btn').addEventListener('click', applyResumeExtract);
  $('summarize-resume-btn').addEventListener('click', summarizeResumeWithAI);

  $('my-stage').addEventListener('change', async () => {
    await saveSettings({ myStage: $('my-stage').value });
      toast('Saved');
  });
  const saveLinks = async () => {
    const links = { ...state.settings.links };
    for (const input of document.querySelectorAll('[data-link]')) links[input.dataset.link] = input.value.trim();
    state.settings.links = links;
    await saveSettings({ links });
  };
  for (const input of document.querySelectorAll('[data-link]')) input.addEventListener('input', saveLinks);
  for (const input of document.querySelectorAll('[data-target]')) {
    input.addEventListener('input', () => saveTargets({ [input.dataset.target]: input.value.trim() }));
  }

  // Preferences
  $('note-limit').addEventListener('change', async () => { await saveSettings({ noteLimit: Number($('note-limit').value) }); toast('Saved'); });
  $('followup-days').addEventListener('change', async () => { await saveSettings({ followUpDays: Number($('followup-days').value) }); toast('Saved'); });

  // Data
  $('clear-btn').addEventListener('click', async () => {
    const b = $('clear-btn');
    if (!b.dataset.armed) {
      b.dataset.armed = '1';
      b.textContent = 'Click again to delete everything';
      setTimeout(() => { delete b.dataset.armed; b.textContent = 'Clear all data'; }, 3500);
      return;
    }
    await chrome.storage.local.clear();
    await chrome.storage.session.clear();
    location.reload();
  });
}

// ─── Storage sync ─────────────────────────────────────────────────────────────
async function onStorageChanged(changes, area) {
  if (area === 'session' && state.key) {
    const change = changes[`job:${state.key}`];
    if (change) {
      const job = change.newValue || null;
      if (job?.startedAt !== state.job?.startedAt) state.hookSelection = null;
      state.job = job;
      renderPerson();
      renderJob();
      renderReadCheck();
      if (state.reinsert?.key === state.key && job && !isJobActive(job)) {
        const { fitTry } = state.reinsert;
        state.reinsert = null;
        if (job.status === 'done' && job.message) void onInsert({ fitTry });
      }
    }
  }
  if (area === 'session' && changes.notice?.newValue?.text) toast(changes.notice.newValue.text, 5000);
  if (area === 'session' && changes.batch) {
    const before = state.batch;
    state.batch = changes.batch.newValue || null;
    if (!$('tab-people').hidden) renderPeople();
    maybeStartQueue();
    renderQueueBar();
    if (before?.running && !state.batch?.running) {
      // Drafted people are unticked so "Draft" can't accidentally redo them.
      for (const it of state.batch?.items || []) if (it.status === 'done') state.selected.delete(it.key);
      saveSelection();
      if (!$('tab-people').hidden) renderPeople();
      const done = (state.batch?.items || []).filter(i => i.status === 'done').length;
      toast(`Drafted ${done} message${done === 1 ? '' : 's'}. Open a person to review and send.`);
    }
  }
  if (area !== 'local') return;
  if (Object.keys(changes).some(isSettingsKey)) {
    state.settings = await getSettings();
    renderHeader();
    renderKeyStatus();
    renderResume();
    renderLinksHint();
    renderTargetCard();
    if (changes.targets && !$('tab-people').hidden) renderPeople();
    if (changes.noteLimit) $('note-limit').value = String(state.settings.noteLimit);
    if (state.key) renderJob();
  }
  if ((changes.opportunities || changes.opportunitySearches) && !$('tab-opportunities').hidden) {
    await renderOpportunities();
  }
  if (changes.opportunities && !$('tab-tracker').hidden) await renderTracker();
  if (changes.contacts) {
    state.contactsMap = new Map((await getContacts()).map(c => [c.id, c]));
    if (!$('tab-people').hidden) renderPeople();
    if (state.key) {
      state.contact = await getContact(state.key);
      renderHistory();
      renderJourney();
      renderAfterInsert();
    }
    await renderDueCount();
    if (!$('tab-tracker').hidden) await renderTracker();
  }
}

// ─── Boot ─────────────────────────────────────────────────────────────────────
async function init() {
  await migrateLegacySettings();
  if (await repairMisfiledKeys()) await clearErrorJobs();
  state.settings = await getSettings();
  void fillLinksFromResume(); // resumes uploaded before link extraction existed
  $('version').textContent = `Conectere ${chrome.runtime.getManifest().version}`;
  buildComposeForm();
  bindTabs();
  bindCompose();
  bindTracker();
  bindOpportunityDiscovery();
  bindFormAssist();
  bindPeople();
  bindQueue();
  bindSettings();
  const kept = await chrome.storage.session.get(['scan', 'batch', 'queue']);
  state.queue = kept.queue || null;
  if (kept.scan) { state.scan = kept.scan; state.selected = new Set(kept.scan.selected || []); }
  state.batch = kept.batch || null;
  renderQueueBar();
  state.contactsMap = new Map((await getContacts()).map(c => [c.id, c]));
  renderSettings();
  await renderOpportunities();
  renderHeader();
  if (!isConfigured(state.settings)) showTab('settings');
  await refreshActiveTab();
  await renderDueCount();

  chrome.tabs.onActivated.addListener(() => refreshActiveTab());
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (tabId === state.tabId && (info.url || info.status === 'complete')) void refreshActiveTab();
    // A search we opened from "Find people who hire": scan it once LinkedIn has rendered the results.
    if (tabId === state.tabId && info.status === 'complete' && state.pendingScan && Date.now() - state.pendingScan.at < 60_000) {
      state.pendingScan = null;
      setTimeout(() => { showTab('people'); void scanPage(); }, 2500);
    }
    if (tabId === state.tabId && info.url && !$('tab-people').hidden) renderFindButtons();
  });
  chrome.windows.onFocusChanged.addListener(() => refreshActiveTab());
  chrome.storage.onChanged.addListener(onStorageChanged);
}

void init();
