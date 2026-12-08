// End-to-end test: loads the real extension in Chromium, serves LinkedIn-shaped fixture pages,
// and mocks Anthropic, OpenAI, and Gemini so every flow runs without real keys or network.
//   cd dev && npm install && npx playwright install chromium && npm test
// Screenshots land in dev/test/screenshots/.
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '../..');
const EXT = path.join(ROOT, 'extension');
const FIX = path.join(here, 'fixtures');
const SHOTS = path.join(here, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: Boolean(cond) });
  console.log(`${cond ? '  ✓' : '  ✗'} ${name}${!cond && detail ? `\n      ${detail}` : ''}`);
}
const section = t => console.log(`\n${t}`);

// ─── Mock servers ─────────────────────────────────────────────────────────────
const calls = { anthropic: [], openai: [], gemini: [], other: [] };
const mock = { anthropicDelay: 0 };

const HOOKS_TOM = [
  { text: 'Wise opened a new engineering hub in Berlin in September 2026', source: 'https://wise.com/gb/blog/berlin-engineering-hub' },
  { text: 'Tom moved from senior engineer at N26 to engineering manager at Wise in 2022', source: 'profile' },
  { text: 'Wise is hiring backend engineers for its Berlin payments platform team', source: 'https://wise.jobs/berlin' },
];
const NOTE_LONG = "Hi Priya, I saw you're leading Monzo's US launch, and that you mentor international students breaking into UK tech. I'm finishing an MSc at Manchester, where you studied, and I'm aiming for the Associate PM role (JR-2291). Would you consider referring me? Aarav";
const NOTE_SHORT = "Hi Priya, fellow Manchester MSc here. I'm applying for Monzo's Associate PM role (JR-2291); your path from analytics to payments PM is the one I'm aiming for. Would you refer me? Aarav";
// Priya is senior and lists (She/Her), so the extension turns "Hi Priya," into "Hello Ma'am,".
const asMaam = t => t.replace(/^Hi Priya,/, "Hello Ma'am,");
// Tom is senior with no pronouns listed; a quick name check says "Sir", so "Hi Tom," becomes "Hello Sir,".
const asFormal = t => t.replace(/^Hi Tom,/, 'Hello Sir,');
const FEMALE = /\b(?:Priya|Neha|Shivani|Riya|Ananya|Kanchan|Meera|Divya|Ritu|Sneha)\b/;
const isGenderQ = c => /answer one question about a name/i.test(c.body?.system || c.body?.instructions || JSON.stringify(c.body?.system_instruction || ''));

const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const claudeMsg = (text, extra = {}) => ({
  id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5',
  content: text ? [{ type: 'text', text }] : [], stop_reason: 'end_turn', stop_sequence: null,
  usage: { input_tokens: 120, output_tokens: 60 }, ...extra,
});

