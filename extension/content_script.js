'use strict';
// content_script.js: runs on linkedin.com. Reads profiles and inserts messages into LinkedIn's own composer.
// Wrapped in a guard so a second injection never registers duplicate listeners. After the extension is reloaded,
// the copy already in an open tab is dead (its chrome.runtime is gone) but its window flag survives in the same
// isolated world, so the guard checks that the existing copy is still alive rather than just present.
(() => {
  if (window.__outreachAi?.alive?.()) return;
  window.__outreachAi = {
    alive: () => {
      try { return Boolean(chrome.runtime?.id); } catch (_) { return false; }
    },
  };

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    const handlers = {
      scrapeProfile: () => scrapeWithScroll().then(data => ({ success: true, data })),
      previewProfile: () => previewProfile().then(data => ({ success: true, data })),
      insertMessage: () => Promise.resolve(insertMessage(msg.text)),
      scanPeople: () => scanWithScroll().then(people => ({ success: true, people, ...listInfo() })),
      loadMore: () => loadMore(msg.maxClicks).then(r => ({ success: true, ...r, people: scanPeople(), ...listInfo() })),
    };
    const fn = handlers[msg?.action];
    if (!fn) return false;
    fn().then(sendResponse).catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  });

  const wait = ms => new Promise(r => setTimeout(r, ms));
  const clean = s => (s || '').replace(/\s+/g, ' ').trim();

  // ─── Text patterns ──────────────────────────────────────────────────────────
  // Match date signals at the start of a line so month-like words inside job titles remain intact.
  const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
  const DATE_RE = new RegExp(`^(?:${MONTH}\\s+)?\\d{4}\\b|\\bpresent\\b|^\\d+\\s+(?:yrs?|years?|mos?|months?)\\b`, 'i');
  const WORK_MODE_RE = /\b(?:remote|on-?site|hybrid)\b/i;
  // Accept international city/region/country lines without mistaking dates or work modes for locations.
  const isLocation = t => {
    const head = t.split('·')[0].trim();
    if (!head || DATE_RE.test(head) || /[|@]/.test(head) || /\d{3,}/.test(head)) return false;
    return WORK_MODE_RE.test(t)
      || /\b(?:area|region|metropolitan)\b/i.test(head)
      || (/^[^,]{2,40}(?:,\s*[^,]{2,40}){1,3}$/.test(head) && head.length <= 80);
  };

  // ─── DOM helpers ────────────────────────────────────────────────────────────
  function getSection(heading) {
    const want = heading.toLowerCase();
    return Array.from(document.querySelectorAll('section')).find(s => {
      const h = s.querySelector('h2');
      return h && clean(h.innerText).toLowerCase().includes(want);
    }) || null;
  }

  // Leaf text nodes in reading order, without LinkedIn's visually-hidden duplicates.
  function leafTexts(root) {
    if (!root) return [];
    const out = [];
    root.querySelectorAll('p, span, a, div, h3, h4').forEach(el => {
      if (el.children.length) return;
      if (el.closest('.visually-hidden')) return;
      const t = clean(el.innerText);
      if (t.length < 2 || /^[·•\s]+$/.test(t)) return;
      if (out[out.length - 1] !== t) out.push(t);
    });
    return out;
  }

  // Tab title is "Priya Raman | LinkedIn", or "(3) Priya Raman | LinkedIn" when there are unread notifications.
  const titleName = () => clean(document.title.split('|')[0].replace(/^\(\d+\+?\)\s*/, ''));

  // The person's name heading. Older LinkedIn used <h1>; the current profile page uses an <h2> inside the top card.
  function nameHeading() {
    const want = titleName().toLowerCase();
    const heads = [...document.querySelectorAll('main h1, main h2, h1')];
    return heads.find(h => want && clean(h.innerText).toLowerCase() === want)
      || document.querySelector('main h1') || document.querySelector('h1')
      || heads.find(h => /contact info/i.test(h.closest('section')?.innerText || ''))
      || null;
  }

  function topCard() {
    const h = nameHeading();
    return h ? (h.closest('section') || h.parentElement?.parentElement?.parentElement || document.body) : null;
  }

  function readTopCard() {
    const heading = nameHeading();
    const name = clean(heading?.innerText) || titleName();
    const card = topCard();
    const all = leafTexts(card);
    // Pronouns are shown next to the name when the person adds them, e.g. "(She/Her)". Used for Sir / Ma'am.
    const pronounText = all.find(t => /^\(?\s*(?:she|he|they)\s*\/\s*(?:her|him|them)/i.test(t)) || '';
    const pronouns = (pronounText.match(/^\(?\s*(she|he|they)/i) || [])[1]?.toLowerCase() || null;
    const texts = all.filter(t => t !== name && !/^\d|^·|connections?|followers?|^contact info$|^message$|^connect$|^follow$|^more$|^verified|^\(?(?:he|she|they)\/|degree connection/i.test(t));
    // LinkedIn's order is name → headline → … → location. A headline can contain a comma, so take it by position.
    const hIdx = texts.findIndex(t => t.length > 5);
    const headline = hIdx >= 0 ? texts[hIdx] : null;
    const loc = texts.slice(hIdx + 1).find(isLocation) || null;
    const first = name.split(' ')[0];
    // Profile photo: the one whose alt names the person, else the largest LinkedIn image in the top card.
    const imgs = card ? Array.from(card.querySelectorAll('img')).filter(i => /licdn\.com/.test(i.src) && i.naturalWidth >= 60) : [];
    const img = imgs.find(i => first && (i.alt || '').includes(first))
      || imgs.filter(i => i.naturalHeight && Math.abs(i.naturalWidth / i.naturalHeight - 1) < 0.2) // square: photo, not banner
        .sort((a, b) => b.naturalWidth - a.naturalWidth)[0];
    return { name, headline, location: loc, photo: img?.src || '', pronouns };
  }

  // Groups a section's entries using LinkedIn's list items; falls back to fixed-size chunks.
  function sectionEntries(section, heading) {
    if (!section) return [];
    const items = Array.from(section.querySelectorAll('li')).filter(li => !li.querySelector('li'));
    const groups = items
      .map(li => ({ li, texts: leafTexts(li).filter(t => t !== heading && !/^show (?:all|more)|^see (?:all|more)|endorse/i.test(t)) }))
      .filter(g => g.texts.length);
    if (groups.length) return groups;
    const texts = leafTexts(section).filter(t => t !== heading);
    const chunks = [];
    for (let i = 0; i < texts.length;) {
      const size = isLocation(texts[i + 3] || '') ? 4 : 3;
      chunks.push({ li: null, texts: texts.slice(i, i + size) });
      i += size;
    }
    return chunks;
  }

  // An entry's date line has a year or "Present" ("Aug 2024 - Aug 2025 · 1 yr 1 mo"); a company group's total
  // ("Full-time · 3 yrs 2 mos") has neither.
  const YEAR_RE = /\b(?:19|20)\d{2}\b|\bpresent\b/i;
  const EMPLOYMENT_RE = /\b(?:full-time|part-time|internship|contract|freelance|self-employed|apprenticeship|seasonal|trainee)\b/i;
  const DURATION_ONLY_RE = /^(?:[^·]*·\s*)?\d+\s+(?:yrs?|years?|mos?|months?)\b/i;

  // Current LinkedIn markup has no list items in Experience, and extra lines (badges like "LinkedIn helped me get
  // this job", descriptions, skills) sit between roles. So anchor on each role's date line: the title and
  // "Company · Full-time" are the lines just above it, whatever else is in between roles.
  function experienceByDates(texts) {
    const out = [];
    let groupCompany = null; // several roles under one company header
    for (let i = 0; i < texts.length; i++) {
      const t = texts[i];
      if (DURATION_ONLY_RE.test(t) && !YEAR_RE.test(t)) {
        groupCompany = texts[i - 1] ? texts[i - 1].split('·')[0].trim() : null;
        continue;
      }
      if (!DATE_RE.test(t) || !YEAR_RE.test(t)) continue;
      const p1 = texts[i - 1] || '';
      const p2 = texts[i - 2] || '';
      let title;
      let company;
      if (p1.includes('·') || EMPLOYMENT_RE.test(p1)) {
        title = p2; company = p1.split('·')[0].trim(); groupCompany = null;
      } else if (groupCompany) {
        title = p1; company = groupCompany;
      } else {
        title = p2 || p1; company = p2 ? p1 : null;
      }
      const next = texts[i + 1] || '';
      if (title && !DATE_RE.test(title)) out.push({ title, company, duration: t, location: isLocation(next) ? next : null });
    }
    return out;
  }

  function parseExperience() {
    const section = getSection('Experience');
    if (!section) return [];
    // Current LinkedIn: no <li> in this section, so use the date anchors.
    if (!section.querySelector('li')) {
      const texts = leafTexts(section).filter(t => !/^experience$|^show (?:all|more)|^see (?:all|more)|endorse/i.test(t));
      return experienceByDates(texts);
    }
    const entries = [];
    for (const { li, texts } of sectionEntries(section, 'Experience')) {
      // LinkedIn's order is: title, company · type, dates · duration, location · work mode, description.
      // Use that order instead of guessing from the text, so "Senior PM, Payments" is never mistaken for a place.
      const dateIdx = texts.findIndex(t => DATE_RE.test(t));
      const head = dateIdx >= 0 ? texts.slice(0, dateIdx) : texts.slice(0, 2);
      const tail = dateIdx >= 0 ? texts.slice(dateIdx + 1, dateIdx + 3) : [];
      const title = head[0] || null;
      let company = head[1] ? head[1].split('·')[0].trim() : null;
      // Several roles at one company: the company name sits on the parent list item.
      const parentLi = li?.parentElement?.closest('li');
      if (parentLi && section.contains(parentLi)) {
        const parentHead = leafTexts(parentLi)[0];
        if (parentHead && parentHead !== title) company = parentHead.split('·')[0].trim();
      }
      if (!title) continue;
      entries.push({ title, company, duration: dateIdx >= 0 ? texts[dateIdx] : null, location: tail.find(isLocation) || null });
    }
    return entries;
  }

  function parseEducation() {
    return sectionEntries(getSection('Education'), 'Education')
      .map(({ texts }) => texts.filter(t => !DATE_RE.test(t)).slice(0, 2).join(' — '))
      .filter(Boolean);
  }

  function parseSkills() {
    return leafTexts(getSection('Skills')).filter(t =>
      t !== 'Skills' && t.length > 2 && t.length < 60 &&
      !/\d{4}|follower|connection|endorsement|endorse|show all|see all|dialog|window|escape/i.test(t));
  }

  function parseAbout() {
    const texts = leafTexts(getSection('About'));
    return texts.find(t => t.length > 80) || null;
  }

  // How others refer to the person in the recommendations they received (and a third-person About), e.g.
  // "She leads hiring…". Only a clear majority counts; otherwise null and the writer decides from the name.
  function genderFromText() {
    const text = [getSection('Recommendations'), getSection('About')].filter(Boolean).map(s => s.innerText).join(' ');
    const count = re => (text.match(re) || []).length;
    const she = count(/\b(?:she|her|hers|herself)\b/gi);
    const he = count(/\b(?:he|him|his|himself)\b/gi);
    if (she >= 2 && she >= 3 * he) return 'she';
    if (he >= 2 && he >= 3 * she) return 'he';
    return null;
  }

  function parsePosts() {
    const out = [];
    leafTexts(getSection('Activity')).forEach(t => {
      if (t.length > 40 && t.length < 500 && !/dialog|window|escape|cancel|close|beginning|notifications|premium|people you may|you might/i.test(t) && !out.includes(t)) out.push(t);
    });
    return out;
  }

  // The whole visible profile as plain text. The AI uses this as ground truth when the field parsing misses.
  function rawProfileText() {
    const main = document.querySelector('main') || document.body;
    const lines = (main.innerText || '').split('\n').map(clean).filter(Boolean);
    const out = [];
    for (const l of lines) if (out[out.length - 1] !== l) out.push(l);
    return out.join('\n').slice(0, 12000);
  }

  function extractFromHeadline(headline, field) {
    if (!headline) return null;
    const at = headline.match(/^(.+?)\s+(?:at|@)\s+(.+?)(?:\s*[|·].*)?$/i);
    if (at) return field === 'title' ? at[1].trim() : at[2].trim();
    const pipe = headline.match(/^(.+?)\s*[|·]\s*(.+)$/);
    if (pipe) return field === 'title' ? pipe[1].trim() : pipe[2].trim();
    return null;
  }

  // ─── Public actions ─────────────────────────────────────────────────────────
  // Light read of the top of the page (no scrolling) so the panel can show who you're looking at.
  async function previewProfile() {
    // LinkedIn swaps profiles without a page load; wait until the heading matches the new URL's profile.
    for (let i = 0; i < 20; i++) {
      const h = nameHeading();
      if (h && clean(h.innerText).toLowerCase() === titleName().toLowerCase()) break;
      await wait(150);
    }
    const top = readTopCard();
    return { ...top, profileUrl: location.href.split('?')[0] };
  }

  // The element that actually scrolls. Current LinkedIn scrolls <main id="workspace">, not the window.
  function scrollContainer() {
    const doc = document.scrollingElement || document.documentElement;
    if (doc.scrollHeight > window.innerHeight + 200) return doc;
    const scrollable = el => el && el.scrollHeight > el.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(el).overflowY);
    const main = document.querySelector('main');
    if (scrollable(main)) return main;
    let best = null;
    for (const el of document.querySelectorAll('body *')) {
      if (scrollable(el) && (!best || el.scrollHeight > best.scrollHeight)) best = el;
    }
    return best || doc;
  }

  // Full read. LinkedIn lazy-loads sections, so scroll through the page, then put it back where the user was.
  async function scrapeWithScroll() {
    const box = scrollContainer();
    const startY = box.scrollTop;
    // scrollHeight is re-read each step because it grows as sections load in.
    for (let y = 700, i = 0; y < Math.min(box.scrollHeight, 12000) && i < 16; y += 800, i++) {
      box.scrollTo({ top: y, behavior: 'instant' });
      await wait(400);
    }
    box.scrollTo({ top: startY, behavior: 'instant' });
    await wait(200);

    const top = readTopCard();
    const experience = parseExperience();
    const current = experience[0] || null;
    return {
      name: top.name,
      headline: top.headline,
      location: top.location,
      photo: top.photo,
      pronouns: top.pronouns,
      genderHint: genderFromText(),
      currentTitle: current?.title || extractFromHeadline(top.headline, 'title'),
      currentCompany: current?.company || extractFromHeadline(top.headline, 'company'),
      about: parseAbout(),
      experienceEntries: experience.slice(0, 6).map((e, i) => ({ ...e, isCurrent: i === 0 })),
      pastCompanies: [...new Set(experience.slice(1).map(e => e.company).filter(Boolean))].slice(0, 4),
      educationEntries: parseEducation().slice(0, 3),
      skills: parseSkills().slice(0, 12),
      recentPosts: parsePosts().slice(0, 3),
      rawText: rawProfileText(),
      profileUrl: location.href.split('?')[0],
      rawTitle: document.title,
    };
  }

  // ─── People on this page (followers, search results, My Network, a company's People tab) ─────────────
  // Read-only: looks at the cards already on screen. Nothing is clicked or opened.
  const CARD_NOISE_RE = /^(?:status is (?:reachable|offline|online)|active now|following|follow|connect|message|pending|view profile|remove|ignore|accept|verified|premium|\+ follow|save|more|send|invite sent)$/i;
  const MUTUAL_RE = /mutual connection|followed by|followers?$|connections?$/i;

  // Your Connections page (checked live, Nov 2026): cards are "Name / headline / Connected on … / Message", with no
  // degree badge, "Message" is a plain link to /messaging/compose/, and 10 more load each time you scroll to the bottom.
  const onConnectionsPage = () => /^\/mynetwork\/invite-connect\/connections/.test(location.pathname);
  const DEGREE_LINE_RE = /^[·•]?\s*(?:1st|2nd|3rd)\+?$/i;
  const DEGREE_SUFFIX_RE = /\s*[·•]\s*(?:1st|2nd|3rd)\+?$/i;
  // Only LinkedIn's badge counts ("• 2nd", "Name · 1st", "2nd degree connection"), never "3rd year student".
  function degreeOf(lines) {
    for (const t of lines) {
      const m = t.match(/^[·•]?\s*(1st|2nd|3rd)\+?$/i) || t.match(/[·•]\s*(1st|2nd|3rd)\+?$/i) || t.match(/\b(1st|2nd|3rd)\+?\s+degree connection/i);
      if (m) return m[1].toLowerCase();
    }
    return null;
  }
  // A link's first meaningful line. On search results the whole card is one link, so its text is
  // "Name\n• 2nd\nHeadline\n…": only the first line is the name.
  const firstLine = a => (a.innerText || '').split('\n').map(clean).find(t => t && !CARD_NOISE_RE.test(t) && !DEGREE_LINE_RE.test(t)) || '';

  function scanPeople() {
    const ownerKey = (location.pathname.match(/^\/in\/([^/]+)/) || [])[1]?.toLowerCase() || null; // on a profile page, skip its owner
    const byUrl = new Map();
    for (const a of document.querySelectorAll('main a[href*="/in/"], aside a[href*="/in/"]')) {
      const m = a.href.match(/linkedin\.com\/in\/([^/?#]+)/i);
      if (!m) continue;
      const slug = decodeURIComponent(m[1]);
      if (ownerKey && slug.toLowerCase() === ownerKey) continue;
      const url = `https://www.linkedin.com/in/${slug}/`;
      if (!byUrl.has(url)) byUrl.set(url, []);
      byUrl.get(url).push(a);
    }
    const people = [];
    for (const [url, anchors] of byUrl) {
      const slug = url.split('/in/')[1].slice(0, -1);
      // The card: the largest ancestor that still only links to this one person.
      let card = anchors[0];
      for (let i = 0; i < 10 && card.parentElement; i++) {
        const parent = card.parentElement;
        if ([...parent.querySelectorAll('a[href*="/in/"]')].some(x => !decodeURIComponent(x.href).includes(slug))) break;
        card = parent;
      }
      const name = clean(anchors.map(firstLine).find(t => t && t.length <= 80) || '').replace(DEGREE_SUFFIX_RE, '');
      if (!name) continue;
      const lines = card.innerText.split('\n').map(clean).filter(Boolean);
      const degree = onConnectionsPage() ? '1st' : degreeOf(lines);
      // "Name • 2nd" on one line counts as the name line.
      const content = lines.map(t => t.replace(DEGREE_SUFFIX_RE, '')).filter(t => t && !CARD_NOISE_RE.test(t) && !DEGREE_LINE_RE.test(t) && t !== '·' && t !== '•');
      // In a real card the name sits on its own line; "People also searched: Name" is a mention, not a result.
      const nameAt = content.indexOf(name);
      if (nameAt === -1) continue;
      const after = content.slice(nameAt + 1).filter(t => t !== name && !MUTUAL_RE.test(t) && !/^connected on\b/i.test(t));
      const headline = after.find(t => t.length > 3 && !/^(?:current|past):/i.test(t)) || '';
      // A name with no headline is a mention (e.g. a mutual connection), not a result: skip it.
      if (!headline) continue;
      const current = after.filter(t => /^(?:current|past):/i.test(t)).join(' ');
      const buttons = [...card.querySelectorAll('button, a[role="button"]')].map(b => clean(b.innerText || b.getAttribute('aria-label')).toLowerCase());
      people.push({
        url, name, headline, current, degree,
        canMessage: degree === '1st' || buttons.some(b => /^message\b/.test(b)) || Boolean(card.querySelector('a[href*="/messaging/compose"]')),
        canConnect: buttons.some(b => /^connect\b|invite .* to connect/.test(b)) || lines.some(t => /^connect$/i.test(t)),
        lines: content.slice(0, 6),
      });
      if (people.length >= 1000) break;
    }
    return people;
  }

  // Lists load more people as you scroll (on current LinkedIn, inside <main>), so scroll a few screens first,
  // read, and put the scroll position back. Reading only: nothing is clicked.
  async function scanWithScroll() {
    const box = scrollContainer();
    const startY = box.scrollTop;
    for (let i = 0; i < 6; i++) {
      const before = box.scrollHeight;
      box.scrollTo({ top: box.scrollTop + box.clientHeight * 0.9, behavior: 'instant' });
      await wait(450);
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 5 && box.scrollHeight === before) break;
    }
    const people = scanPeople();
    box.scrollTo({ top: startY, behavior: 'instant' });
    return people;
  }

  // ─── Loading more of a list (followers, connections, My Network) ────────────
  // LinkedIn shows 20 at a time behind a "Show more results" button. This clicks it a few times, at a person's pace,
  // and stops as soon as nothing new loads. The caller caps how many clicks happen per run and per day.
  const MORE_BTN_RE = /^(?:show more results|show more|load more|see more results)$/i;
  const findMoreButton = () => [...document.querySelectorAll('main button, main a[role="button"]')]
    .find(b => MORE_BTN_RE.test(clean(b.innerText)) && b.getBoundingClientRect().height > 0) || null;
  const loadedPeople = () => new Set([...document.querySelectorAll('main a[href*="/in/"]')].map(a => a.href.split('?')[0])).size;

  // "2,589 people are following you", "1,234 connections", "About 5,000 results".
  function listInfo() {
    const text = document.querySelector('main')?.innerText || '';
    const m = text.match(/([\d,]+)\s+people are following you|([\d,]+)\s+(?:followers|connections)\b|about\s+([\d,]+)\s+results/i);
    const total = m ? Number((m[1] || m[2] || m[3]).replace(/,/g, '')) : null;
    const scrollMore = onConnectionsPage() && (!total || loadedPeople() < total);
    return { more: Boolean(findMoreButton()) || scrollMore, total };
  }

  async function loadMore(maxClicks = 5) {
    const start = loadedPeople();
    const box = scrollContainer();
    const startY = box.scrollTop;
    let clicks = 0;
    for (let attempt = 0; attempt < Math.min(maxClicks, 10); attempt++) {
      const btn = findMoreButton();
      const before = loadedPeople();
      // Lists with a "Show more results" button get one click; your Connections page loads more as you scroll.
      if (btn) btn.click();
      else if (onConnectionsPage()) box.scrollTo({ top: box.scrollHeight, behavior: 'instant' });
      else break;
      clicks++;
      let grew = false;
      for (let i = 0; i < 25 && !grew; i++) {
        await wait(300);
        grew = loadedPeople() > before;
      }
      if (!grew) break;
      await wait(1500 + Math.random() * 1500); // a person's pace, not a bot's
    }
    if (onConnectionsPage()) box.scrollTo({ top: startY, behavior: 'instant' });
    return { clicks, added: loadedPeople() - start };
  }

  // ─── Insert into LinkedIn ───────────────────────────────────────────────────
  // LinkedIn renders the messaging composer inside a shadow root (host: #interop-outlet) and some modals in
  // same-origin iframes, so plain document.querySelector can't see them. Search every open root instead.
  function collectRoots() {
    const roots = [];
    const frames = { same: 0, cross: 0 };
    const visit = root => {
      roots.push(root);
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) visit(el.shadowRoot);
        if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
          let doc = null;
          try { doc = el.contentDocument; } catch (_) { /* cross-origin frame: not ours to read */ }
          if (doc?.documentElement) { frames.same++; visit(doc); } else frames.cross++;
        }
      }
    };
    visit(document);
    return { roots, frames };
  }

  // The element that really has focus, through shadow roots and same-origin iframes.
  function deepActiveElement() {
    let a = document.activeElement;
    for (let i = 0; i < 12 && a; i++) {
      if (a.shadowRoot?.activeElement) { a = a.shadowRoot.activeElement; continue; }
      if (a.tagName === 'IFRAME') {
        let d = null;
        try { d = a.contentDocument; } catch (_) { /* cross-origin */ }
        if (d?.activeElement && d.activeElement !== d.body) { a = d.activeElement; continue; }
      }
      break;
    }
    return a;
  }

  const isEditable = el => el && (el.tagName === 'TEXTAREA' || el.isContentEditable);
  function visible(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 20 || r.height < 12) return false;
    const st = el.ownerDocument.defaultView.getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none';
  }
  // Only boxes that belong to a note or a message, never the feed/comment composers.
  // LinkedIn's current Connect → "Add a note" box (checked live, Nov 2026) is a TipTap/ProseMirror
  // <div contenteditable role="textbox"> inside a native <dialog> with no role attribute; the older one is
  // textarea#custom-message in an .artdeco-modal. Both show a "0/200" counter instead of a maxlength.
  const DIALOG_SEL = '[role="dialog"], dialog[open], [aria-modal="true"], .artdeco-modal';
  const MESSAGE_LABEL_RE = /message|note|invitation|invite|write|know each other/i;
  function isMessageBox(el) {
    if (el.closest(`${DIALOG_SEL}, .msg-form, .msg-overlay-conversation-bubble`)) return true;
    if (el.matches('.msg-form__contenteditable, #custom-message, textarea[name="message"]')) return true;
    return MESSAGE_LABEL_RE.test(['aria-label', 'placeholder', 'aria-placeholder', 'name'].map(a => el.getAttribute(a) || '').join(' '));
  }

  // The note limit for this account: the textarea's maxlength, else the "0/200" counter next to the box.
  function noteDetails(el) {
    const box = el.closest(DIALOG_SEL);
    let limit = el.tagName === 'TEXTAREA' && el.maxLength > 0 ? el.maxLength : null;
    let notesLeft = null;
    if (box) {
      for (const n of box.querySelectorAll('span, div, p, small')) {
        if (n.children.length) continue;
        const t = n.textContent.trim();
        const c = !limit && t.match(/^\d+\s*\/\s*(\d{3,4})$/);
        if (c) limit = Number(c[1]);
        const left = t.match(/(\d+)\s+personali[sz]ed invitations? remaining/i);
        if (left) notesLeft = Number(left[1]);
      }
      if (notesLeft == null) notesLeft = Number((box.textContent.match(/(\d+)\s+personali[sz]ed invitations? remaining/i) || [])[1]) || null;
    }
    return { inDialog: Boolean(box), limit, notesLeft };
  }

  function findComposer() {
    const active = deepActiveElement();
    if (isEditable(active) && visible(active) && isMessageBox(active)) return { el: active };
    const { roots, frames } = collectRoots();
    const candidates = [];
    let editables = 0;
    for (const root of roots) {
      for (const el of root.querySelectorAll('textarea, [contenteditable="true"], [contenteditable=""]')) {
        editables++;
        if (!isEditable(el) || !visible(el) || !isMessageBox(el)) continue;
        const r = el.getBoundingClientRect();
        // Prefer the note box, then the messaging composer, then the biggest box on screen.
        const rank = (el.closest(DIALOG_SEL) ? 3 : 0) + (el.tagName === 'TEXTAREA' ? 1 : 0)
          + (el.matches('.msg-form__contenteditable') ? 2 : 0);
        candidates.push({ el, rank, area: r.width * r.height });
      }
    }
    candidates.sort((a, b) => b.rank - a.rank || b.area - a.area);
    return { el: candidates[0]?.el || null, diag: `areas ${roots.length}, frames ${frames.same}/${frames.cross}, boxes ${editables}` };
  }

  const norm = t => String(t || '').replace(/\s+/g, ' ').trim();
  const landed = (el, text) => {
    const got = norm(el.tagName === 'TEXTAREA' ? el.value : el.innerText);
    return got.length > 0 && got.startsWith(norm(text).slice(0, 40));
  };

  // A real-looking click so editors like Lexical register focus.
  function pressInto(el) {
    const r = el.getBoundingClientRect();
    const opts = { bubbles: true, composed: true, cancelable: true, clientX: r.left + 10, clientY: r.top + 10 };
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      const Ev = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      el.dispatchEvent(new Ev(type, opts));
    }
    el.focus();
  }

  function selectAll(el) {
    const doc = el.ownerDocument;
    const root = el.getRootNode();
    const sel = (root.getSelection && root !== doc ? root.getSelection() : null) || doc.getSelection();
    const range = doc.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function insertIntoTextarea(el, text) {
    el.focus();
    el.select();
    if (el.ownerDocument.execCommand('insertText', false, text) && el.value === text) return 'typed';
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, text);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    return el.value === text ? 'set' : null;
  }

  function insertIntoEditor(el, text) {
    const doc = el.ownerDocument;
    pressInto(el);
    // 1) Native typing: fires the same beforeinput/input events as a keyboard, which rich editors listen to.
    selectAll(el);
    if (doc.execCommand('insertText', false, text) && landed(el, text)) return 'typed';
    // 2) Paste: rich editors (Lexical, Draft, ProseMirror) all handle a paste event with text/plain.
    selectAll(el);
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true, composed: true }));
    if (landed(el, text)) return 'pasted';
    // 3) Last resort: write the text as paragraphs (no innerHTML: LinkedIn enforces Trusted Types) and announce it.
    el.replaceChildren(...text.split('\n').map(line => {
      const p = doc.createElement('p');
      if (line) p.textContent = line; else p.appendChild(doc.createElement('br'));
      return p;
    }));
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
    return landed(el, text) ? 'written' : null;
  }

  function insertMessage(text) {
    const { el, diag } = findComposer();
    if (!el) {
      return {
        success: false,
        error: `No open LinkedIn message box found. Click Connect → "Add a note" (or open a chat with them), then press Insert again. If LinkedIn shows a Premium upsell instead of a note box, your free notes for this month are used up; send it as a Message. [${diag}]`,
      };
    }
    // Over this account's note limit, LinkedIn's editor cuts the text off or refuses it, so say so before inserting.
    const details = noteDetails(el);
    const length = [...text].length;
    if (details.limit && length > details.limit) {
      return { success: false, overLimit: true, kind: 'note', maxLength: details.limit, notesLeft: details.notesLeft, length,
        error: `LinkedIn allows ${details.limit} characters in a note on your account; this one is ${length}.` };
    }
    let method = null;
    try {
      method = el.tagName === 'TEXTAREA' ? insertIntoTextarea(el, text) : insertIntoEditor(el, text);
    } catch (err) {
      return { success: false, error: `LinkedIn blocked the insert (${err.message}). The message is copied: click into the box and paste.` };
    }
    if (!method) {
      const where = el.getRootNode() instanceof ShadowRoot ? 'shadow root' : el.ownerDocument !== document ? 'iframe' : 'page';
      const what = `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/)[0]}` : ''}`;
      return { success: false, error: `Found LinkedIn's message box but it didn't accept the text. The message is copied: click into the box and paste. [${what} in ${where}]` };
    }
    const { inDialog, limit, notesLeft } = details;
    const isNote = Boolean(limit) || (el.tagName === 'TEXTAREA' && inDialog);
    return { success: true, kind: isNote ? 'note' : 'message', maxLength: limit, notesLeft, method };
  }
})();
