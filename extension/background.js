// background.js: service worker.
// Runs every generation job here (not in the UI), and writes progress to chrome.storage.session.
// The side panel only renders that state, so closing or switching away never loses a result.
import {
  getSettings, saveSettings, isConfigured, profileKey, profileHref, upsertContact, getContact, getContacts,
  isFollowUpDue, setContactStatus, migrateLegacyRecent, isJobActive, repairMisfiledKeys, migrateLegacySettings,
  assessSeniority, resolveAddress, applyGreeting, detectAddress, firstNameOf,
  appendLinks, stripLinks, linkReserve, splitSubject, joinSubject, findEmail, splitHeadline, renameContact,
} from './lib/shared.js';
import { makeEngine, previousFromContact } from './lib/engine.js';
import * as claude from './lib/anthropic.js';
import * as openai from './lib/openai.js';
import * as gemini from './lib/gemini.js';
import * as other from './lib/other.js';

// ─── Setup ────────────────────────────────────────────────────────────────────
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
chrome.action.onClicked.addListener(tab => {
  if (Number.isInteger(tab?.windowId)) {
    void chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  }
});

chrome.runtime.onInstalled.addListener(async () => {
  await migrateLegacyRecent();
  await migrateLegacySettings();
  await repairMisfiledKeys();
  await chrome.alarms.create('followups', { periodInMinutes: 60 });
  await updateBadge();
});
chrome.runtime.onStartup.addListener(updateBadge);
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'followups') void updateBadge(); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.contacts || changes.followUpDays)) void updateBadge();
});

async function updateBadge() {
  const [s, contacts] = await Promise.all([getSettings(), getContacts()]);
  const due = contacts.filter(c => isFollowUpDue(c, s.followUpDays)).length;
  await chrome.action.setBadgeBackgroundColor({ color: '#426B42' });
  await chrome.action.setBadgeText({ text: due ? String(due) : '' });
  const plural = due > 1 ? 's' : '';
  await chrome.action.setTitle({ title: due ? `Conectere: ${due} follow-up${plural} due` : 'Open Conectere' });
}

// ─── Router ───────────────────────────────────────────────────────────────────
const handlers = {
  START_JOB: startJob,
  REWRITE: rewrite,
  REFINE: refine,
  PREVIEW: ({ tabId }) => tabRequest(tabId, { action: 'previewProfile' }),
  INSERT: ({ tabId, text }) => tabRequest(tabId, { action: 'insertMessage', text }),
  TEST_KEY: testApiKey,
  BUILD_DIGEST: buildDigest,
  SCAN_PEOPLE: ({ tabId }) => tabRequest(tabId, { action: 'scanPeople' }),
  LOAD_MORE: loadMoreList,
  DRAFT_BATCH: draftBatch,
  CANCEL_BATCH: async () => { batchCancelled = true; return {}; },
  WATCH_GMAIL: watchGmail,
  EXTRACT_RESUME_PROFILE: extractResumeProfile,
  GMAIL_SENT: (_msg, sender) => gmailSendResult(sender, true),
  GMAIL_UNDONE: (_msg, sender) => gmailSendResult(sender, false),
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handler = handlers[msg?.type];
  if (!handler) return false;
  Promise.resolve(handler(msg, sender))
    .then(result => sendResponse({ ok: true, ...result }))
    .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
  return true;
});

// ─── Gmail: mark the person as sent when the email goes out ──────────────────
// "Open in Gmail" opens a compose tab. With the user's OK (optional mail.google.com permission, asked on that
// click), a tiny read-only watcher runs in that one tab and reports Gmail's own "Message sent" notice.
// It reads no email content, and it's only injected into tabs the extension opened for a draft.
const GMAIL_WATCH_MS = 60 * 60 * 1000;
const gmailWatchKey = tabId => `gmailWatch:${tabId}`;

async function watchGmail({ tabId, key }) {
  if (!tabId || !key) return { watching: false };
  await chrome.storage.session.set({ [gmailWatchKey(tabId)]: { key, at: Date.now() } });
  await injectGmailWatcher(tabId);
  return { watching: true };
}

async function injectGmailWatcher(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, func: gmailSentWatcher });
  } catch (_) { /* no permission, or the tab is still loading: the tab-update listener tries again */ }
}