async function anthropicHandler(route) {
  const req = route.request();
  const url = new URL(req.url());
  if (req.method() === 'GET' && url.pathname.startsWith('/v1/models/')) {
    return json(route, { type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-10-01T00:00:00Z' });
  }
  const body = req.postDataJSON();
  calls.anthropic.push({ url: req.url(), headers: req.headers(), body });
  if (mock.anthropicDelay) await sleep(mock.anthropicDelay);
  const content = body.messages[0].content;
  const text = content.filter(b => b.type === 'text').map(b => b.text).join('\n');
  if (content.some(b => b.type === 'document')) {
    if (text.includes('resume owner\'s details for a form profile')) {
      return json(route, claudeMsg(JSON.stringify({
        name: 'Aarav Shah', email: 'aarav@example.test', phone: '+91 98765 43210',
        location: 'Bengaluru, India', employer: 'Swiggy', title: 'Data Analyst',
        school: 'The University of Manchester', degree: 'MSc Business Analytics',
        skills: 'SQL, Python, Tableau', experience: 'Data analyst at Swiggy; reduced refunds 12%.',
        bio: 'MSc graduate and data analyst focused on product analytics.',
        links: { github: 'https://github.com/aarav-shah-test', portfolio: 'https://aaravshah.dev/', linkedin: 'https://www.linkedin.com/in/aarav-shah-test', other: '' },
      })));
    }
    return json(route, claudeMsg('- MSc Business Analytics, The University of Manchester (2026)\n- Data analyst at Swiggy: churn model that cut refunds 12%\n- Skills: SQL, Python, Tableau, experimentation\n- Targeting product roles in London'));
  }
  if (body.tools?.some(t => t.name === 'web_search')) {
    if (body.messages.length === 1) {
      // First turn pauses mid-search; the extension must send it back so the server resumes.
      return json(route, claudeMsg('', { content: [{ type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: 'Wise Berlin engineering 2026' } }], stop_reason: 'pause_turn' }));
    }
    const research = { profile: { name: 'Tom Becker', headline: 'Engineering Manager at Wise', currentTitle: 'Engineering Manager', currentCompany: 'Wise', location: 'Berlin, Germany', summary: 'Engineering manager at Wise in Berlin, previously senior engineer at N26.' }, hooks: HOOKS_TOM };
    return json(route, claudeMsg(`Here is what I found.\n${JSON.stringify(research)}`));
  }
  if (/answer one question about a name/i.test(body.system || '')) {
    // Pooja is deliberately answered wrong, to test that the profile's "(She/Her)" corrects it.
    return json(route, claudeMsg(/Pooja/.test(text) ? 'Sir' : FEMALE.test(text) ? 'Maam' : 'Sir'));
  }
  if (text.includes('<draft>') && text.includes('Manage AI at BrowserStack')) {
    return json(route, claudeMsg("Hello Sir,\nI saw that you lead AI at BrowserStack. I'm a final-year CS student building RAG systems. Could you point me to the right person for AI internships?\nAarav"));
  }
  if (text.includes('<draft>')) return json(route, claudeMsg(NOTE_SHORT));
  if (text.includes('"headline": "Manage AI at BrowserStack"')) {
    return json(route, claudeMsg('Hello Sir,\nManage AI at BrowserStack. I build RAG systems and LLM agents. Wondering if your team has any AI intern openings right now?\nAarav'));
  }
  if (text.includes('Format: cold email')) {
    return json(route, claudeMsg("Subject: Backend internship on Wise's Berlin team\n\nHi Tom,\n\nI read that your team at Wise opened a new Berlin hub. I'm finishing my MSc and have built payment data pipelines; I'd love to intern on your team. I've attached my resume.\n\nBest regards,\nAarav Shah"));
  }
  if (text.includes('"source": "list"')) {
    const nm = (text.match(/"name": "([^"]+)"/) || [])[1] || 'there';
    return json(route, claudeMsg(`Hi ${nm.split(' ')[0]},\nI saw your work on hiring at your company. I'm looking for an AI/ML engineering internship. Would you be open to pointing me to the right team?\nAarav`));
  }
  if (text.includes('Riya Sharma')) return json(route, claudeMsg("Hi Riya, I saw your ML internship at Fractal and I'm a fellow student. Would love to swap notes on applying. Aarav"));
  if (text.includes('Tom Becker')) {
    const lead = HOOKS_TOM.find(hk => text.includes(hk.text));
    return json(route, claudeMsg(`Hi Tom,\n\n${lead ? `I read that ${lead.text.charAt(0).toLowerCase()}${lead.text.slice(1)}, and I'd love to hear how your team is growing.` : 'Your move from N26 to Wise caught my eye.'} I'm a backend engineer finishing my MSc and keen on payments infrastructure.\n\nWould you be open to a 15-minute chat about how your team works?\n\nAarav`));
  }
  return json(route, claudeMsg(NOTE_LONG));
}

async function openaiHandler(route) {
  const req = route.request();
  if (req.method() === 'GET') return json(route, { id: 'gpt-5-mini', object: 'model' });
  const body = req.postDataJSON();
  calls.openai.push({ url: req.url(), headers: req.headers(), body });
  return json(route, { id: 'resp_1', status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Hi Priya, (written by the OpenAI mock) would you be open to a quick chat? Aarav' }] }] });
}

const GEMINI_LONG = "Hi Tom, I read that Wise opened a new engineering hub in Berlin this September and that your team is growing. I'm a backend engineer finishing my MSc, keen on payments infrastructure, and I'd love to hear how your team hires new grads. Would you be open to a 15-minute chat? Thanks, Aarav";
const GEMINI_SHORT = "Hi Tom, congrats on Wise's Berlin hub. I'm a backend engineer finishing my MSc, keen on payments infrastructure. Could I ask 15 minutes about how your team hires new grads? Aarav";

async function geminiHandler(route) {
  const req = route.request();
  const url = new URL(req.url());
  const model = decodeURIComponent(url.pathname.split('/models/')[1] || '').split(':')[0];
  if (req.method() === 'GET') return json(route, { name: `models/${model}`, displayName: 'Gemini Flash Latest' });
  const body = req.postDataJSON();
  calls.gemini.push({ model, headers: req.headers(), body });
  // Simulate the free tier's "high demand" on the main Flash model so the fallback runs.
  if (model === 'gemini-flash-latest') return json(route, { error: { code: 503, message: 'This model is currently experiencing high demand.', status: 'UNAVAILABLE' } }, 503);
  const text = body.contents[0].parts.map(p => p.text || '').join('');
  const genderQ = /answer one question about a name/i.test(JSON.stringify(body.system_instruction || ''));
  const reply = genderQ ? (FEMALE.test(text) ? 'Maam' : 'Sir') : text.includes('<draft>') ? GEMINI_SHORT : GEMINI_LONG;
  return json(route, { candidates: [{ content: { role: 'model', parts: [{ text: reply }] }, finishReason: 'STOP' }], modelVersion: 'gemini-3.5-flash-lite' });
}

async function otherHandler(route) {
  const req = route.request();
  const body = req.postDataJSON();
  calls.other.push({ url: req.url(), headers: req.headers(), body });
  if (body.model === 'malformed-response') {
    return route.fulfill({ status: 200, contentType: 'application/json', body: 'not json' });
  }
  const text = "Hi Tom,\nI saw your work at Wise and am finishing my MSc in analytics. Would you be open to a short chat about your team's work?\nAarav";
  return json(route, {
    model: body.model,
    choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
  });
}

async function setupRoutes(ctx) {
  // Followers opened from the review queue get a simple profile page of their own.
  const FOLLOWER_PAGES = {
    ACoAAShivani01: ['Shivani Bilgaiyan', 'Tech Recruiter at thrifty.ai | Hiring AI engineers'],
    ACoAAFounder01: ['Imran Qureshi', 'Founder & CEO @ Unilyx | Building SaaS Products, AI Automation Systems'],
    ACoAATravelHR1: ['Pooja Sen', 'Human Resources || HR Operations || MBA || Finance & HR', '(She/Her)'],
  };
  await ctx.route('https://www.linkedin.com/**', route => {
    const p = new URL(route.request().url()).pathname;
    if (p.startsWith('/jobs/view/')) {
      return route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: fs.readFileSync(path.join(FIX, 'job-posting.html')),
      });
    }
    const member = Object.keys(FOLLOWER_PAGES).find(id => p.startsWith(`/in/${id}`));
    if (member) {
      const [name, headline, pronouns] = FOLLOWER_PAGES[member];
      return route.fulfill({ status: 200, contentType: 'text/html', body: `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${name} | LinkedIn</title></head><body><main><section><h1>${name}</h1>${pronouns ? `<span>${pronouns}</span>` : ''}<div class="text-body-medium">${headline}</div><span class="text-body-small">Bengaluru, Karnataka, India</span></section></main></body></html>` });
    }
    if (p.startsWith('/in/vikram-desai')) {
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Vikram Desai | LinkedIn</title></head><body><main><section><h1>Vikram Desai</h1><div class="text-body-medium">Manage AI at BrowserStack</div><span class="text-body-small">Mumbai, Maharashtra, India</span></section><section><h2><span aria-hidden="true">Experience</span></h2><ul><li><div><span aria-hidden="true">Director of AI</span></div><div><span aria-hidden="true">BrowserStack · Full-time</span></div><div><span aria-hidden="true">Jan 2021 - Present · 5 yrs</span></div></li></ul></section></main></body></html>' });
    }
    if (p.startsWith('/in/alex-kim-beta')) {
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Alex Kim | LinkedIn</title></head><body><main><section><h1>Alex Kim</h1><div class="text-body-medium">Recruiting Lead at Beta</div><span class="text-body-small">Bengaluru, India</span></section></main></body></html>' });
    }
    const files = { '/in/priya-raman': 'profile-priya.html', '/in/tom-becker': 'profile-tom.html', '/in/riya-sharma': 'profile-riya.html', '/in/neha-kapoor': 'profile-current-layout.html', '/in/ACoAA': 'profile-current-layout.html', '/mynetwork/network-manager/people-follow/followers': 'followers.html', '/mynetwork/invite-connect/connections': 'connections.html', '/search/results/people': 'search.html' };
    const file = Object.entries(files).find(([prefix]) => p.startsWith(prefix))?.[1];
    if (!file) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, contentType: 'text/html', body: fs.readFileSync(path.join(FIX, file)) });
  });
  await ctx.route('https://www.linkedin.com/v1/chat/completions', otherHandler);
  await ctx.route('https://mail.google.com/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Gmail (test)</title>' }));
  await ctx.route('https://community.example.test/**', route => route.fulfill({
    status: 200, contentType: 'text/html', body: fs.readFileSync(path.join(FIX, 'general-form.html')),
  }));
  await ctx.route('https://media.licdn.com/**', route => route.fulfill({ contentType: 'image/png', body: fs.readFileSync(path.join(FIX, 'avatar.png')) }));
  await ctx.route('https://api.anthropic.com/**', anthropicHandler);
  await ctx.route('https://api.openai.com/**', openaiHandler);
  await ctx.route('https://generativelanguage.googleapis.com/**', geminiHandler);
  await ctx.route('https://llm.example.test/**', otherHandler);
}

// ─── Harness ──────────────────────────────────────────────────────────────────
async function launch(ext = EXT) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'outreach-e2e-'));
  return chromium.launchPersistentContext(userDataDir, {
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chromium' }),
    headless: true,
    ignoreDefaultArgs: ['--headless'],
    args: ['--headless=new', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
    viewport: { width: 1100, height: 820 },
  });
}

// The real side panel can't be driven by Playwright, so open sidepanel.html in a tab and point its
// "active tab" at the LinkedIn tab. Nothing in the extension is changed for testing.
async function openPanel(ctx, extId, tabId) {
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    const m = location.hash.match(/tab=(\d+)/);
    if (!m || !globalThis.chrome?.tabs) return;
    const pinned = Number(m[1]);
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async q => (q?.active && q?.currentWindow ? [await chrome.tabs.get(pinned)] : query(q));
  });
  page.on('pageerror', e => console.log('    [panel error]', e.message));
  await page.setViewportSize({ width: 400, height: 900 });
  await page.goto(`chrome-extension://${extId}/sidepanel.html#tab=${tabId}`);
  await page.waitForTimeout(400);
  return page;
}

// Click the visible toggle (like a user) until the hidden checkbox has the wanted state.
async function setResearch(page, on) {
  if ((await page.isChecked('#research')) !== on) await page.click('label.toggle');
  if ((await page.isChecked('#research')) !== on) throw new Error('research toggle did not change');
}
const shot = async (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
const panelJob = (panel, key) => panel.evaluate(async k => (await chrome.storage.session.get(`job:${k}`))[`job:${k}`], key);
const isRewrite = c => (c.body.messages?.[0]?.content?.[0]?.text || '').includes('<draft>');
const lastWriterCall = () => [...calls.anthropic].reverse().find(c => !c.body.tools && !isGenderQ(c) && !isRewrite(c) && !c.body.messages[0].content.some(b => b.type === 'document'));

// ─── Run ──────────────────────────────────────────────────────────────────────
const PRIYA = 'https://www.linkedin.com/in/priya-raman-a1b2c3/';
const TOM = 'https://www.linkedin.com/in/tom-becker-9f8e7d/';
const PRIYA_KEY = PRIYA;
const TOM_KEY = TOM;

fs.writeFileSync(path.join(FIX, 'avatar.png'), fs.readFileSync(path.join(EXT, 'icons/icon128.png')));
const pdfPath = path.join(FIX, 'resume-with-links.pdf'); // made with Chromium; contains GitHub, portfolio and LinkedIn links

const ctx = await launch();
try {
  await setupRoutes(ctx);
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 10_000 });
  const extId = sw.url().split('/')[2];

  section('Load');
  check('extension loads (service worker registered)', Boolean(sw));
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  check('manifest uses the Conectere brand', manifest.name === 'Conectere' && manifest.action.default_title === 'Open Conectere');
  check('every icon in the manifest exists', Object.values(manifest.icons).every(f => fs.existsSync(path.join(EXT, f))));
  check('active tab access is limited to user-invoked reads, with no "tabs" permission',
    manifest.permissions.includes('activeTab') && !manifest.permissions.includes('tabs'));

  const li = await ctx.newPage();
  await li.goto(PRIYA);
  const liTabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://www.linkedin.com/*' }))[0].id);

  const panel = await openPanel(ctx, extId, liTabId);

  section('First run + own API key setup');
  check('works out of the box: Free mode, no key needed', (await panel.textContent('#engine-chip')).includes('Free mode') && (await panel.isVisible('#tab-compose')));
  await panel.waitForFunction(() => document.getElementById('person-name').textContent === 'Priya Raman', null, { timeout: 8000 });
  check('side panel displays the Conectere wordmark', (await panel.textContent('.brand')) === 'Conectere');
  const journeyStart = await panel.$$eval('#journey-rail li', els => els.map(el => ({ label: el.textContent, current: el.getAttribute('aria-current') })));
  check('outreach rail starts at Profile and exposes each stage', journeyStart.length === 4 && journeyStart[0].label === 'Profile' && journeyStart[0].current === 'step' && journeyStart[3].label === 'Replied');
  await panel.click('#format button[data-value="note"]');
  await panel.click('#write-btn');
  await panel.waitForSelector('#result:not([hidden])', { timeout: 10_000 });
  check('outreach rail advances to Draft when a message is ready', await panel.getAttribute('#journey-rail li:nth-child(2)', 'aria-current') === 'step');
  const freeMsg = await panel.inputValue('#message');
  check('Free mode writes a note with no AI call', calls.anthropic.length === 0 && calls.gemini.length === 0 && calls.openai.length === 0 && freeMsg.length > 40);
  check('Free note is specific, polite and within the limit', freeMsg.startsWith("Hello Ma'am,") && freeMsg.includes('Monzo') && !/came across your profile|impressed/i.test(freeMsg) && [...freeMsg].length <= 300, freeMsg);
  check('Free mode says how to get AI-written messages', (await panel.textContent('#quota')).includes('Free mode'));
  await shot(panel, '01-free-mode');
  await panel.click('#tabbtn-settings');
  await shot(panel, '01-first-run-settings');
  await panel.click('#tabbtn-compose');
  check('first run offers resume import before any profile fields are entered', await panel.isVisible('#profile-onboarding'));
  await panel.click('#profile-import-btn');
  await panel.setInputFiles('#resume-input', pdfPath);
  await panel.waitForFunction(() => /details found locally/.test(document.getElementById('resume-extract-status').textContent), null, { timeout: 8000 });
  check('upload extracts resume details locally in Free mode',
    (await panel.textContent('#resume-extract-fields')).includes('Aarav Shah')
      && (await panel.textContent('#resume-extract-fields')).includes('aarav@example.com')
      && (await panel.textContent('#resume-extract-fields')).includes('MSc Business Analytics'));
  check('locally extracted resume links appear in the review list',
    (await panel.textContent('#resume-extract-fields')).includes('GitHub')
      && (await panel.textContent('#resume-extract-fields')).includes('https://github.com/aarav-shah-test')
      && (await panel.textContent('#resume-extract-fields')).includes('https://www.linkedin.com/in/aarav-shah-test'));
  check('first-run resume import makes no provider request', calls.anthropic.length === 0
    && calls.gemini.length === 0 && calls.openai.length === 0 && calls.other.length === 0);
  await panel.waitForFunction(() => document.getElementById('link-github').value === 'https://github.com/aarav-shah-test'
    && document.getElementById('toast').textContent.includes('Found GitHub'), null, { timeout: 8000 });
  // Keep the published screenshot focused on the review controls, not a transient success toast.
  await panel.evaluate(() => document.getElementById('toast').classList.remove('show'));
  await shot(panel, '02-resume-review');
  await panel.click('#apply-resume-extract-btn');
  check('one review action saves the extracted name, email, degree, school, and links',
    (await panel.inputValue('#user-name')) === 'Aarav Shah'
      && (await panel.inputValue('#application-email')) === 'aarav@example.com'
      && (await panel.inputValue('#application-degree')) === 'MSc Business Analytics'
      && (await panel.inputValue('#application-school')) === 'The University of Manchester'
      && (await panel.inputValue('#link-github')) === 'https://github.com/aarav-shah-test');
  check('profile onboarding is dismissed after importing resume details', !(await panel.isVisible('#profile-onboarding')));
  await panel.click('#tabbtn-settings');
  await panel.click('#engine-seg button[data-value="own"]');
  await panel.fill('#api-key', 'sk-ant-test-key');
  await panel.click('#test-key-btn');
  await panel.waitForFunction(() => document.getElementById('key-status').textContent.includes('Working'), null, { timeout: 8000 });
  check('API key test shows "Working · Claude Opus 5.5"', (await panel.textContent('#key-status')).includes('Claude Opus 5.5'));
  await panel.fill('#user-name', 'Aarav Shah');
  await panel.fill('#user-bio', 'MSc Business Analytics at Manchester (2026). Ex-data analyst at Swiggy. Looking for product roles in London.');
  check('uploaded resume remains available for optional AI actions', await panel.locator('#resume-name').textContent().then(text => text.includes('resume-with-links.pdf')));
  check('a saved API key does not send the resume until an AI action is clicked',
    !calls.anthropic.some(c => c.body.messages[0].content.some(b => b.type === 'document')));
  await panel.click('#summarize-resume-btn');
  await panel.waitForFunction(() => document.getElementById('digest').value.length > 20, null, { timeout: 8000 });
  const digestCall = calls.anthropic.find(c => c.body.messages[0].content.some(b => b.type === 'document'));
  check('explicit AI summary sends PDF as a document block', Boolean(digestCall));
  check('summary is shown and editable', (await panel.inputValue('#digest')).includes('Swiggy'));
  await panel.click('#extract-resume-btn');
  await panel.waitForFunction(() => {
    const status = document.getElementById('resume-extract-status');
    return status.classList.contains('bad') || /details found|No profile details/.test(status.textContent);
  }, null, { timeout: 8000 });
  const extractionStatus = await panel.textContent('#resume-extract-status');
  check('resume profile extraction completes with reviewed details',
    /\d+ details found/.test(extractionStatus), extractionStatus);
  check('resume profile extraction previews mapped facts before saving',
    (await panel.textContent('#resume-extract-fields')).includes('MSc Business Analytics')
      && (await panel.textContent('#resume-extract-fields')).includes('SQL, Python, Tableau'));
  check('pre-existing pitch is protected from overwrite until selected',
    !(await panel.locator('#resume-extract-fields label', { hasText: 'One-line pitch' }).locator('input').isChecked()));
  await panel.locator('#resume-extract-fields label', { hasText: 'One-line pitch' }).locator('input').check();
  await panel.locator('#resume-extract-fields label', { hasText: 'Email' }).locator('input').check();
  await panel.locator('#resume-extract-fields label', { hasText: 'Experience summary' }).locator('input').uncheck();
  await panel.click('#apply-resume-extract-btn');
  check('selected resume details are saved while unchecked values remain unchanged',
    (await panel.inputValue('#application-email')) === 'aarav@example.test'
      && (await panel.inputValue('#application-skills')) === 'SQL, Python, Tableau'
      && (await panel.inputValue('#application-experience')).includes('Churn model')
      && (await panel.inputValue('#user-bio')).includes('MSc graduate'),
    'the unchecked AI suggestion should keep the locally imported project summary');
  await panel.waitForFunction(() => document.getElementById('link-github').value.includes('github.com'), null, { timeout: 5000 }).catch(() => {});
  check('GitHub, portfolio and LinkedIn read from the resume PDF (locally)', (await panel.inputValue('#link-github')) === 'https://github.com/aarav-shah-test'
    && (await panel.inputValue('#link-portfolio')) === 'https://aaravshah.dev/' && (await panel.inputValue('#link-linkedin')) === 'https://www.linkedin.com/in/aarav-shah-test');
  // Notes are short, so these first tests keep links off; links get their own checks further down.
  await panel.evaluate(async () => {
    const { lastPrefs } = await chrome.storage.local.get('lastPrefs');
    await chrome.storage.local.set({ lastPrefs: { ...(lastPrefs || {}), includeLinks: false } });
  });
  await panel.reload();
  await panel.waitForTimeout(400);
  await panel.evaluate(() => window.scrollTo(0, 0));
  await shot(panel, '02-settings-own-key');

  section('Compose: quick message');
  await panel.click('#tabbtn-compose');
  await panel.waitForFunction(() => document.getElementById('person-name').textContent === 'Priya Raman', null, { timeout: 8000 });
  check('person card follows the LinkedIn tab', (await panel.textContent('#person-headline')).includes('Monzo'));
  check('Compose asks what you are looking for (first time)', await panel.isVisible('#target-card'));
  await panel.fill('#quick-roles', 'AI/ML engineering internship');
  await panel.fill('#quick-industries', 'AI startups, fintech');
  await panel.click('#quick-target-save');
  check('the question goes away once answered', !(await panel.isVisible('#target-card')));
  check('no seniority shown anywhere in the panel', !(await panel.textContent('body')).includes('Senior to you') && !(await panel.$('#address')));
  await panel.selectOption('#message-type', 'Referral');
  await panel.fill('#goal', 'Referral for the Associate PM role (JR-2291)');
  await li.evaluate(() => window.scrollTo(0, 260));
  await panel.click('#write-btn');
  // Free mode already left a message on screen, so wait for the AI-written one.
  await panel.waitForFunction(() => document.getElementById('message').value.includes("leading Monzo's US launch") && !document.getElementById('write-btn').disabled, null, { timeout: 15_000 });
  check('senior with "(She/Her)" on profile is addressed as Ma\'am', (await panel.inputValue('#message')).startsWith("Hello Ma'am,"));
  check('page scroll restored after reading (was 260)', (await li.evaluate(() => window.scrollY)) === 260);

  const job = await panelJob(panel, PRIYA_KEY);
  const titles = job.profile.experienceEntries.map(e => e.title);
  console.log(`    now:    roles: ${JSON.stringify(job.profile.experienceEntries.map(e => `${e.title} @ ${e.company}`))}`);
  check('first role is the current title (commas in titles are fine)', titles[0] === 'Senior Product Manager, Payments');
  const revolut = job.profile.experienceEntries.find(e => e.title === 'Junior Data Analyst');
  check('Revolut role keeps its company, dates and location', revolut?.company === 'Revolut' && revolut.duration === 'Jun 2019 - Aug 2021 · 2 yrs 3 mos' && revolut.location === 'London, England, United Kingdom', JSON.stringify(revolut));
  check('reader keeps "Product Marketing Manager"', titles.includes('Product Marketing Manager'));
  check('reader keeps "Junior Data Analyst"', titles.includes('Junior Data Analyst'));
  check('reader keeps "Decision Scientist (Intern)"', titles.includes('Decision Scientist (Intern)'));
  check('nested role gets its company ("Monzo")', job.profile.experienceEntries.find(e => e.title === 'Product Marketing Manager')?.company === 'Monzo');
  check('UK location parsed', job.profile.location === 'London, England, United Kingdom');
  check('profile photo captured', job.profile.photo.includes('licdn.com'));
  check('full page text sent as ground truth', job.profile.rawText.length > 300);

  const w = lastWriterCall();
  const wText = w.body.messages[0].content.map(b => b.text || '').join('');
  check('writer call reuses the resume summary, not the PDF', !w.body.messages[0].content.some(b => b.type === 'document') && wText.includes('Swiggy'));
  check('writer call includes the ask', wText.includes('JR-2291'));
  check('what you are looking for reaches the writer', wText.includes('Looking for: roles: AI/ML engineering internship; industries/companies: AI startups, fintech'));
  check('writer is told to fit the ask to the person (direct vs. pointer)', w.body.system.includes("don't pretend"));
  check('writer is told to use "Hello Ma\'am," and never the first name', wText.includes('Greeting: exactly "Hello Ma\'am,"') && wText.includes('Never use their first name'));
  check('model is claude-opus-5-5', w.body.model === 'claude-opus-5-5');
  check('effort set explicitly (low for writing)', w.body.output_config?.effort === 'low');
  check('refusal fallbacks enabled', w.body.fallbacks === 'default' && (w.headers['anthropic-beta'] || '').includes('server-side-fallback-2026-07-01'));
  check('browser-access header sent by the SDK', w.headers['anthropic-dangerous-direct-browser-access'] === 'true');
  check('no thinking/temperature params (rejected on Opus 5.5)', !('thinking' in w.body) && !('temperature' in w.body));
  check('counter shows note limit', (await panel.textContent('#counter')).endsWith('/ 300'));
  check('"What I read" shows the parsed roles', (await panel.isVisible('#read-check')) && (await panel.textContent('#read-list')).includes('Junior Data Analyst @ Revolut'));
  await shot(panel, '03-quick-result');

  section('Insert into LinkedIn');
  await li.click('#connect-btn');
  const insertCallsBefore = calls.anthropic.length;
  await panel.click('#insert-btn');
  // The note was written for 300 characters; this account allows 200. It's shortened first, then inserted.
  await panel.waitForSelector('#after-insert:not([hidden])', { timeout: 10_000 });
  const note = await li.evaluate(() => ({ box: document.getElementById('modal-frame').contentDocument.getElementById('custom-message').value, state: window.__noteState }));
  check("LinkedIn's 200-char limit detected and saved", (await panel.textContent('#counter')).endsWith('/ 200') && (await panel.evaluate(async () => (await chrome.storage.local.get('noteLimit')).noteLimit)) === 200);
  check('too-long note shortened automatically before inserting', calls.anthropic.slice(insertCallsBefore).some(isRewrite) && (await panel.inputValue('#message')) === asMaam(NOTE_SHORT));
  check('note inserted into the "Add a note" box inside an iframe', note.box === asMaam(NOTE_SHORT));
  check("LinkedIn's page state saw the note (input events fired)", note.state === asMaam(NOTE_SHORT));
  await li.screenshot({ path: path.join(SHOTS, '05-linkedin-note-inserted.png') });
  // A note edited past the limit by hand shows the warning, and "Shorter" fixes it.
  await panel.fill('#message', asMaam(NOTE_LONG));
  check('over-limit warning shown', await panel.isVisible('#limit-warning'));
  check('meter turns red when over', (await panel.getAttribute('#meter-fill', 'class')).includes('over'));
  await sleep(250); // let the meter transition finish before the screenshot
  await shot(panel, '04-over-limit-detected');

  await panel.click('[data-refine="shorter"]');
  await panel.waitForFunction(t => document.getElementById('message').value === t, asMaam(NOTE_SHORT), { timeout: 8000 });
  check('"Shorter" rewrites within the limit, keeping "Hello Ma\'am,"', asMaam(NOTE_SHORT).length <= 200 && !(await panel.isVisible('#limit-warning')));
  await panel.click('#insert-btn');
  await panel.waitForSelector('#after-insert:not([hidden])');
  await panel.click('#mark-sent-btn');
  await sleep(300);
  const priyaContact = await panel.evaluate(async k => (await chrome.storage.local.get('contacts')).contacts.find(c => c.id === k), PRIYA_KEY);
  check('marked as sent in the tracker', priyaContact?.status === 'sent' && priyaContact.message === asMaam(NOTE_SHORT), JSON.stringify({ status: priyaContact?.status, msg: priyaContact?.message }));

  section('Quick edits keep the greeting');
  const before = calls.anthropic.length;
  await panel.click('[data-refine="warmer"]');
  for (let i = 0; i < 40 && calls.anthropic.length === before; i++) await sleep(150);
  await panel.waitForFunction(() => !document.querySelector('[data-refine="warmer"]').disabled, null, { timeout: 8000 });
  await sleep(200);
  check('"Warmer" keeps "Hello Ma\'am,"', (await panel.inputValue('#message')).startsWith("Hello Ma'am,"));

  section('Content script survives an extension reload');
  // After a reload the old copy in the tab is dead but its flag remains; a fresh injection must take over.
  const revived = await sw.evaluate(async tabId => {
    await chrome.scripting.executeScript({ target: { tabId }, func: () => { window.__outreachAi = { alive: () => false }; } });
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content_script.js'] });
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: () => window.__outreachAi.alive() });
    return result;
  }, liTabId);
  check('re-injected script replaces a dead copy instead of bailing out', revived === true);
  await shot(panel, '06-after-shorter-and-sent');

  section('Research mode, and closing the panel mid-run');
  mock.anthropicDelay = 1500;
  await li.goto(TOM);
  await panel.waitForFunction(() => document.getElementById('person-name').textContent === 'Tom Becker', null, { timeout: 8000 });
  check('panel switches to the new profile on navigation', true);
  check('the ask does not carry over to a different person', (await panel.inputValue('#goal')) === '');
  await panel.selectOption('#message-type', 'CoffeeChat');
  await panel.fill('#goal', 'Learn how the Berlin payments team hires new grads');
  await panel.click('#format button[data-value="message"]');
  await setResearch(panel, true);
  await panel.click('#write-btn');
  await panel.waitForSelector('#progress:not([hidden])');
  await sleep(700);
  await shot(panel, '07-progress');
  await panel.close();
  check('panel closed while research is running', true);
  await sleep(6000);
  const panel2 = await openPanel(ctx, extId, liTabId);
  await panel2.waitForSelector('#result:not([hidden])', { timeout: 10_000 });
  check('result is waiting when the panel reopens', (await panel2.inputValue('#message')).startsWith('Hello Sir,'));
  check('senior without pronouns: first name is never used', !(await panel2.inputValue('#message')).startsWith('Hi Tom'));
  check('no pronouns: a quick name check decides Sir, before writing', calls.anthropic.some(c => isGenderQ(c) && c.body.messages[0].content[0].text.includes('Tom Becker')) && lastWriterCall().body.messages[0].content[0].text.includes('Greeting: exactly "Hello Sir,"'));
  mock.anthropicDelay = 0;
  const researchCalls = calls.anthropic.filter(c => c.body.tools?.some(t => t.name === 'web_search'));
  check('web search tool is web_search_20260209', researchCalls[0]?.body.tools[0].type === 'web_search_20260209');
  check('paused search turn resumed (pause_turn handled)', researchCalls.length === 2 && researchCalls[1].body.messages[1]?.role === 'assistant');
  check('effort medium for research', researchCalls[0]?.body.output_config?.effort === 'medium');
  const hookCount = await panel2.locator('#hook-list .hook').count();
  check('3 hooks shown with sources', hookCount === 3 && (await panel2.textContent('#hook-list')).includes('wise.com'));
  const firstWrite = lastWriterCall().body.messages[0].content[0].text;
  check('first write uses the top two hooks', firstWrite.includes(HOOKS_TOM[0].text) && firstWrite.includes(HOOKS_TOM[1].text) && !firstWrite.includes(HOOKS_TOM[2].text));
  await shot(panel2, '08-research-result');

  await panel2.locator('#hook-list input').nth(0).uncheck();
  await panel2.locator('#hook-list input').nth(1).uncheck();
  await panel2.locator('#hook-list input').nth(2).check();
  check('"Rewrite with these" appears after changing hooks', await panel2.isVisible('#rewrite-btn'));
  await panel2.click('#rewrite-btn');
  await panel2.waitForFunction(() => document.getElementById('message').value.includes('hiring backend engineers'), null, { timeout: 8000 });
  const rewriteText = lastWriterCall().body.messages[0].content[0].text;
  check('rewrite sends only the chosen hook', rewriteText.includes(HOOKS_TOM[2].text) && !rewriteText.includes(HOOKS_TOM[0].text));
  await panel2.click('#insert-btn');
  await panel2.waitForSelector('#after-insert:not([hidden])');
  const composer = await li.evaluate(() => ({
    dom: document.getElementById('interop-outlet').shadowRoot.querySelector('.msg-form__contenteditable').innerText,
    model: window.__composerModel,
  }));
  check('message inserted into the chat composer inside a shadow root', composer.dom.includes('hiring backend engineers'));
  check("the composer's own state has the text (Trusted Types page, no innerHTML)", composer.model.includes('hiring backend engineers'));
  await li.screenshot({ path: path.join(SHOTS, '09-linkedin-message-inserted.png') });

  section('Tracker + follow-up reminders');
  await panel2.evaluate(async k => {
    const { contacts } = await chrome.storage.local.get('contacts');
    const c = contacts.find(x => x.id === k);
    c.sentAt = Date.now() - 6 * 24 * 60 * 60 * 1000;
    await chrome.storage.local.set({ contacts });
  }, PRIYA_KEY);
  await sleep(400);
  check('toolbar badge shows 1 follow-up due', (await sw.evaluate(() => chrome.action.getBadgeText({}))) === '1');
  await panel2.click('#tabbtn-tracker');
  await panel2.waitForSelector('.contact');
  check('tracker lists both people', (await panel2.locator('.contact').count()) === 2);
  check('due follow-up is highlighted', (await panel2.locator('.contact.due').count()) === 1);
  check('tab shows due count', (await panel2.textContent('#due-count')) === '1');
  await shot(panel2, '10-tracker');
  await panel2.click('.contact.due >> text=Write follow-up');
  await panel2.waitForFunction(() => document.getElementById('person-name').textContent === 'Priya Raman', null, { timeout: 8000 });
  await panel2.waitForFunction(() => document.getElementById('message-type').value === 'FollowUp', null, { timeout: 4000 }).catch(() => {});
  check('"Write follow-up" opens the profile with Follow-up selected', (await panel2.inputValue('#message-type')) === 'FollowUp', `message-type is ${await panel2.inputValue('#message-type')}`);
  const callsBefore = calls.anthropic.length;
  await panel2.click('#write-btn');
  for (let i = 0; i < 40 && calls.anthropic.length === callsBefore; i++) await sleep(200);
  await panel2.waitForFunction(() => !document.getElementById('write-btn').disabled, null, { timeout: 8000 });
  check('follow-up prompt includes the earlier message', lastWriterCall().body.messages[0].content[0].text.includes('<earlier_message'));

  section('OpenAI provider');
  await panel2.click('#tabbtn-settings');
  await panel2.click('#engine-seg button[data-value="own"]');
  await panel2.click('#provider-seg button[data-value="openai"]');
  await panel2.fill('#api-key', 'sk-openai-test');
  await panel2.click('#test-key-btn');
  await panel2.waitForFunction(() => document.getElementById('key-status').textContent.includes('Working'), null, { timeout: 5000 });
  await panel2.click('#tabbtn-compose');
  await setResearch(panel2, false);
  await panel2.click('#write-btn');
  await panel2.waitForFunction(() => document.getElementById('message').value.includes('OpenAI mock'), null, { timeout: 8000 });
  const o = calls.openai.at(-1);
  check('OpenAI Responses API called with instructions + input_text', o.url.endsWith('/v1/responses') && o.body.instructions && o.body.input[0].content.some(c => c.type === 'input_text'));
  check('OpenAI key sent as Bearer token', o.headers.authorization === 'Bearer sk-openai-test');

  section('Gemini provider (free tier behaviour)');
  await panel2.click('#tabbtn-settings');
  await panel2.click('#provider-seg button[data-value="gemini"]');
  check('Gemini free-tier note shown', await panel2.isVisible('#provider-note'));
  check('Gemini defaults to gemini-flash-latest', (await panel2.inputValue('#model')) === 'gemini-flash-latest');
  await panel2.fill('#api-key', 'AIza-test-key');
  await panel2.click('#test-key-btn');
  await panel2.waitForFunction(() => document.getElementById('key-status').textContent.includes('Working'), null, { timeout: 5000 });
  await panel2.click('#tabbtn-compose');
  await panel2.click('#format button[data-value="note"]');
  await panel2.click('#write-btn');
  await panel2.waitForFunction(t => document.getElementById('message').value === t, asFormal(GEMINI_SHORT), { timeout: 10_000 }).catch(() => {});
  const g = calls.gemini;
  check('overloaded Flash model falls back to Flash-Lite', g.some(c => c.model === 'gemini-flash-latest') && g.some(c => c.model === 'gemini-flash-lite-latest'));
  check('key sent in x-goog-api-key header', g[0]?.headers['x-goog-api-key'] === 'AIza-test-key');
  check(`over-limit note is shortened automatically (${GEMINI_LONG.length} → ${GEMINI_SHORT.length} chars)`,
    (await panel2.inputValue('#message')).replace(/^Hello (?:Sir|Ma'am|Sir\/Ma'am),/, 'Hi Tom,') === GEMINI_SHORT,
    await panel2.inputValue('#message'));
  check('panel shows the model that actually wrote it', (await panel2.textContent('#quota')).includes('gemini-3.5-flash-lite'));
  await shot(panel2, '12-gemini-fallback');

  section('Other OpenAI-compatible provider');
  await panel2.click('#tabbtn-settings');
  await panel2.click('#provider-seg button[data-value="other"]');
  check('Other provider shows endpoint and text-only capability details',
    await panel2.isVisible('#other-provider-settings')
      && (await panel2.textContent('#other-provider-note')).includes('PDF uploads are not supported'));
  check('Other disables research mode because it has no web-search adapter',
    await panel2.isDisabled('#research')
      && (await panel2.textContent('#research-hint')).includes('Not available'));
  await panel2.fill('#other-base-url', 'http://llm.example.test/v1');
  await panel2.fill('#model', 'test-model');
  await panel2.fill('#api-key', 'sk-other-test');
  await panel2.click('#test-key-btn');
  check('Other rejects non-HTTPS public endpoints before requesting access',
    (await panel2.textContent('#key-status')).includes('must use HTTPS') && calls.other.length === 0,
    `status=${await panel2.textContent('#key-status')} calls=${calls.other.length}`);
  await panel2.fill('#other-base-url', 'https://www.linkedin.com/v1');
  await panel2.click('#test-key-btn');
  await panel2.waitForFunction(() => document.getElementById('key-status').textContent.includes('Working'), null, { timeout: 5000 }).catch(() => {});
  check('Other key test completes', (await panel2.textContent('#key-status')).includes('Working'), await panel2.textContent('#key-status'));
  await panel2.fill('#model', 'malformed-response');
  await panel2.click('#test-key-btn');
  await panel2.waitForFunction(() => document.getElementById('key-status').textContent.includes('unreadable response'), null, { timeout: 5000 }).catch(() => {});
  check('Other reports malformed successful responses clearly',
    (await panel2.textContent('#key-status')).includes('unreadable response'),
    await panel2.textContent('#key-status'));
  await panel2.fill('#model', 'test-model');
  await panel2.click('#test-key-btn');
  await panel2.waitForFunction(() => document.getElementById('key-status').textContent.includes('Working'), null, { timeout: 5000 }).catch(() => {});
  const otherStored = await panel2.evaluate(() => chrome.storage.local.get(['provider', 'otherKey', 'otherBaseUrl', 'otherModel', 'openaiKey']));
  check('Other key format stays with Other instead of being auto-routed to OpenAI',
    otherStored.provider === 'other' && otherStored.otherKey === 'sk-other-test'
      && otherStored.otherBaseUrl === 'https://www.linkedin.com/v1'
      && otherStored.otherModel === 'test-model' && otherStored.openaiKey === 'sk-openai-test');
  const otherRepair = await panel2.evaluate(async () => {
    const { repairMisfiledKeys } = await import(chrome.runtime.getURL('lib/shared.js'));
    const changed = await repairMisfiledKeys();
    return { changed, ...(await chrome.storage.local.get(['provider', 'otherKey', 'openaiKey'])) };
  });
  check('startup key repair leaves custom provider keys under Other',
    !otherRepair.changed && otherRepair.provider === 'other'
      && otherRepair.otherKey === 'sk-other-test' && otherRepair.openaiKey === 'sk-openai-test');
  await panel2.click('#tabbtn-compose');
  await setResearch(panel2, false);
  await panel2.click('#write-btn');
  await panel2.waitForFunction(() => document.getElementById('message').value.includes("team's work"), null, { timeout: 8000 }).catch(() => {});
  check('Other provider writes a message through its custom endpoint',
    (await panel2.inputValue('#message')).includes("team's work"),
    `message=${await panel2.inputValue('#message')} error=${await panel2.textContent('#error')} calls=${calls.other.length}`);
  const otherCall = calls.other.at(-1);
  check('Other sends OpenAI-compatible chat completions with selected model and bearer key',
    otherCall.url === 'https://www.linkedin.com/v1/chat/completions'
      && otherCall.body.model === 'test-model'
      && otherCall.headers.authorization === 'Bearer sk-other-test'
      && otherCall.body.messages.some(message => message.role === 'system'));

  section('Key goes to the right provider');
  // Leave an old error on Compose, like the one a mis-routed key leaves behind.
  await panel2.evaluate(async k => {
    const key = `job:${k}`;
    const job = (await chrome.storage.session.get(key))[key];
    await chrome.storage.session.set({ [key]: { ...job, status: 'error', error: 'Anthropic rejected this API key. Check it in Settings.' } });
  }, TOM_KEY);
  await panel2.click('#tabbtn-settings');
  await panel2.click('#provider-seg button[data-value="anthropic"]');
  await panel2.fill('#api-key', 'AIzaSy-pasted-under-claude');
  await panel2.waitForFunction(() => document.querySelector('#provider-seg [aria-checked="true"]')?.dataset.value === 'gemini', null, { timeout: 3000 }).catch(() => {});
  check('pasting a Google key under Claude switches to Gemini', (await panel2.getAttribute('#provider-seg [aria-checked="true"]', 'data-value')) === 'gemini');
  const stored = await panel2.evaluate(() => chrome.storage.local.get(['anthropicKey', 'geminiKey']));
  check('key is stored under Gemini, not Claude', stored.geminiKey === 'AIzaSy-pasted-under-claude' && stored.anthropicKey !== 'AIzaSy-pasted-under-claude');
  await panel2.click('#test-key-btn');
  await panel2.waitForFunction(() => document.getElementById('key-status').textContent.includes('Working'), null, { timeout: 5000 });
  await panel2.click('#tabbtn-compose');
  await sleep(300);
  check('old error is gone from Compose after fixing the key', !(await panel2.isVisible('#error')));

  section('Repair a key saved under the wrong provider');
  const repaired = await panel2.evaluate(async () => {
    const m = await import('./lib/shared.js');
    await chrome.storage.local.set({ provider: 'anthropic', anthropicKey: 'AQ.misfiled-google-key', geminiKey: '' });
    const changed = await m.repairMisfiledKeys();
    return { changed, ...(await chrome.storage.local.get(['provider', 'anthropicKey', 'geminiKey'])) };
  });
  check('misfiled Google key is moved to Gemini on load', repaired.changed && repaired.provider === 'gemini' && repaired.geminiKey === 'AQ.misfiled-google-key' && repaired.anthropicKey === '');

  section('Peers get their first name');
  await panel2.click('#tabbtn-settings');
  await panel2.click('#provider-seg button[data-value="anthropic"]');
  await panel2.fill('#api-key', 'sk-ant-test-key');
  await panel2.click('#test-key-btn');
  await panel2.waitForFunction(() => document.getElementById('key-status').textContent.includes('Working'), null, { timeout: 5000 });
  await panel2.click('#tabbtn-compose');
  await li.goto('https://www.linkedin.com/in/riya-sharma-4b3c2d/');
  await panel2.waitForFunction(() => document.getElementById('person-name').textContent === 'Riya Sharma', null, { timeout: 8000 });
  await panel2.fill('#goal', 'unsent ask for Riya');
  await sleep(400);
  await li.goto(TOM);
  await panel2.waitForFunction(() => document.getElementById('person-name').textContent === 'Tom Becker', null, { timeout: 8000 });
  await li.goto('https://www.linkedin.com/in/riya-sharma-4b3c2d/');
  await panel2.waitForFunction(() => document.getElementById('person-name').textContent === 'Riya Sharma', null, { timeout: 8000 });
  await sleep(300);
  check('an unsent ask comes back when you return to the person', (await panel2.inputValue('#goal')) === 'unsent ask for Riya');
  await panel2.fill('#goal', '');
  await setResearch(panel2, false);
  await panel2.click('#write-btn');
  await panel2.waitForFunction(() => document.getElementById('message').value.includes('Fractal'), null, { timeout: 8000 });
  check('peer is greeted by first name', (await panel2.inputValue('#message')).startsWith('Hi Riya,'));
  await shot(panel2, '14-peer-first-name');

  section('Draft quality: a weak draft is rewritten before you see it');
  await li.goto('https://www.linkedin.com/in/vikram-desai-9a8b7c/');
  await panel2.waitForFunction(() => document.getElementById('person-name').textContent === 'Vikram Desai', null, { timeout: 8000 });
  const qualityBefore = calls.anthropic.length;
  await panel2.click('#write-btn');
  await panel2.waitForFunction(() => /BrowserStack/.test(document.getElementById('message').value), null, { timeout: 10_000 }).catch(() => {});
  const vikram = await panel2.inputValue('#message');
  const qualityCalls = calls.anthropic.slice(qualityBefore);
  console.log(`    final:  ${JSON.stringify(vikram.split('\n').slice(0, 2).join(' / '))}`);
  check('the pasted-headline draft was sent back once for a rewrite', qualityCalls.filter(isRewrite).length === 1);
  check('you see the rewrite: it speaks to them and has no "Wondering if"', vikram.includes('I saw that you lead AI at BrowserStack') && !/wondering if/i.test(vikram) && !vikram.includes('\nManage AI'));
  check('senior man with no pronouns: "Hello Sir,"', vikram.startsWith('Hello Sir,'));
  check('a good draft is not rewritten (Riya: one writing call)', !calls.anthropic.slice(0, qualityBefore).some(c => isRewrite(c) && c.body.messages[0].content[0].text.includes('Riya')));

  section("LinkedIn's current layout (as seen live)");
  await li.goto('https://www.linkedin.com/in/neha-kapoor-7e6f5a/');
  await panel2.waitForFunction(() => document.getElementById('person-name').textContent === 'Neha Kapoor', null, { timeout: 8000 });
  await panel2.waitForFunction(() => document.getElementById('person-headline').textContent.includes('Talent Acquisition'), null, { timeout: 8000 }).catch(() => {});
  check('preview finds the headline with no <h1> (name is an <h2>)', (await panel2.textContent('#person-headline')).includes('Talent Acquisition Lead'));
  check('"(3)" notification count is not part of the name', (await panel2.textContent('#person-name')) === 'Neha Kapoor');
  await panel2.click('#write-btn');
  await panel2.waitForSelector('#result:not([hidden])', { timeout: 10_000 });
  await panel2.waitForFunction(() => !document.getElementById('write-btn').disabled, null, { timeout: 10_000 });
  const neha = (await panelJob(panel2, 'https://www.linkedin.com/in/neha-kapoor-7e6f5a/')).profile;
  check('scrolls the inner <main> so lazy sections load', neha.experienceEntries.length === 3, JSON.stringify(neha.experienceEntries));
  check('roles parsed by date anchors (no list items, badge lines skipped)',
    JSON.stringify(neha.experienceEntries.map(e => `${e.title} @ ${e.company}`)) === JSON.stringify(['Talent Acquisition Lead @ Razorpay', 'Senior Recruiter @ Flipkart', 'HR Intern @ Infosys']),
    JSON.stringify(neha.experienceEntries.map(e => `${e.title} @ ${e.company}`)));
  check('location and education read', neha.location === 'Bengaluru, Karnataka, India' && neha.educationEntries[0]?.startsWith('Symbiosis'));
  check('"She…" in recommendations → "Hello Ma\'am," (no pronouns on profile)', neha.genderHint === 'she' && (await panel2.inputValue('#message')).startsWith("Hello Ma'am,"));
  check('page scroll put back where it was', (await li.evaluate(() => document.getElementById('workspace').scrollTop)) === 0);

  section('Insert into the current "Add a note" box (native <dialog>, rich editor)');
  await li.click('#connect-new');
  await li.click('#add-note');
  const nehaNote = await panel2.inputValue('#message');
  await panel2.click('#insert-btn');
  await panel2.waitForSelector('#after-insert:not([hidden])', { timeout: 5000 }).catch(() => {});
  const ed = await li.evaluate(() => ({ note: window.__inviteNote || '', count: document.getElementById('note-count').textContent, send: !document.getElementById('invite-send').disabled }));
  const flat = t => t.replace(/\s+/g, ' ').trim();
  check('note lands in the <dialog> editor (no role="dialog", contenteditable)', flat(ed.note) === flat(nehaNote), JSON.stringify(ed));
  check("LinkedIn's editor counted it and enabled Send", ed.send && ed.count.endsWith('/200') && !ed.count.startsWith('0/'));
  check('panel says how many personalised notes are left this month', (await panel2.textContent('#toast')).includes('3 personalised notes left'));
  // Too long for the account: shortened first, then inserted. LinkedIn's editor never has to refuse it.
  const longNote = "Hello Ma'am,\nI saw that you lead tech hiring at Razorpay and built the campus program for engineering. I'm a final-year CS student who built production RAG systems and LLM agents as an AI intern at Carnot Research and Zee. Would you consider me for an AI engineering internship, or point me to the right person?\nAarav";
  await panel2.fill('#message', longNote);
  await panel2.evaluate(() => { document.getElementById('after-insert').hidden = true; });
  const fitBefore = calls.anthropic.length + calls.gemini.length;
  await panel2.click('#insert-btn');
  await panel2.waitForSelector('#after-insert:not([hidden])', { timeout: 12_000 }).catch(() => {});
  const ed2 = await li.evaluate(() => ({ note: window.__inviteNote || '', rejected: window.__inviteRejected }));
  const shortened = await panel2.inputValue('#message');
  check('over-limit note is shortened automatically, then inserted', calls.anthropic.length + calls.gemini.length > fitBefore && [...shortened].length <= 200 && flat(ed2.note) === flat(shortened), JSON.stringify({ len: [...shortened].length, note: ed2.note.slice(0, 50) }));
  check('the long version was never pushed into LinkedIn (nothing cut off)', ed2.rejected === 0);
  check('greeting kept after shortening', shortened.startsWith("Hello Ma'am,"));
  await shot(panel2, '15-dialog-note-inserted');
  await li.screenshot({ path: path.join(SHOTS, '15-linkedin-dialog-note.png') });
  await li.evaluate(() => document.getElementById('invite').close());

  section('Member-ID link swapped for the vanity address');
  await li.goto('https://www.linkedin.com/in/ACoAATestMemberId123/');
  await panel2.waitForFunction(() => document.getElementById('person-name').textContent === 'Neha Kapoor', null, { timeout: 8000 });
  await panel2.fill('#goal', 'typed before LinkedIn swapped the URL');
  await sleep(2500);
  check('LinkedIn swapped the address', li.url().includes('/in/neha-kapoor-7e6f5a/'));
  check('what you typed survives the swap', (await panel2.inputValue('#goal')) === 'typed before LinkedIn swapped the URL');
  await panel2.fill('#goal', '');

  section('List drafts with duplicate names');
  const acmeListKey = 'https://www.linkedin.com/in/acoaacmedraft/';
  const betaListKey = 'https://www.linkedin.com/in/acoabetadraft/';
  const alexKey = 'https://www.linkedin.com/in/alex-kim-beta/';
  const listJob = (key, headline, title, company, message) => [
    `job:${key}`,
    {
      key, mode: 'quick', status: 'done', stage: null, stages: ['write'], source: 'list',
      prefs: { messageType: 'Networking', format: 'message', goal: '' }, format: 'message',
      profile: { name: 'Alex Kim', headline, currentTitle: title, currentCompany: company, profileUrl: key },
      message, hooks: [], selectedHooks: [], startedAt: Date.now(), updatedAt: Date.now(),
    },
  ];
  await sw.evaluate(async jobs => chrome.storage.session.set(Object.fromEntries(jobs)), [
    listJob(acmeListKey, 'Talent Partner at Acme', 'Talent Partner', 'Acme', 'Draft for Acme'),
    listJob(betaListKey, 'Recruiting Lead at Beta', 'Recruiting Lead', 'Beta', 'Draft for Beta'),
  ]);
  await li.goto('https://www.linkedin.com/in/alex-kim-beta/');
  await panel2.waitForFunction(() => document.getElementById('message').value === 'Draft for Beta', null, { timeout: 8000 });
  const adoptedBetaDraft = await panelJob(panel2, alexKey);
  const leftoverAcmeDraft = await panelJob(panel2, acmeListKey);
  const consumedBetaDraft = await panelJob(panel2, betaListKey);
  check('same-name list drafts are matched to the correct company and role',
    adoptedBetaDraft?.message === 'Draft for Beta'
      && leftoverAcmeDraft?.message === 'Draft for Acme'
      && !consumedBetaDraft?.message);
  await sw.evaluate(keys => chrome.storage.session.remove(keys.map(key => `job:${key}`)), [acmeListKey, betaListKey, alexKey]);

  section('Insert diagnostics');
  const diag = await panel2.evaluate(tabId => new Promise(r => chrome.runtime.sendMessage({ type: 'INSERT', tabId, text: 'hi' }, r)), liTabId);
  check('no open message box → clear instructions plus what was searched', !diag.success && diag.error.includes('Add a note') && /\[areas \d+, frames/.test(diag.error));

  section('People: suggestions from a list page');
  const FOLLOWERS = 'https://www.linkedin.com/mynetwork/network-manager/people-follow/followers/';
  await li.goto(FOLLOWERS);
  await panel2.click('#tabbtn-people');
  await panel2.click('#scan-btn');
  await panel2.waitForSelector('.person-row', { timeout: 8000 });
  const ranked = await panel2.$$eval('.person-row .pr-name', els => els.map(e => e.textContent));
  const groupsShown = await panel2.$$eval('.group-label', els => els.map(e => e.textContent));
  console.log(`    ranked: ${JSON.stringify(ranked)}`);
  check('scan reads all 6 people from the list (presence lines ignored)', ranked.length === 6 && !ranked.some(n => /status/i.test(n)));
  check('tech recruiter and founder ranked above HR at an unrelated company', ranked.indexOf('Shivani Bilgaiyan') < ranked.indexOf('Pooja Sen') && ranked.indexOf('Imran Qureshi') < ranked.indexOf('Pooja Sen'));
  check('student is not suggested (under "Others")', (await panel2.textContent('.people-others')).includes('Ankit Verma'));
  check('groups shown: good matches first', groupsShown[0]?.startsWith('Good matches'));
  check('scanning clicked nothing and opened nothing', li.url() === FOLLOWERS);
  const ankit = await panel2.evaluate(async () => (await chrome.storage.session.get('scan')).scan.people.find(person => person.name === 'Ankit Verma'));
  await panel2.evaluate(async person => {
    const m = await import('./lib/shared.js');
    await m.upsertContact(person.key, { name: person.name, status: 'sent' });
  }, ankit);
  await panel2.waitForFunction(() => ![...document.querySelectorAll('.person-row .pr-name')].some(el => el.textContent === 'Ankit Verma'));
  check('a person marked Sent is removed from recommendations', (await panel2.$$eval('.person-row .pr-name', els => els.map(el => el.textContent))).every(name => name !== 'Ankit Verma'));
  await panel2.evaluate(async key => {
    const m = await import('./lib/shared.js');
    await m.setContactStatus(key, 'drafted');
  }, ankit.key);
  await panel2.waitForFunction(() => [...document.querySelectorAll('.person-row .pr-name')].some(el => el.textContent === 'Ankit Verma'));
  check('resetting a contact to Drafted makes the person eligible again', (await panel2.textContent('.people-others')).includes('Ankit Verma'));
  await shot(panel2, '16-people-suggestions');
  await panel2.click('#select-suggested');
  const picked = await panel2.$$eval('.person-row input:checked', els => els.length);
  check('"Select suggested" picks the good matches', picked >= 2 && (await panel2.textContent('#draft-btn')).includes(`${picked}`));
  await panel2.click('#tabbtn-tracker');
  await panel2.click('#tabbtn-people');
  check('selection survives switching panel tabs', (await panel2.$$eval('.person-row input:checked', els => els.length)) === picked);
  const listCallsBefore = calls.anthropic.length;
  await panel2.click('#draft-btn');
  // As soon as the first draft is ready, Compose opens on that person while the rest keep drafting.
  await panel2.waitForFunction(() => !document.getElementById('queue-bar').hidden && !document.getElementById('tab-compose').hidden, null, { timeout: 15_000 }).catch(() => {});
  check('Draft takes you straight to Compose with a review bar', (await panel2.isVisible('#tab-compose')) && (await panel2.isVisible('#queue-bar')));
  await li.waitForURL(/ACoAAShivani01/, { timeout: 8000 }).catch(() => {});
  check('the first drafted person (best match) is opened', li.url().includes('ACoAAShivani01'));
  await panel2.waitForFunction(() => document.getElementById('message').value.includes('Hi Shivani') || document.getElementById('message').value.includes('AI/ML engineering internship'), null, { timeout: 8000 }).catch(() => {});
  check('their draft is waiting in Compose', (await panel2.textContent('#person-name')) === 'Shivani Bilgaiyan' && (await panel2.inputValue('#message')).includes('AI/ML engineering internship'));
  check('Compose says it was drafted from the list', await panel2.isVisible('#list-note'));
  const listWrites = () => calls.anthropic.slice(listCallsBefore).filter(c => !isGenderQ(c)).length;
  for (let i = 0; i < 60 && listWrites() < picked; i++) await sleep(250);
  await sleep(500);
  check(`drafts written for all ${picked} picked people (one writing call each)`, listWrites() === picked);
  check('review bar shows the position', (await panel2.textContent('#queue-pos')).startsWith(`1 of ${picked}`));
  await shot(panel2, '17-review-queue');
  const shivaniPrompt = calls.anthropic.slice(listCallsBefore).filter(c => !isGenderQ(c)).map(c => c.body.messages[0].content.map(b => b.text || '').join('')).find(t => t.includes('Shivani'));
  check('draft prompt has their headline and what you are looking for', shivaniPrompt?.includes('Tech Recruiter at thrifty.ai') && shivaniPrompt.includes('Looking for: roles: AI/ML engineering internship'));
  const trackerDrafts = await panel2.evaluate(async () => (await chrome.storage.local.get('contacts')).contacts.filter(c => c.history?.[0]?.kind === 'drafted-from-list').length);
  check('drafts land in the tracker as Drafted', trackerDrafts === picked);
  // Next → the second drafted person; their draft is waiting too.
  await panel2.click('#queue-next');
  await li.waitForURL(/ACoAAFounder01/, { timeout: 8000 }).catch(() => {});
  await panel2.waitForFunction(() => document.getElementById('person-name').textContent === 'Imran Qureshi' && document.getElementById('message').value.includes('AI/ML engineering internship'), null, { timeout: 8000 }).catch(() => {});
  check('"Next" opens the next drafted person with their draft', li.url().includes('ACoAAFounder01') && (await panel2.textContent('#person-name')) === 'Imran Qureshi' && (await panel2.textContent('#queue-pos')).startsWith(`2 of ${picked}`),
    JSON.stringify({ url: li.url(), name: await panel2.textContent('#person-name'), pos: await panel2.textContent('#queue-pos'), msg: (await panel2.inputValue('#message')).slice(0, 60) }));
  await panel2.click('#queue-prev');
  await li.waitForURL(/ACoAAShivani01/, { timeout: 8000 }).catch(() => {});
  check('"Prev" goes back', li.url().includes('ACoAAShivani01') && (await panel2.textContent('#queue-pos')).startsWith(`1 of ${picked}`));
  // Jump to Neha (third): her draft survives LinkedIn swapping the member-ID URL for her vanity address.
  await panel2.click('#queue-next');
  await li.waitForURL(/ACoAAFounder01/, { timeout: 8000 }).catch(() => {});
  await panel2.waitForFunction(() => !document.getElementById('queue-next').disabled, null, { timeout: 5000 }).catch(() => {});
  await panel2.click('#queue-next');
  await li.waitForURL(/neha-kapoor|ACoAANehaMem01/, { timeout: 8000 }).catch(() => {});
  await sleep(2600);
  check('draft still there after LinkedIn swaps to the vanity address', li.url().includes('/in/neha-kapoor-7e6f5a/') && (await panel2.inputValue('#message')).includes('AI/ML engineering internship'));
  for (let i = 0; i < picked && !(await panel2.isDisabled('#queue-next')); i++) {
    await panel2.click('#queue-next');
    await sleep(1500);
  }
  check('"Next" is off at the last draft', (await panel2.isDisabled('#queue-next')) && (await panel2.textContent('#queue-pos')).startsWith(`${picked} of ${picked}`));
  await panel2.click('#tabbtn-people');
  check('People list shows every draft as ready', (await panel2.$$eval('.pr-status.done', els => els.length)) === picked);
  check('drafted people are unticked afterwards (no accidental re-draft)', (await panel2.$$eval('.person-row input:checked', els => els.length)) === 0);
  await shot(panel2, '17-people-drafted');
  await panel2.click('#tabbtn-compose');
  await panel2.click('#queue-done');
  check('"Done" closes the review bar', !(await panel2.isVisible('#queue-bar')));
  const contactsNow = await panel2.evaluate(async () => (await chrome.storage.local.get('contacts')).contacts);
  const pooja = contactsNow.find(c => c.name === 'Pooja Sen');
  check('name check decides Ma\'am for a woman\'s name before writing', contactsNow.find(c => c.name === 'Shivani Bilgaiyan')?.message.startsWith("Hello Ma'am,"));
  check('a wrong name guess is corrected by the "(She/Her)" on their profile', pooja?.message.startsWith("Hello Ma'am,"), pooja?.message.slice(0, 40));

  section('Tracker: open a draft');
  const imran = contactsNow.find(c => c.name === 'Imran Qureshi');
  // The panel's working copy is gone (e.g. browser restarted): the tracker's saved draft is used.
  await panel2.evaluate(async k => chrome.storage.session.remove(`job:${k}`), imran.id);
  await li.goto('https://www.linkedin.com/in/riya-sharma-4b3c2d/');
  await panel2.waitForFunction(() => document.getElementById('person-name').textContent === 'Riya Sharma', null, { timeout: 8000 }).catch(() => {});
  await panel2.click('#tabbtn-tracker');
  const imranCard = panel2.locator('.contact', { hasText: 'Imran Qureshi' });
  await imranCard.locator('button', { hasText: 'Open draft' }).click();
  await li.waitForURL(/ACoAAFounder01/, { timeout: 8000 }).catch(() => {});
  await panel2.waitForFunction(() => document.getElementById('person-name').textContent === 'Imran Qureshi' && document.getElementById('message').value.length > 20, null, { timeout: 8000 }).catch(() => {});
  check('"Open draft" opens their profile and shows the draft in Compose', li.url().includes('ACoAAFounder01') && (await panel2.isVisible('#tab-compose')) && (await panel2.inputValue('#message')) === imran.message,
    JSON.stringify({ url: li.url(), compose: await panel2.isVisible('#tab-compose'), msg: (await panel2.inputValue('#message')).slice(0, 50) }));
  check('the draft can be inserted from there', await panel2.isVisible('#insert-btn'));
  await shot(panel2, '17-tracker-open-draft');

  section('People: search results + your picks in Settings');
  await li.goto('https://www.linkedin.com/search/results/people/?keywords=tech%20recruiter');
  await panel2.click('#tabbtn-settings');
  // Pick only Recruiters & HR and Hiring managers.
  for (const label of ['Recruiters & HR', 'Hiring managers']) {
    const chip = panel2.locator('#target-people .chip', { hasText: label });
    if ((await chip.getAttribute('aria-checked')) !== 'true') await chip.click();
  }
  await panel2.click('#tabbtn-people');
  // Scans add to one growing list; start this one fresh.
  if (await panel2.isVisible('#clear-list-btn')) await panel2.click('#clear-list-btn');
  check('"Clear list" empties the list', (await panel2.$$eval('.person-row', els => els.length)) === 0);
  await panel2.click('#scan-btn');
  await panel2.waitForFunction(() => document.querySelectorAll('.person-row').length >= 4, null, { timeout: 10_000 }).catch(() => {});
  const sNames = await panel2.$$eval('.person-row .pr-name', els => els.map(e => e.textContent));
  const sHeads = await panel2.$$eval('.person-row .pr-headline', els => els.map(e => e.textContent));
  console.log(`    search ranked: ${JSON.stringify(sNames)}`);
  check('search results read with headlines (whole-card links, "• 2nd")', sNames.length === 4 && sHeads.every(t => t.length > 5) && !sHeads.some(t => t.includes('2nd')));
  check('a name-only mention outside the results is skipped', !sNames.includes('Prajwal Tripathi'));
  const good = await panel2.$$eval('.group-label', els => els.map(e => e.textContent));
  const goodNames = await panel2.evaluate(() => { const out = []; let inGood = false; for (const el of document.querySelectorAll('#people-list > *')) { if (el.classList.contains('group-label')) inGood = el.textContent.startsWith('Good'); else if (inGood && el.classList.contains('person-row')) out.push(el.querySelector('.pr-name').textContent); } return out; });
  check('your picks lead: recruiters, HR and hiring managers are the good matches', ['Kanchan Handa', 'Arvind Rao', 'Meera Pillai'].every(n => goodNames.includes(n)) && !goodNames.includes('Karan Shah'), JSON.stringify(goodNames));
  check('within your picks, the better industry fit ranks higher', sNames.indexOf('Kanchan Handa') < sNames.indexOf('Arvind Rao') && sNames.indexOf('Meera Pillai') < sNames.indexOf('Arvind Rao'));
  // Change the picks in Settings: the list re-ranks without scanning again.
  await panel2.click('#tabbtn-settings');
  await panel2.locator('#target-people .chip', { hasText: 'Engineers' }).click();
  await panel2.click('#tabbtn-people');
  const goodAfter = await panel2.evaluate(() => { const out = []; let inGood = false; for (const el of document.querySelectorAll('#people-list > *')) { if (el.classList.contains('group-label')) inGood = el.textContent.startsWith('Good'); else if (inGood && el.classList.contains('person-row')) out.push(el.querySelector('.pr-name').textContent); } return out; });
  check('adding "Engineers" in Settings re-ranks the list straight away', goodAfter.includes('Karan Shah'));
  await panel2.click('#tabbtn-settings');
  await panel2.locator('#target-people .chip', { hasText: 'Engineers' }).click();
  await panel2.click('#tabbtn-people');
  // Scan again after more results load: new people are added, ticks are kept.
  await panel2.locator('.person-row', { hasText: 'Kanchan Handa' }).locator('input').check();
  await li.evaluate(() => window.addMore());
  await panel2.click('#scan-btn');
  await panel2.waitForFunction(() => document.querySelectorAll('.person-row').length === 6, null, { timeout: 10_000 }).catch(() => {});
  check('"Scan again" adds the newly loaded people (4 → 6)', (await panel2.$$eval('.person-row', els => els.length)) === 6);
  check('ticks survive a rescan', await panel2.locator('.person-row', { hasText: 'Kanchan Handa' }).locator('input').isChecked());
  await shot(panel2, '18-people-search');

  section('Find people who hire (search built from Settings)');
  await li.goto(FOLLOWERS);
  await panel2.waitForTimeout(500);
  const findLabels = await panel2.$$eval('#find-buttons .find-btn', els => els.map(e => e.textContent));
  check('one search per person type you picked', findLabels.length === 2 && findLabels[0].startsWith('Search Recruiters & HR') && findLabels[1].startsWith('Search Hiring managers'), JSON.stringify(findLabels));
  await panel2.click('#clear-list-btn');
  await panel2.click('#find-buttons .find-btn >> nth=0');
  await li.waitForURL(/search\/results\/people/, { timeout: 8000 });
  const su = new URL(li.url());
  check('opens a LinkedIn people search in the format LinkedIn accepts', su.searchParams.get('keywords') === '(recruiter OR "talent acquisition" OR HR) AND (AI OR fintech)', su.searchParams.get('keywords'));
  check('limited to people you can reach (1st and 2nd)', su.searchParams.get('network') === '["F","S"]');
  await panel2.waitForFunction(() => document.querySelectorAll('.person-row').length >= 4, null, { timeout: 15_000 }).catch(() => {});
  check('the search is scanned automatically once it loads', (await panel2.$$eval('.person-row', els => els.length)) >= 4 && (await panel2.isVisible('#tab-people')));
  check('"Next page" appears on a search', await panel2.isVisible('#next-page-btn'));
  await panel2.click('#next-page-btn');
  await li.waitForURL(/page=2/, { timeout: 8000 }).catch(() => {});
  check('"Next page" opens page 2 of the same search', new URL(li.url()).searchParams.get('page') === '2' && new URL(li.url()).searchParams.get('keywords')?.includes('recruiter'));
  await panel2.waitForTimeout(3500);
  await shot(panel2, '19-find-people-who-hire');

  section('Your connections: message them for free (no invite, no Premium)');
  await panel2.click('#find-scope [data-value="connections"]');
  check('"Search in: My connections" explains messaging is free', (await panel2.textContent('#find-scope-hint')).includes('free') && (await panel2.isVisible('#browse-connections-btn')));
  check('find buttons say they search your connections', (await panel2.textContent('#find-buttons')).includes('among your connections'));
  await panel2.click('#find-buttons .find-btn >> nth=0');
  await li.waitForURL(u => new URL(u).searchParams.get('network') === '["F"]', { timeout: 8000 }).catch(() => {});
  const cu = new URL(li.url());
  check('searches only your 1st-degree connections, every recruiter (no industry filter)', cu.searchParams.get('network') === '["F"]' && cu.searchParams.get('keywords') === '(recruiter OR "talent acquisition" OR HR)', li.url());
  await panel2.waitForTimeout(3500);
  const beforeConnections = await panel2.$$eval('.person-row', els => els.length);
  await panel2.click('#browse-connections-btn');
  await li.waitForURL(/invite-connect\/connections/, { timeout: 8000 });
  await panel2.waitForFunction(() => [...document.querySelectorAll('.pr-name')].some(e => e.textContent === 'Sneha Pillai'), null, { timeout: 15_000 }).catch(() => {});
  const connRows = await panel2.$$eval('.person-row', els => els.map(e => ({ name: e.querySelector('.pr-name').textContent, head: e.querySelector('.pr-headline')?.textContent || '', text: e.textContent })));
  const mine = connRows.filter(r => /Kavya Menon|Sneha Pillai|Isha Kulkarni|Tara Fernandes|Arjun Khanna/.test(r.name));
  check('"Browse all my connections" opens and scans your Connections page', mine.length === 5, JSON.stringify(connRows.map(r => r.name)));
  check('connections are marked as free to message', mine.every(r => r.text.includes('Message, no invite')));
  check('"Connected on …" is never taken for a headline', !connRows.some(r => /^Connected on/.test(r.head)));
  check('a recruiter you know ranks above a fellow student', connRows.findIndex(r => r.name === 'Sneha Pillai') < connRows.findIndex(r => r.name === 'Manav Joshi'));
  // Mixed list (search results + connections): show only the people you can message.
  await panel2.click('label.people-filter');
  await sleep(400);
  const filterState = { checked: await panel2.isChecked('#only-messageable'), stored: await panel2.evaluate(async () => (await chrome.storage.local.get('onlyMessageable')).onlyMessageable) };
  check('the switch stays on and is remembered', filterState.checked && filterState.stored === true, JSON.stringify(filterState));
  const filtered = await panel2.$$eval('.person-row', els => els.map(e => e.textContent));
  check('"Only people I can message" hides people who need an invite', filtered.length > 0 && filtered.every(t => t.includes('Message, no invite')) && filtered.length < beforeConnections + connRows.length, `${filtered.length} shown`);
  check('the filter shows how many can be messaged', /\d+ of \d+ · no invite needed/.test(await panel2.textContent('#only-messageable-hint')));
  await shot(panel2, '19b-my-connections');
  // More connections load as the list scrolls (there's no button): "Load more" scrolls for you, nothing is clicked.
  for (let i = 0; i < 3 && (await panel2.isVisible('#load-more-btn')); i++) {
    await panel2.click('#load-more-btn');
    await panel2.waitForFunction(() => !document.getElementById('load-more-btn').disabled, null, { timeout: 30_000 }).catch(() => {});
  }
  const allConn = await panel2.$$eval('.person-row .pr-name', els => els.map(e => e.textContent).filter(n => /^Connection \d+ Person$|Kavya|Rohan|Isha|Aditya|Sneha|Manav|Tara|Nikhil|Pallavi|Arjun/.test(n)));
  const pageInfo = await li.evaluate(() => ({ clicks: window.__pageClicks, loaded: document.querySelectorAll('#list li').length }));
  check('all 25 connections loaded by scrolling, and read', pageInfo.loaded === 25 && allConn.length === 25, JSON.stringify({ ...pageInfo, read: allConn.length }));
  check('nothing on the page was clicked', pageInfo.clicks === 0);
  // Back to the defaults for the rest of the run.
  await panel2.click('label.people-filter');
  await panel2.click('#find-scope [data-value="reachable"]');
  await panel2.click('#clear-list-btn');

  section('Load more of a list, gently');
  await li.goto(FOLLOWERS);
  await panel2.waitForTimeout(500);
  await panel2.click('#clear-list-btn').catch(() => {});
  await panel2.click('#scan-btn');
  await panel2.waitForFunction(() => document.querySelectorAll('.person-row').length === 6, null, { timeout: 10_000 }).catch(() => {});
  check('"Load more" offered when LinkedIn has more in the list', await panel2.isVisible('#load-more-btn'));
  check('shows how many the page has in all', (await panel2.textContent('#list-count')).includes('2,589'));
  await panel2.click('#load-more-btn');
  await panel2.waitForFunction(() => document.querySelectorAll('.person-row').length === 26, null, { timeout: 30_000 }).catch(() => {});
  check('loads the rest of the list in batches (6 → 26)', (await panel2.$$eval('.person-row', els => els.length)) === 26);
  const goodLoaded = await panel2.evaluate(() => { const out = []; let inGood = false; for (const el of document.querySelectorAll('#people-list > *')) { if (el.classList.contains('group-label')) inGood = el.textContent.startsWith('Good'); else if (inGood && el.classList.contains('person-row')) out.push(el.querySelector('.pr-headline').textContent); } return out; });
  check('hiring people found in the newly loaded batches', goodLoaded.some(t => t.includes('Talent Partner at Zepto')) && goodLoaded.some(t => t.includes('Head of Engineering at Jupiter')));
  check('"Load more" goes away at the end of the list', !(await panel2.isVisible('#load-more-btn')));
  const clicksLogged = await panel2.evaluate(async () => (await chrome.storage.local.get('loadMoreLog')).loadMoreLog?.clicks);
  check('load attempts are counted toward the daily limit',
    Number.isInteger(clicksLogged) && clicksLogged >= 2 && clicksLogged <= 3, String(clicksLogged));
  await li.goto(FOLLOWERS);
  await panel2.evaluate(async () => chrome.storage.local.set({ loadMoreLog: { date: new Date().toISOString().slice(0, 10), clicks: 50 } }));
  const capped = await panel2.evaluate(tabId => new Promise(r => chrome.runtime.sendMessage({ type: 'LOAD_MORE', tabId }, r)), liTabId);
  check('daily limit stops further loading, and points to the export', !capped.ok && capped.error.includes('safe limit') && capped.error.includes('export'));
  check('the page was not clicked once the limit was reached', await li.isVisible('#show-more'));
  await panel2.evaluate(async () => chrome.storage.local.remove('loadMoreLog'));
  await li.evaluate(() => {
    document.querySelector('#show-more')?.remove();
    const button = document.createElement('button');
    button.id = 'stalled-show-more';
    button.textContent = 'Show more results';
    document.querySelector('main').append(button);
  });
  const stalled = await panel2.evaluate(tabId => new Promise(r => chrome.runtime.sendMessage({ type: 'LOAD_MORE', tabId }, r)), liTabId);
  const stalledLog = await panel2.evaluate(async () => (await chrome.storage.local.get('loadMoreLog')).loadMoreLog);
  check('a Show more attempt is counted even when it loads no results', stalled.ok && stalled.clicks === 1 && stalledLog.clicks === 1);
  await li.evaluate(() => document.querySelector('#stalled-show-more')?.remove());
  await panel2.evaluate(async () => chrome.storage.local.remove('loadMoreLog'));

  section('Import all connections (LinkedIn data export)');
  await panel2.click('#clear-list-btn');
  if (!(await panel2.getAttribute('#import-card', 'open'))) await panel2.click('#import-card summary');
  const steps = await panel2.textContent('#import-card');
  check('export steps match LinkedIn today (larger archive, computer, up to 24 h)', steps.includes('Download larger data archive') && steps.includes('computer') && steps.includes('24 hours') && (await panel2.isVisible('#export-page-btn')));
  await panel2.locator('#import-card').scrollIntoViewIfNeeded();
  await shot(panel2, '20-import-steps');
  await panel2.setInputFiles('#import-input', path.join(FIX, 'Connections.csv'));
  await panel2.waitForFunction(() => document.querySelectorAll('.person-row').length === 5, null, { timeout: 8000 }).catch(() => {});
  const imported = await panel2.$$eval('.person-row .pr-name', els => els.map(e => e.textContent));
  check('Connections.csv imported (notes lines and quoted commas handled)', imported.length === 5 && (await panel2.textContent('#people-list')).includes('Senior Technical Recruiter, Engineering at Razorpay'));
  check('connections without a headline are retained when name and URL are present', imported.includes('Nikhil Das'));
  check('recruiter and ML lead ranked first; engineer and student lower', imported[0] && ['Ananya Iyer', 'Vikram Seth'].includes(imported[0]) && ['Ananya Iyer', 'Vikram Seth'].includes(imported[1]), JSON.stringify(imported));
  check('imported connections can be messaged (1st degree)', (await panel2.textContent('.person-row')).includes('Message'));
  await shot(panel2, '20b-import-connections');

  section('Your links + cold email with resume');
  await panel2.evaluate(async () => {
    const { lastPrefs } = await chrome.storage.local.get('lastPrefs');
    await chrome.storage.local.set({ lastPrefs: { ...(lastPrefs || {}), includeLinks: true } });
  });
  await li.goto('https://www.linkedin.com/in/riya-sharma-4b3c2d/');
  await panel2.reload();
  await panel2.waitForFunction(() => document.getElementById('person-name').textContent === 'Riya Sharma', null, { timeout: 8000 });
  await panel2.click('#tabbtn-compose');
  check('"Add my links" lists what will be added', (await panel2.textContent('#links-hint')).includes('GitHub'));
  await panel2.click('#format button[data-value="message"]');
  await panel2.click('#regen-btn');
  await panel2.waitForFunction(() => document.getElementById('message').value.includes('github.com/aarav-shah-test'), null, { timeout: 8000 }).catch(() => {});
  const withLinks = await panel2.inputValue('#message');
  check('message ends with the links line', /\n\nPortfolio: aaravshah\.dev \| GitHub: github\.com\/aarav-shah-test$/.test(withLinks), withLinks.slice(-120));
  const linkWriter = lastWriterCall().body.messages[0].content[0].text;
  check('writer is told not to write URLs itself', calls.anthropic.at(-1).body.system.includes('URLs, email addresses or phone numbers'));
  check('sender stage reaches the writer', linkWriter.includes('Career stage: Student, looking for internships'));

  await li.goto(TOM);
  await panel2.waitForFunction(() => document.getElementById('person-name').textContent === 'Tom Becker', null, { timeout: 8000 });
  await panel2.click('#format button[data-value="email"]');
  await panel2.fill('#goal', 'Backend engineering internship, summer 2027');
  await panel2.click('#write-btn');
  await panel2.waitForFunction(() => document.getElementById('message').value.startsWith('Subject:'), null, { timeout: 8000 }).catch(() => {});
  const email = await panel2.inputValue('#message');
  check('email has a subject line and a formal greeting', email.startsWith('Subject: ') && email.includes('\n\nHello Sir,\n'));
  check('email ends with all links, one per line', /Portfolio: aaravshah\.dev\nGitHub: github\.com\/aarav-shah-test\nLinkedIn: linkedin\.com\/in\/aarav-shah-test$/.test(email), email.slice(-160));
  check('email shows "Open in Gmail" instead of Insert', (await panel2.isVisible('#gmail-btn')) && !(await panel2.isVisible('#insert-btn')));
  check('resume download offered for attaching', await panel2.isVisible('#download-resume-btn'));
  await shot(panel2, '15-cold-email');
  // Capture the Gmail link instead of opening real Gmail from the test, and answer Chrome's permission prompt.
  await panel2.evaluate(() => {
    chrome.tabs.create = async o => { window.__opened = o.url; return { id: 987654 }; };
    chrome.permissions.request = async q => { window.__asked = q.origins; return true; };
  });
  await panel2.click('#gmail-btn');
  await panel2.waitForFunction(() => window.__opened, null, { timeout: 5000 });
  check('Gmail access is asked for on that click, for mail.google.com only', JSON.stringify(await panel2.evaluate(() => window.__asked)) === '["https://mail.google.com/*"]');
  check('panel says the tracker updates when Gmail says "Message sent"', (await panel2.textContent('#after-insert-text')).includes('Message sent'));
  const gurl = new URL(await panel2.evaluate(() => window.__opened));
  check('Gmail opens with subject and body filled in', gurl.hostname === 'mail.google.com' && gurl.searchParams.get('su').startsWith('Backend internship') && gurl.searchParams.get('body').includes('Best regards'), gurl.href.slice(0, 200));
  const [dl] = await Promise.all([panel2.waitForEvent('download'), panel2.click('#download-resume-btn')]);
  check('resume PDF downloads with its file name', dl.suggestedFilename() === 'resume-with-links.pdf');
  await panel2.click('#tabbtn-settings');
  await panel2.click('#resume-remove');
  await panel2.waitForFunction(() => document.getElementById('resume-row').hidden && !document.getElementById('drop').hidden);
  check('removing a resume clears the saved file and restores the upload control',
    !(await panel2.evaluate(async () => (await chrome.storage.local.get('resumeBase64')).resumeBase64)));
  await panel2.click('#tabbtn-compose');
  const tomAfterGmail = await panel2.evaluate(async k => (await chrome.storage.local.get('contacts')).contacts.find(c => c.id === k), TOM_KEY);
  check('"Sent it?" is saved with the person', tomAfterGmail?.pendingSend === 'gmail' && tomAfterGmail.status !== 'sent');
  // Going to the Gmail tab (here: another profile) and back used to lose the "Mark as sent" prompt.
  await li.goto('https://www.linkedin.com/in/riya-sharma-4b3c2d/');
  await panel2.waitForFunction(() => document.getElementById('person-name').textContent === 'Riya Sharma', null, { timeout: 8000 });
  await li.goto(TOM);
  await panel2.waitForFunction(() => document.getElementById('person-name').textContent === 'Tom Becker', null, { timeout: 8000 });
  await panel2.waitForFunction(() => !document.getElementById('after-insert').hidden, null, { timeout: 5000 }).catch(() => {});
  check('coming back still asks "You opened this in Gmail. Sent it?"', (await panel2.isVisible('#after-insert')) && (await panel2.textContent('#after-insert-text')).includes('opened this in Gmail'));
  await panel2.click('#tabbtn-tracker');
  const tomCard = panel2.locator('.contact', { hasText: 'Tom Becker' });
  check('tracker offers "Sent it? Mark sent" for that draft', await tomCard.locator('button', { hasText: 'Sent it? Mark sent' }).isVisible());
  await tomCard.locator('button', { hasText: 'Sent it? Mark sent' }).click();
  await sleep(400);
  const tomSent = await panel2.evaluate(async k => (await chrome.storage.local.get('contacts')).contacts.find(c => c.id === k), TOM_KEY);
  check('one click marks it sent in the tracker', tomSent?.status === 'sent' && tomSent.sentAt > 0 && tomSent.pendingSend === false);
  await panel2.click('#tabbtn-compose');

  section('Greeting edge cases');
  const greet = await panel2.evaluate(async () => {
    const m = await import('./lib/shared.js');
    return [
      m.applyGreeting('Dear Ms. Raman,\n\nBody', 'maam', 'Priya'),
      m.applyGreeting('Hi Dr. Rao, quick note', 'sir', 'Ravi'),
      m.applyGreeting('Subject: Hi there\n\nDear Mr. Becker,\nBody', 'formal', 'Tom'),
    ];
  });
  check('honorifics are replaced cleanly ("Dear Ms. Raman," → "Hello Ma\'am,")', greet[0] === "Hello Ma'am,\n\nBody" && greet[1] === 'Hello Sir, quick note');
  check('email subject line is left alone', greet[2] === "Subject: Hi there\n\nHello Sir/Ma'am,\nBody");

  section('Upgrade path');
  const migrated = await panel2.evaluate(async () => {
    const m = await import('./lib/shared.js');
    await chrome.storage.local.set({ recentContacts: [{ profileUrl: 'https://www.linkedin.com/in/old-contact/', name: 'Old Contact', headline: 'PM', message: 'Hi', timestamp: Date.now() - 1000 }] });
    const n = await m.migrateLegacyRecent();
    const { contacts, recentContacts } = await chrome.storage.local.get(['contacts', 'recentContacts']);
    return { n, has: contacts.some(c => c.name === 'Old Contact'), legacyLeft: recentContacts };
  });
  check('legacy "Recent" contacts move into the tracker', migrated.n === 1 && migrated.has && migrated.legacyLeft === undefined);
  const v31 = await panel2.evaluate(async () => {
    const m = await import('./lib/shared.js');
    await chrome.storage.local.set({ engine: 'free', userApiKey: 'sk-ant-from-v31' });
    await chrome.storage.local.remove('anthropicKey');
    const moved = await m.migrateLegacySettings();
    return { moved, ...(await chrome.storage.local.get(['engine', 'provider', 'anthropicKey', 'userApiKey'])) };
  });
  check('existing users keep their Anthropic key (AI mode)', v31.moved && v31.engine === 'own' && v31.provider === 'anthropic' && v31.anthropicKey === 'sk-ant-from-v31' && v31.userApiKey === undefined);
  const legacyMode = await panel2.evaluate(async () => {
    const m = await import('./lib/shared.js');
    await chrome.storage.local.remove(['anthropicKey', 'openaiKey', 'geminiKey', 'otherKey']);
    await chrome.storage.local.set({
      engine: 'ark', provider: 'openai', openaiKey: 'sk-openai-existing',
      licenseKey: 'old-license', licenseCheck: { valid: true },
    });
    await m.migrateLegacySettings();
    const retained = await chrome.storage.local.get(['engine', 'openaiKey', 'licenseKey', 'licenseCheck']);
    await chrome.storage.local.set({ engine: 'ark' });
    await chrome.storage.local.remove(['anthropicKey', 'openaiKey', 'geminiKey', 'otherKey']);
    await m.migrateLegacySettings();
    const withoutProviderKey = await chrome.storage.local.get(['engine', 'licenseKey', 'licenseCheck']);
    return { retained, withoutProviderKey };
  });
  check('legacy licensed mode keeps an existing provider key and removes license data',
    legacyMode.retained.engine === 'own' && legacyMode.retained.openaiKey === 'sk-openai-existing'
      && legacyMode.retained.licenseKey === undefined && legacyMode.retained.licenseCheck === undefined);
  check('legacy licensed mode falls back to Free when no provider key exists',
    legacyMode.withoutProviderKey.engine === 'free' && legacyMode.withoutProviderKey.licenseKey === undefined
      && legacyMode.withoutProviderKey.licenseCheck === undefined);
  const lifecycle = await panel2.evaluate(async () => {
    const m = await import('./lib/shared.js');
    const key = 'https://www.linkedin.com/in/tracker-lifecycle/';
    await m.upsertContact(key, { name: 'Tracker Lifecycle', company: 'Swiggy', email: 'person@example.test', status: 'drafted' });
    await m.setContactStatus(key, 'sent');
    const sentAt = (await m.getContact(key)).sentAt;
    await m.setContactStatus(key, 'replied');
    const replied = await m.getContact(key);
    const emailMatch = m.contactForPerson({ email: ' PERSON@example.test ' }, await m.getContacts());
    const possibleMatch = m.possibleContactMatch({ name: 'Tracker Lifecycle', company: 'swiggy' }, await m.getContacts());
    const differentCompany = m.possibleContactMatch({ name: 'Tracker Lifecycle', company: 'Razorpay' }, await m.getContacts());
    await m.setContactStatus(key, 'sent');
    const resent = await m.getContact(key);
    await m.setContactStatus(key, 'drafted');
    const drafted = await m.getContact(key);
    await m.deleteContact(key);
    return { sentAt, replied, resent, emailMatch: emailMatch?.id === key, possibleMatch: possibleMatch?.id === key, differentCompany: Boolean(differentCompany), drafted };
  });
  check('tracker status transitions preserve the sent date and clear it when reset to Drafted',
    lifecycle.sentAt > 0 && lifecycle.replied.status === 'replied' && lifecycle.replied.sentAt === lifecycle.sentAt
      && lifecycle.replied.repliedAt > 0 && lifecycle.drafted.status === 'drafted'
      && lifecycle.drafted.sentAt === undefined && lifecycle.drafted.repliedAt === undefined);
  check('a new send resets the follow-up date and clears an earlier reply date',
    lifecycle.resent.status === 'sent' && lifecycle.resent.sentAt >= lifecycle.replied.sentAt
      && lifecycle.resent.repliedAt === undefined);
  check('people are matched across records by exact email identity', lifecycle.emailMatch);
  check('name and company matches are flagged only as possible duplicates', lifecycle.possibleMatch && !lifecycle.differentCompany);

  section('Web-wide opportunity discovery and job tracking');
  await sw.evaluate(async () => chrome.storage.local.set({
    userName: 'Aarav Shah',
    userBio: 'I build RAG systems with Python.',
    applicationProfile: { skills: 'Python, RAG', experience: 'Built machine learning systems' },
    targets: { roles: 'Machine Learning Engineer', industries: 'AI startups', where: 'Santa Clara', when: 'Summer 2027', people: [] },
    opportunities: [],
    opportunitySearches: [],
  }));
  const jobPage = await ctx.newPage();
  await jobPage.goto('https://www.linkedin.com/jobs/view/123');
  const jobTabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://www.linkedin.com/jobs/*' })).at(-1).id);
  const jobsPanel = await openPanel(ctx, extId, jobTabId);
  await jobsPanel.click('#tabbtn-opportunities');
  check('job search form inherits role, company and location preferences',
    await jobsPanel.inputValue('#opportunity-roles') === 'Machine Learning Engineer'
      && await jobsPanel.inputValue('#opportunity-companies') === 'AI startups'
      && await jobsPanel.inputValue('#opportunity-location') === 'Santa Clara');
  await jobsPanel.click('#save-opportunity-search');
  await jobsPanel.waitForFunction(async () => (await chrome.storage.local.get('opportunitySearches')).opportunitySearches.length === 1);
  check('saved searches stay in local browser storage', await jobsPanel.locator('#opportunity-search-list').textContent().then(text => text.includes('Machine Learning Engineer')));
  await jobsPanel.click('#read-job-posting');
  await jobsPanel.waitForFunction(() => document.getElementById('job-read-status').textContent.includes('Listing read'), null, { timeout: 5000 });
  check('user-triggered listing read extracts public structured job data for review',
    await jobsPanel.inputValue('#job-title') === 'Machine Learning Engineer Intern'
      && await jobsPanel.inputValue('#job-company') === 'NVIDIA'
      && await jobsPanel.inputValue('#job-location') === 'Santa Clara, California, United States');
  await jobsPanel.click('#save-opportunity');
  await jobsPanel.waitForFunction(async () => (await chrome.storage.local.get('opportunities')).opportunities.length === 1);
  const savedListing = await jobsPanel.evaluate(async () => (await chrome.storage.local.get('opportunities')).opportunities[0]);
  check('saving a structured listing preserves employment type and posting date',
    savedListing.employmentType === 'INTERN' && savedListing.datePosted === '2026-11-01');
  check('saved listing has local profile-fit evidence and a source link',
    (await jobsPanel.locator('.opportunity-item').textContent()).includes('Python')
      && (await jobsPanel.locator('.opportunity-item').textContent()).includes('Source'));
  await jobsPanel.locator('.opportunity-email summary').click();
  await jobsPanel.fill('.opportunity-email input', 'Riya Sharma');
  await jobsPanel.click('.opportunity-email button');
  await jobsPanel.waitForFunction(async () => (await chrome.storage.local.get('opportunities')).opportunities[0]?.emailDraft.includes('Subject: Interest in'));
  const draft = await jobsPanel.inputValue('.opportunity-email textarea');
  check('cold email draft uses the reviewed role and user profile without guessing a contact',
    draft.includes('Hello Riya Sharma,') && draft.includes('NVIDIA') && draft.includes('RAG systems'));
  await jobsPanel.locator('.opportunity-item select').selectOption('applied');
  await jobsPanel.waitForFunction(async () => (await chrome.storage.local.get('opportunities')).opportunities[0]?.status === 'applied');
  check('application status persists in the opportunity record',
    (await jobsPanel.locator('.opportunity-item select').inputValue()) === 'applied');
  await jobsPanel.locator('#opportunity-list').scrollIntoViewIfNeeded();
  await shot(jobsPanel, 'jobs-opportunities-400');
  await jobsPanel.setViewportSize({ width: 320, height: 900 });
  await shot(jobsPanel, 'jobs-opportunities-320');
  const narrowOverflow = await jobsPanel.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  check('Jobs panel fits a narrow 320px side-panel viewport without horizontal overflow', !narrowOverflow);
  await jobsPanel.setViewportSize({ width: 400, height: 900 });
  await jobsPanel.click('#tabbtn-tracker');
  check('the Tracker combines saved applications with outreach contacts',
    await jobsPanel.locator('#application-tracker-list').textContent().then(text => text.includes('NVIDIA'))
      && await jobsPanel.locator('#application-tracker-list select').inputValue() === 'applied');
  await jobsPanel.click('#tabbtn-opportunities');
  await jobsPanel.getByRole('button', { name: 'Find people at company' }).click();
  await jobPage.waitForURL(/search\/results\/people.*NVIDIA/i, { timeout: 5000 });
  check('company contact discovery opens a reachable LinkedIn people search',
    jobPage.url().includes('NVIDIA') && jobPage.url().includes('network='));
} catch (err) {
  console.error('\nTest run crashed:', err);
  results.push({ name: 'run completed', ok: false });
} finally {
  await ctx.close();
}

// The Gmail watcher needs the optional mail.google.com permission, which only a click on Chrome's "Allow" grants.
// Playwright can't click that prompt, so this part runs on a copy whose manifest already lists it.
{
  const extCopy = fs.mkdtempSync(path.join(os.tmpdir(), 'outreach-ext-'));
  fs.cpSync(EXT, extCopy, { recursive: true });
  const mf = JSON.parse(fs.readFileSync(path.join(extCopy, 'manifest.json'), 'utf8'));
  mf.host_permissions.push('https://mail.google.com/*', 'https://community.example.test/*');
  fs.writeFileSync(path.join(extCopy, 'manifest.json'), JSON.stringify(mf, null, 2));
  const ctx2 = await launch(extCopy);
  try {
    await setupRoutes(ctx2);
    let [sw2] = ctx2.serviceWorkers();
    if (!sw2) sw2 = await ctx2.waitForEvent('serviceworker', { timeout: 10_000 });
    const id2 = sw2.url().split('/')[2];
    section('Cross-site form assistance');
    const communityPage = await ctx2.newPage();
    await communityPage.goto('https://community.example.test/register');
    const communityTabId = await sw2.evaluate(async () => (await chrome.tabs.query({ url: 'https://community.example.test/*' })).at(-1).id);
    await sw2.evaluate(async () => chrome.storage.local.set({
      userName: 'Aarav Shah',
      applicationProfile: {
        email: 'aarav@example.test', employer: 'Swiggy', school: 'University of Manchester',
        skills: 'SQL, Python, Tableau', experience: 'Product analytics and data modeling',
      },
    }));
    const formsPanel = await openPanel(ctx2, id2, communityTabId);
    await formsPanel.click('#tabbtn-forms');
    await formsPanel.click('#scan-form-btn');
    await formsPanel.waitForFunction(() => document.getElementById('form-status').textContent.includes('7 fields matched'), null, { timeout: 5000 });
    check('a non-career site scan maps saved details in standard, associated, and role=form controls',
      (await formsPanel.locator('.form-field-row:not(.unmapped)').count()) === 7);
    check('custom and sensitive answers are left unmapped',
      (await formsPanel.locator('.form-field-row.unmapped').count()) >= 2);
    check('reference email is not mapped to the user\'s own email',
      await formsPanel.locator('.form-field-row', { hasText: 'Reference email' }).locator('input').isDisabled());
    check('populated fields are not selected for overwrite by default',
      !(await formsPanel.locator('.form-field-row', { hasText: 'Current employer' }).locator('input').isChecked()));
    await shot(formsPanel, 'forms-review');
    await formsPanel.locator('.form-field-row', { hasText: 'Current employer' }).locator('input').check();
    await formsPanel.click('#fill-form-btn');
    await formsPanel.waitForFunction(() => document.getElementById('form-status').textContent.includes('Filled 7 fields'), null, { timeout: 5000 });
    check('profile details fill after review; custom answers stay blank and the form is not submitted',
      await communityPage.locator('input[name="first_name"]').inputValue() === 'Aarav'
        && await communityPage.locator('input[name="last_name"]').inputValue() === 'Shah'
        && await communityPage.locator('input[name="email"]').inputValue() === 'aarav@example.test'
        && await communityPage.locator('input[name="reference_email"]').inputValue() === ''
        && await communityPage.locator('input[name="school"]').inputValue() === 'University of Manchester'
        && await communityPage.locator('input[name="current_employer"]').inputValue() === 'Swiggy'
        && await communityPage.locator('#shadow-host').evaluate(el => el.shadowRoot.querySelector('input').value) === 'SQL, Python, Tableau'
        && await communityPage.locator('[contenteditable="true"]').textContent() === 'Product analytics and data modeling'
        && await communityPage.locator('textarea[name="message"]').inputValue() === ''
        && await communityPage.locator('input[name="national_insurance_number"]').inputValue() === ''
        && await communityPage.locator('input[name="company_name"]').inputValue() === ''
        && await communityPage.locator('input[name="years_of_experience"]').inputValue() === ''
        && await communityPage.locator('#community-form').evaluate(form => !form.dataset.submitted));
    await shot(formsPanel, 'forms-filled');
    await communityPage.goto('https://community.example.test/another-page');
    await formsPanel.waitForFunction(() => document.getElementById('fill-form-btn').hidden, null, { timeout: 5000 });
    check('a scan is invalidated after its tab navigates, preventing stale fills', (await formsPanel.textContent('#form-status')).includes('page changed'));
    section('Gmail: the tracker updates itself when the email is sent');
    const KEY = 'https://www.linkedin.com/in/tom-becker-9f8e7d/';
    await sw2.evaluate(async k => chrome.storage.local.set({ contacts: [{ id: k, profileUrl: k, name: 'Tom Becker', status: 'drafted', sentAt: 1, repliedAt: 1, message: 'Subject: Hi\n\nHello Sir,\nBody', pendingSend: 'gmail', createdAt: Date.now(), history: [] }] }), KEY);
    const extPage = await ctx2.newPage();
    await extPage.goto(`chrome-extension://${id2}/sidepanel.html`);
    const contact = () => extPage.evaluate(async k => (await chrome.storage.local.get('contacts')).contacts.find(c => c.id === k), KEY);
    const gmailPage = async () => {
      const pg = await ctx2.newPage();
      await pg.goto('https://mail.google.com/mail/?view=cm&fs=1&su=Hi');
      const tabId = await sw2.evaluate(async () => (await chrome.tabs.query({ url: 'https://mail.google.com/*' })).at(-1).id);
      return { pg, tabId };
    };
    const notice = (pg, text) => pg.evaluate(t => { const d = document.createElement('div'); d.setAttribute('role', 'alert'); d.textContent = t; document.body.append(d); }, text);
    // A Gmail tab the extension did not open is never watched.
    const other = await gmailPage();
    await notice(other.pg, 'Message sent');
    await sleep(1200);
    check('a Gmail tab the extension did not open is left alone', (await contact()).status === 'drafted');
    // The tab "Open in Gmail" opened: Gmail's "Message sent" marks the person as sent.
    const g = await gmailPage();
    const w = await extPage.evaluate(([tabId, key]) => chrome.runtime.sendMessage({ type: 'WATCH_GMAIL', tabId, key }), [g.tabId, KEY]);
    check('the extension watches the Gmail tab it opened', w.ok && w.watching);
    await notice(g.pg, 'Message sent');
    for (let i = 0; i < 20 && (await contact()).status !== 'sent'; i++) await sleep(150);
    const sent = await contact();
    check('Gmail\'s "Message sent" marks them as sent in the tracker', sent.status === 'sent' && sent.sentAt > 0 && sent.pendingSend === false && sent.history[0]?.kind === 'sent-gmail');
    await notice(g.pg, 'Sending undone.');
    for (let i = 0; i < 20 && (await contact()).status !== 'drafted'; i++) await sleep(150);
    const undone = await contact();
    check('"Undo" in Gmail puts them back to Drafted and clears stale dates',
      undone.status === 'drafted' && undone.sentAt === undefined && undone.repliedAt === undefined);
  } catch (err) {
    console.error('\nGmail test crashed:', err);
    results.push({ name: 'gmail run completed', ok: false });
  } finally {
    await ctx2.close();
    fs.rmSync(extCopy, { recursive: true, force: true });
  }
}

const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${path.relative(ROOT, SHOTS)}/`);
process.exit(failed.length ? 1 : 0);