// Runs inside the Gmail tab. Gmail announces "Message sent" (and "Sending undone" after Undo) in a live region.
function gmailSentWatcher() {
  if (window.__outreachGmailWatch) return;
  window.__outreachGmailWatch = true;
  let sent = false;
  let queued = false;
  const notices = () => [...document.querySelectorAll('[role="alert"], [role="status"], [aria-live]')]
    .map(e => e.textContent || '').join(' ');
  const check = () => {
    queued = false;
    const t = notices();
    if (!sent && /\b(?:message sent|your message has been sent)\b/i.test(t)) {
      sent = true;
      chrome.runtime.sendMessage({ type: 'GMAIL_SENT' }).catch(() => {});
    } else if (sent && /sending undone/i.test(t)) {
      sent = false;
      chrome.runtime.sendMessage({ type: 'GMAIL_UNDONE' }).catch(() => {});
    }
  };
  new MutationObserver(() => { if (!queued) { queued = true; setTimeout(check, 300); } })
    .observe(document.documentElement, { subtree: true, childList: true, characterData: true });
  check();
}

async function gmailSendResult(sender, sent) {
  const tabId = sender?.tab?.id;
  if (!tabId) return {};
  const k = gmailWatchKey(tabId);
  const watch = (await chrome.storage.session.get(k))[k];
  if (!watch || Date.now() - watch.at > GMAIL_WATCH_MS) return {};
  const contact = await getContact(watch.key);
  if (!contact) return {};
  if (sent) {
    await setContactStatus(watch.key, 'sent');
    await upsertContact(watch.key, { historyEntry: { kind: 'sent-gmail', message: contact.message || '' } });
    await chrome.storage.session.set({ notice: { text: `Marked ${contact.name || 'them'} as sent (email). Follow-up reminder set.`, at: Date.now() } });
  } else if (contact.status === 'sent') {
    await setContactStatus(watch.key, 'drafted');
    await upsertContact(watch.key, { pendingSend: 'gmail' });
    await chrome.storage.session.set({ notice: { text: 'Gmail send undone: back to Drafted.', at: Date.now() } });
  }
  void updateBadge();
  return {};
}

chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== 'complete') return;
  const k = gmailWatchKey(tabId);
  const watch = (await chrome.storage.session.get(k))[k];
  if (watch && Date.now() - watch.at < GMAIL_WATCH_MS) await injectGmailWatcher(tabId);
});
chrome.tabs.onRemoved.addListener(tabId => { void chrome.storage.session.remove(gmailWatchKey(tabId)); });

// ─── Content script access ────────────────────────────────────────────────────
async function tabRequest(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (_) {
    // Tab was open before the extension loaded: inject once, then retry.
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content_script.js'] });
    return chrome.tabs.sendMessage(tabId, message);
  }
}

// ─── Job state (chrome.storage.session, one entry per profile) ────────────────
const jobStorageKey = key => `job:${key}`;

async function getJob(key) {
  const k = jobStorageKey(key);
  return (await chrome.storage.session.get(k))[k] || null;
}

async function patchJob(key, patch) {
  const job = { ...(await getJob(key)), ...patch, updatedAt: Date.now() };
  await chrome.storage.session.set({ [jobStorageKey(key)]: job });
  return job;
}

// MV3 workers can be stopped after ~30s idle; a long research call must keep it awake.
let running = 0;
let keepAlive = null;
function trackRunning(delta) {
  running += delta;
  if (running > 0 && !keepAlive) keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000);
  if (running <= 0 && keepAlive) { clearInterval(keepAlive); keepAlive = null; running = 0; }
}

// `key` may be a { current } ref when the job can move to another key mid-run (see startJob).
async function withJob(key, fn) {
  trackRunning(1);
  try {
    await fn();
  } catch (err) {
    await patchJob(typeof key === 'string' ? key : key.current, { status: 'error', error: err?.message || String(err), stage: null });
  } finally {
    trackRunning(-1);
  }
}

// ─── Who we're writing to, and how the finished message is shaped ─────────────
// Peer → first name; senior → Sir / Ma'am. Decided here (not by the AI) so it works for every engine.
// Sir or Ma'am comes from the pronouns on the profile, then recommendations ("She leads…"), then (with an AI key) a
// short question about the name. If none of those is sure, "Hello Sir/Ma'am,".
const genderCache = new Map();
async function audienceFor(profile, prefs, s, engine) {
  const seniority = assessSeniority(profile, s.myStage);
  let hint = profile.genderHint;
  if (!hint && !profile.pronouns && seniority.level === 'senior' && engine?.guessGender && profile.name) {
    const name = profile.name.trim().toLowerCase();
    if (!genderCache.has(name)) genderCache.set(name, await engine.guessGender(profile.name).catch(() => null));
    hint = genderCache.get(name);
  }
  return { ...seniority, address: resolveAddress(prefs.address || 'auto', seniority, profile.pronouns, hint) };
}

// What the engine needs on top of the user's prefs: room for the link line in notes, and the address.
function enginePrefs(prefs, s, audience) {
  return {
    ...prefs,
    addressAs: audience.address,
    reserve: prefs.includeLinks ? linkReserve(s.links, prefs.format) : 0,
  };
}

// Apply the same greeting, subject line, and links to every generated message.
function shapeMessage(message, { prefs, s, audience, profile }) {
  let text = applyGreeting(stripLinks(message), audience.address, firstNameOf(profile.name));
  if (prefs.format === 'email') {
    const { subject, body } = splitSubject(text);
    const fallback = prefs.goal ? prefs.goal.slice(0, 70) : `${s.myStage === 'student' ? 'Internship' : 'Opportunity'} enquiry from ${s.userName || 'a student'}`;
    text = joinSubject(subject || fallback, body);
  }
  if (prefs.includeLinks) text = appendLinks(text, s.links, prefs.format, s.noteLimit).message;
  return text;
}

// ─── Jobs ─────────────────────────────────────────────────────────────────────
async function startJob({ tabId, mode, prefs }) {
  const tab = await chrome.tabs.get(tabId);
  let key = profileKey(tab.url);
  if (!key) throw new Error('Open a LinkedIn profile first.');

  const s = await getSettings();
  if (!isConfigured(s)) {
    throw new Error('Add your API key in Settings first.');
  }
  const existing = await getJob(key);
  if (isJobActive(existing)) throw new Error('Already working on this profile.');

  await saveSettings({ lastPrefs: { ...prefs, goal: '', address: 'auto' } }); // ask + address are per person
  const engine = makeEngine(s);
  const stages = [
    'read',
    ...(engine.needsResumeDigest() ? ['resume'] : []),
    ...(mode === 'deep' ? ['research'] : []),
    'write',
  ];
  await chrome.storage.session.set({
    [jobStorageKey(key)]: {
      key, mode, prefs, stages, stage: 'read', status: 'running', engine: engine.kind, canRefine: engine.canRefine,
      startedAt: Date.now(), updatedAt: Date.now(), profile: null, hooks: [], selectedHooks: [], message: '', error: null,
    },
  });

  const ref = { current: key };
  void withJob(ref, async () => {
    const scraped = await tabRequest(tabId, { action: 'scrapeProfile' }).catch(() => null);
    if (!scraped?.success) throw new Error(scraped?.error || "Couldn't read this profile. Scroll the page once and try again.");
    const profile = scraped.data;
    const readKey = profileKey(profile.profileUrl);
    if (readKey && readKey !== key) {
      // LinkedIn swapped a member-ID link (/in/ACoAA…) for the person's own address while we read: same person,
      // so move the job to the new address (the panel follows the tab's URL). Anything else is a real page change.
      if (!/\/in\/acoa/i.test(key)) throw new Error('The page changed while reading. Try again.');
      const moved = await getJob(key);
      await chrome.storage.session.set({ [jobStorageKey(readKey)]: { ...moved, key: readKey } });
      await chrome.storage.session.remove(jobStorageKey(key));
      await renameContact(key, readKey);
      key = readKey;
      ref.current = readKey;
    }
    await patchJob(key, { profile, stage: stages[1] });

    if (stages.includes('resume')) {
      await engine.buildResumeDigest();
      await patchJob(key, { stage: stages[stages.indexOf('resume') + 1] });
    }

    const previous = prefs.messageType === 'FollowUp' ? previousFromContact(await getContact(key)) : null;
    const audience = await audienceFor(profile, prefs, s, engine);
    const ep = enginePrefs(prefs, s, audience);
    await patchJob(key, { audience });
    let result;
    if (mode === 'deep') {
      const research = await engine.research({ profile, prefs: ep });
      const selectedHooks = research.hooks.slice(0, 2);
      await patchJob(key, {
        stage: 'write', research, profile: research.profile, hooks: research.hooks,
        selectedHooks: selectedHooks.map((_, i) => i),
      });
      result = await engine.write({ research, selectedHooks, prefs: ep, previous, audience });
    } else {
      result = await engine.quick({ profile, prefs: ep, previous, audience });
    }
    await finishJob(key, result, { prefs, s, audience, profile }, 'generated');
  });

  return { key };
}

async function finishJob(key, { message: raw, modelUsed }, ctx, kind) {
  const { prefs, s, audience, profile } = ctx;
  const message = shapeMessage(raw, ctx);
  const job = await patchJob(key, {
    status: 'done', stage: null, message, modelUsed: modelUsed || null, error: null,
    audience, addressUsed: detectAddress(message), format: prefs.format,
    recipientEmail: prefs.format === 'email' ? findEmail(profile.rawText || profile.about) : '',
  });
  const p = job.profile || {};
  const email = findEmail(profile.rawText || profile.about);
  await upsertContact(key, {
    name: p.name, headline: p.headline, company: p.currentCompany, email, photo: p.photo || '',
    profileUrl: profileKey(p.profileUrl) === key ? profileHref(p.profileUrl) : undefined,
    message, messageType: prefs.messageType, format: prefs.format,
    historyEntry: { message, kind },
  });
}

// Writes again from the stored profile + research, e.g. after the user picks different hooks.
async function rewrite({ key, selectedHooks, prefs }) {
  const job = await getJob(key);
  if (!job?.profile) throw new Error('Start a new message for this profile first.');
  if (isJobActive(job)) throw new Error('Still working on this one.');
  const s = await getSettings();
  const engine = makeEngine(s);
  await patchJob(key, { status: 'running', stage: 'write', stages: (job.stages || ['write']).filter(x => x !== 'resume'), prefs, selectedHooks, error: null, startedAt: Date.now() });
  void withJob(key, async () => {
    const previous = prefs.messageType === 'FollowUp' ? previousFromContact(await getContact(key)) : null;
    const hooks = (selectedHooks || []).map(i => job.hooks[i]).filter(Boolean);
    const audience = await audienceFor(job.profile, prefs, s, engine);
    const ep = enginePrefs(prefs, s, audience);
    const result = job.research
      ? await engine.write({ research: job.research, selectedHooks: hooks, prefs: ep, previous, audience })
      : await engine.quick({ profile: job.profile, prefs: ep, previous, audience });
    await finishJob(key, result, { prefs, s, audience, profile: job.profile }, 'rewritten');
  });
  return { key };
}

async function refine({ key, instruction, message, address, includeLinks }) {
  const job = await getJob(key);
  const s = await getSettings();
  const engine = makeEngine(s);
  if (!engine.canRefine) throw new Error('Quick edits need your own API key. Use Regenerate instead.');
  if (isJobActive(job)) throw new Error('Still working on this one.');
  // Use the panel's current "Address them as" and "Add my links", not the ones from when the message was first written.
  const prefs = { ...(job?.prefs || s.lastPrefs), ...(address ? { address } : {}), ...(includeLinks == null ? {} : { includeLinks }) };
  const profile = job?.profile || {};
  const audience = await audienceFor(profile, prefs, s, engine);
  await patchJob(key, { status: 'running', stage: 'write', stages: ['write'], error: null, startedAt: Date.now() });
  void withJob(key, async () => {
    // Links are stripped before the rewrite and added back afterwards, so they never get reworded.
    const result = await engine.refine({ message: stripLinks(message), instruction, prefs: enginePrefs(prefs, s, audience) });
    await finishJob(key, result, { prefs, s, audience, profile }, `refined:${instruction}`);
  });
  return { key };
}

// ─── Loading more of a list, gently ───────────────────────────────────────────
// Each "Show more results" click loads ~10 people (checked live). A burst of hundreds of automated clicks is what
// LinkedIn flags, so a run is at most 10 clicks (~100 people, with pauses) and a day at most 50 (~500 people).
const LOAD_MORE_PER_RUN = 10;
const LOAD_MORE_PER_DAY = 50;
const PEOPLE_PER_CLICK = 10;

async function loadMoreList({ tabId }) {
  const today = new Date().toISOString().slice(0, 10);
  const { loadMoreLog } = await chrome.storage.local.get('loadMoreLog');
  const used = loadMoreLog?.date === today ? loadMoreLog.clicks : 0;
  const left = LOAD_MORE_PER_DAY - used;
  if (left <= 0) {
    throw new Error("That's about 500 people loaded today, the safe limit for your account. Continue tomorrow, or import your connections from LinkedIn's export (no limit, no automation).");
  }
  const res = await tabRequest(tabId, { action: 'loadMore', maxClicks: Math.min(LOAD_MORE_PER_RUN, left) });
  if (!res?.success) throw new Error(res?.error || "Couldn't load more from this page.");
  await chrome.storage.local.set({ loadMoreLog: { date: today, clicks: used + (res.clicks || 0) } });
  return { ...res, leftToday: Math.max(0, left - (res.clicks || 0)) * PEOPLE_PER_CLICK };
}

// ─── Drafting for several people picked on a list page ────────────────────────
// Drafts from what the list shows (name + headline). No profile is opened, so nothing on LinkedIn is automated;
// the user opens a person to review and send, and can rewrite from their full profile then.
let batchCancelled = false;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function setBatch(patch) {
  const { batch } = await chrome.storage.session.get('batch');
  const next = { ...(batch || {}), ...patch, updatedAt: Date.now() };
  await chrome.storage.session.set({ batch: next });
  return next;
}

async function draftBatch({ people }) {
  const s = await getSettings();
  if (!isConfigured(s)) throw new Error('Add your API key in Settings first.');
  const { batch } = await chrome.storage.session.get('batch');
  if (batch?.running && Date.now() - (batch.updatedAt || 0) < 120_000) throw new Error('Already drafting. Wait for it to finish or stop it.');
  const list = (people || []).slice(0, 15);
  if (!list.length) throw new Error('Pick at least one person.');
  batchCancelled = false;
  await chrome.storage.session.set({
    batch: { running: true, startedAt: Date.now(), updatedAt: Date.now(), items: list.map(p => ({ key: p.key, url: p.url, name: p.name, status: 'queued' })) },
  });
  void runBatch(list, s);
  return { count: list.length };
}

async function runBatch(list, s) {
  trackRunning(1);
  try {
    const engine = makeEngine(s);
    if (engine.needsResumeDigest()) await engine.buildResumeDigest().catch(() => {});
    for (let i = 0; i < list.length; i++) {
      if (batchCancelled) break;
      const person = list[i];
      const mark = async (status, extra = {}) => {
        const { batch } = await chrome.storage.session.get('batch');
        const items = (batch?.items || []).map(it => (it.key === person.key ? { ...it, status, ...extra } : it));
        await setBatch({ items });
      };
      if (isJobActive(await getJob(person.key))) { await mark('skipped'); continue; }
      await mark('writing');
      try {
        const { title, company } = splitHeadline(person.headline);
        const profile = {
          name: person.name, headline: person.headline, currentTitle: title, currentCompany: company,
          profileUrl: person.url || person.key, rawText: (person.lines || []).join('\n'), source: 'list',
        };
        const prefs = {
          ...s.lastPrefs, messageType: person.messageType || 'Networking', format: person.format || 'note',
          goal: '', research: false, address: 'auto',
        };
        const audience = await audienceFor(profile, prefs, s, engine);
        await chrome.storage.session.set({
          [jobStorageKey(person.key)]: {
            key: person.key, mode: 'quick', prefs, stages: ['write'], stage: 'write', status: 'running', engine: engine.kind,
            canRefine: engine.canRefine, startedAt: Date.now(), updatedAt: Date.now(), profile, hooks: [], selectedHooks: [],
            message: '', error: null, source: 'list',
          },
        });
        const result = await engine.quick({ profile, prefs: enginePrefs(prefs, s, audience), previous: null, audience });
        await finishJob(person.key, result, { prefs, s, audience, profile }, 'drafted-from-list');
        await mark('done');
      } catch (err) {
        await patchJob(person.key, { status: 'error', error: err?.message || String(err), stage: null });
        await mark('error', { error: err?.message || String(err) });
      }
      if (i < list.length - 1) await sleep(1200); // gentle on free-tier rate limits
    }
  } finally {
    await setBatch({ running: false });
    trackRunning(-1);
  }
}

// ─── Settings helpers ─────────────────────────────────────────────────────────
async function testApiKey({ provider, apiKey, model, baseUrl }) {
  const impl = { anthropic: claude, openai, gemini, other }[provider] || claude;
  return impl.testKey({ apiKey, model, baseUrl });
}

async function buildDigest() {
  const s = await getSettings();
  if (s.engine !== 'own' || !s.resumeBase64) return { digest: s.resumeDigest || '' };
  const engine = makeEngine({ ...s, resumeDigestFor: '' });
  return { digest: await engine.buildResumeDigest() };
}

async function extractResumeProfile() {
  const s = await getSettings();
  if (s.engine !== 'own' || !isConfigured(s)) throw new Error('Choose and configure your own AI provider in Settings to extract resume details.');
  if (!s.resumeBase64) throw new Error('Upload a PDF resume before extracting profile details.');
  return { profile: await makeEngine(s).extractResumeProfile() };
}
