import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const DEV = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DEV, '..');
const SOURCE = path.join(DEV, 'test', 'screenshots');
const MEDIA = path.join(ROOT, 'docs', 'media');
const SELECTED = path.join(MEDIA, 'screenshots');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'conectere-demo-'));

const slides = [
  {
    image: '03-quick-result.png', chapter: 'WELCOME', title: 'A calmer career workflow',
    body: 'Conectere brings outreach, job discovery, applications, and form assistance into one local-first browser extension.',
    points: ['Review every message before it leaves the browser', 'No Conectere account or backend', 'Free mode works without an AI key'],
  },
  {
    image: '01-free-mode.png', chapter: '01 · COMPOSE', title: 'Start writing without an API key',
    body: 'Free mode uses the profile, your pitch, and the ask you provide to make a useful first draft.',
    points: ['Choose networking, referral, coffee chat, or follow-up', 'Set tone, note/message/email format, and your ask', 'Tune target roles and industries once in Settings'],
  },
  {
    image: '03-quick-result.png', chapter: '02 · PROFILE CONTEXT', title: 'See the context behind a draft',
    body: 'The profile reader groups roles, dates, companies, education, and location, then shows what it found.',
    points: ['Open “What I read” to inspect the extracted fields', 'Use the visible page text as grounding when a field is missed', 'Your notes and drafts follow the person as you browse'],
  },
  {
    image: '02-resume-review.png', chapter: '03 · FIRST-RUN RESUME IMPORT', title: 'Upload once, review a ready profile',
    body: 'Conectere reads selectable text in your PDF on this device, then maps profile facts into a review list.',
    points: ['Save name, contact details, skills, and education with one click', 'The local import sends no resume data to a provider', 'Optional AI refinement is a separate, explicit action'],
  },
  {
    image: '03-quick-result.png', chapter: '04 · WRITING CONTROLS', title: 'Make the message yours',
    body: 'Pick a greeting, tone, format, message type, and a specific ask. Add approved links when they help.',
    points: ['Peers and senior people get different greetings', 'Cold emails include a subject and reviewed contact details', 'Quick edits: shorter, warmer, or more direct'],
  },
  {
    image: '14-peer-first-name.png', chapter: '05 · MESSAGE QUALITY', title: 'Write to the person, not a template',
    body: 'Drafts start with a person-specific hook, connect it to your experience, and finish with a clear ask.',
    points: ['A local check catches common weak openers', 'One rewrite is requested only when the draft needs it', 'No message is sent automatically'],
  },
  {
    image: '08-research-result.png', chapter: '06 · RESEARCH', title: 'Choose sourced research hooks',
    body: 'Research can find recent public information and show it with sources before a draft uses it.',
    points: ['Toggle research on only when you want it', 'Select which hooks to include', 'Rewriting with new selections sends only those hooks'],
  },
  {
    image: '04-over-limit-detected.png', chapter: '07 · LINKEDIN INSERTION', title: 'Respect the account’s note limit',
    body: 'Conectere reads LinkedIn’s visible note counter, warns when a draft is long, and can shorten it to fit.',
    points: ['Insert targets the open LinkedIn composer', 'The full over-limit draft is never inserted and cut off', 'You still review and send the note yourself'],
  },
  {
    image: '06-after-shorter-and-sent.png', chapter: '08 · REVIEW AND EDIT', title: 'Keep control of every send',
    body: 'Edit the draft, use quick refinements, insert it into LinkedIn, then choose whether to mark it sent.',
    points: ['Insert fills a composer; it does not click Send', 'Follow-up reminders use the status you confirm', 'Connection notes and messages have separate formats'],
  },
  {
    image: '16-people-suggestions.png', chapter: '09 · PEOPLE', title: 'Find people who hire',
    body: 'Scan LinkedIn people pages and rank likely recruiters, HR, hiring managers, founders, and engineers.',
    points: ['Set search scope: connections, 1st + 2nd, or everyone', 'Filter to people you can message without an invite', 'Ranking uses your saved role and industry targets'],
  },
  {
    image: '17-review-queue.png', chapter: '10 · BATCH DRAFTS', title: 'Draft in batches, review one by one',
    body: 'Select suggested people and create headline-based drafts without opening their profiles or sending messages.',
    points: ['Review each person and draft in a queue', 'Open a profile to rewrite from fuller context', 'Previously contacted people are matched or flagged'],
  },
  {
    image: '19-find-people-who-hire.png', chapter: '11 · SEARCH AND SCAN', title: 'Search, scan, and load carefully',
    body: 'Build LinkedIn searches from your targets, scan results, page through, or gently load more from a list.',
    points: ['Browse your connections without clicking profiles', 'Load-more pacing and daily limits reduce bursts', 'People from followers and company pages join the same list'],
  },
  {
    image: '20b-import-connections.png', chapter: '12 · CONNECTIONS', title: 'Rank your exported connections locally',
    body: 'Import LinkedIn’s Connections.csv to find people already in your network and draft for them without scraping.',
    points: ['Name and profile URL are required', 'Company and position improve ranking', 'Your list stays in browser storage'],
  },
  {
    image: '10-tracker.png', chapter: '13 · TRACKER', title: 'Track outreach and follow-ups',
    body: 'Keep up to 200 contacts with Drafted, Sent, and Replied statuses, a reply rate, and due reminders.',
    points: ['Open a saved draft from the tracker', 'Write a follow-up using the earlier message', 'Export contacts as CSV'],
  },
  {
    image: '10-tracker.png', chapter: '14 · EMAIL FOLLOW-THROUGH', title: 'Know when Gmail says it was sent',
    body: 'With optional Gmail access, a read-only watcher observes the “Message sent” notice in the tab Conectere opened.',
    points: ['It reads no email content', 'Undo in Gmail returns the contact to Drafted', 'Without the watcher, mark the status yourself'],
  },
  {
    image: 'jobs-opportunities-400.png', chapter: '15 · JOB DISCOVERY', title: 'Search roles and save public listings',
    body: 'Open searches at their original sources, then read a page’s public JobPosting data or enter a role manually.',
    points: ['Saved searches can be rerun by you', 'Fit evidence is computed locally from your profile', 'Track Saved, Applied, Interviewing, Offer, or Rejected'],
  },
  {
    image: '15-cold-email.png', chapter: '16 · APPLICATION OUTREACH', title: 'Prepare a role-specific cold email',
    body: 'Use the listing and approved profile details to create an editable email draft without guessing a contact address.',
    points: ['Save the draft with the application', 'Open a filled Gmail compose window for review', 'Download the resume separately if you want to attach it'],
  },
  {
    image: 'forms-review.png', chapter: '17 · FORMS', title: 'Review mapped application fields',
    body: 'After granting access to one HTTPS site, scan labelled fields and choose which saved details to fill.',
    points: ['Existing values are not selected by default', 'Sensitive and custom questions stay unmapped', 'Open shadow roots are supported; closed roots and frames may not be'],
  },
  {
    image: 'forms-filled.png', chapter: '18 · USER-REVIEWED FILLING', title: 'Fill selected fields, never submit',
    body: 'Conectere fills only the fields you selected and leaves the form open for you to review.',
    points: ['Reference and emergency-contact fields stay blank', 'The extension does not submit applications', 'Rescan after the page changes'],
  },
  {
    image: '02-settings-own-key.png', chapter: '19 · SETTINGS', title: 'Choose your writing setup',
    body: 'Use no-key templates or configure a provider you trust: Claude, OpenAI, Gemini, or an OpenAI-compatible endpoint.',
    points: ['API keys stay in chrome.storage.local; provider requests go directly from your browser', 'Set your profile, targets, links, greeting, note limit, and follow-up timing', 'Switch themes, use keyboard shortcuts, or clear your local data from Settings'],
  },
  {
    image: '12-gemini-fallback.png', chapter: '20 · PROVIDER RESILIENCE', title: 'Keep provider failures understandable',
    body: 'Provider adapters report readable errors and handle supported fallbacks, such as Gemini model overload.',
    points: ['Research is optional and can fall back to profile-only', 'The custom endpoint requires HTTPS except localhost', 'No Conectere backend, account, or analytics service'],
  },
  {
    image: '01-first-run-settings.png', chapter: '21 · LOCAL-FIRST BY DESIGN', title: 'Your browser, your review, your decisions',
    body: 'The side panel and service worker coordinate local workflows; permissioned content scripts read or fill page content when you ask.',
    points: ['Local storage holds settings, tracker, and saved jobs; drafts survive panel reopen', 'Site access is requested for the workflow you start', 'You send messages and submit applications yourself'],
  },
];

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function concatQuote(file) {
  return `'${file.replaceAll("'", "'\\''")}'`;
}

function writeConcatList(file, images, duration) {
  const rows = [];
  for (const image of images) rows.push(`file ${concatQuote(image)}`, `duration ${duration}`);
  rows.push(`file ${concatQuote(images.at(-1))}`);
  fs.writeFileSync(file, `${rows.join('\n')}\n`);
}

function makeSlideHtml(record, index, logo64, screenshot64) {
  const points = record.points.map(point => `<li>${escapeHtml(point)}</li>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}html,body{margin:0;width:1600px;height:1000px;overflow:hidden}
    body{background:#f3ecd9;color:#25271f;font-family:Arial,Helvetica,sans-serif}
    .page{height:100%;padding:34px 70px 28px;display:grid;grid-template-rows:56px 1fr 44px;gap:18px}
    header{display:flex;align-items:center;gap:14px;border-bottom:1px solid #c9bea3;padding-bottom:12px}
    header img{width:38px;height:38px}header strong{font-family:Georgia,serif;font-size:27px;font-style:italic}
    header span{margin-left:auto;color:#51704f;font-size:15px;font-weight:bold;letter-spacing:2px}
    main{display:grid;grid-template-columns:430px 1fr;gap:84px;align-items:center}
    .screen{height:870px;display:flex;align-items:center;justify-content:center;background:#fffaf0;border:1px solid #c9bea3;border-radius:18px;box-shadow:0 12px 30px #41362018;overflow:hidden}
    .screen img{width:400px;height:900px;object-fit:contain;transform:scale(.96)}
    .copy{padding-right:38px}.chapter{color:#557650;font-size:16px;font-weight:bold;letter-spacing:2px;text-transform:uppercase}
    h1{font-family:Georgia,serif;font-size:49px;line-height:1.07;letter-spacing:-1px;margin:22px 0 22px;max-width:900px}
    .body{font-size:25px;line-height:1.42;color:#45473e;max-width:900px;margin:0 0 28px}
    ul{margin:0;padding:0;list-style:none;display:grid;gap:14px;max-width:900px}
    li{font-size:21px;line-height:1.35;display:flex;gap:12px;align-items:flex-start;color:#35382f}
    li:before{content:"";width:10px;height:10px;border-radius:50%;background:#507448;margin-top:9px;flex:none}
    footer{display:flex;align-items:center;gap:15px;color:#737464;font-size:14px}
    .track{height:4px;flex:1;background:#d8cfb8;border-radius:4px;overflow:hidden}
    .fill{height:100%;width:${((index + 1) / slides.length * 100).toFixed(2)}%;background:#4e7346}
    </style></head><body><div class="page">
      <header><img src="data:image/svg+xml;base64,${logo64}" alt=""><strong>Conectere</strong><span>CAREER WORKFLOW EXTENSION</span></header>
      <main><div class="screen"><img src="data:image/png;base64,${screenshot64}" alt=""></div><section class="copy">
        <div class="chapter">${escapeHtml(record.chapter)}</div><h1>${escapeHtml(record.title)}</h1>
        <p class="body">${escapeHtml(record.body)}</p><ul>${points}</ul>
      </section></main>
      <footer><span>FULL FEATURE TOUR · LOCAL FIXTURES</span><div class="track"><div class="fill"></div></div><span>${String(index + 1).padStart(2, '0')} / ${slides.length}</span></footer>
    </div></body></html>`;
}

async function main() {
  fs.mkdirSync(SELECTED, { recursive: true });
  const missing = slides.map(slide => slide.image).filter((file, index) => !fs.existsSync(path.join(SOURCE, file)));
  if (missing.length) throw new Error(`Run the end-to-end suite first; missing screenshots: ${missing.join(', ')}`);

  const selectedCopies = [
    ['03-quick-result.png', 'profile-and-draft.png'],
    ['08-research-result.png', 'research-sources.png'],
    ['16-people-suggestions.png', 'people-suggestions.png'],
    ['jobs-opportunities-400.png', 'jobs-and-fit.png'],
    ['forms-review.png', 'form-review.png'],
    ['02-resume-review.png', 'resume-review.png'],
  ];
  for (const [source, target] of selectedCopies) {
    fs.copyFileSync(path.join(SOURCE, source), path.join(SELECTED, target));
  }

  const logo64 = fs.readFileSync(path.join(ROOT, 'extension', 'icons', 'conectere-mark.svg')).toString('base64');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
    const rendered = [];
    for (let i = 0; i < slides.length; i++) {
      const record = slides[i];
      const screenshot64 = fs.readFileSync(path.join(SOURCE, record.image)).toString('base64');
      await page.setContent(makeSlideHtml(record, i, logo64, screenshot64), { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      const frame = path.join(TMP, `slide-${String(i).padStart(2, '0')}.png`);
      await page.screenshot({ path: frame });
      rendered.push(frame);
    }
    fs.copyFileSync(rendered[0], path.join(MEDIA, 'demo-poster.png'));

    const videoList = path.join(TMP, 'video.txt');
    writeConcatList(videoList, rendered, 6);
    execFileSync('ffmpeg', [
      '-y', '-f', 'concat', '-safe', '0', '-i', videoList, '-t', String(rendered.length * 6),
      '-vf', 'fps=24,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '24',
      '-movflags', '+faststart', path.join(MEDIA, 'conectere-demo.mp4'),
    ], { stdio: 'ignore' });
  } finally {
    await browser.close();
  }

  const gifSets = [
    ['compose-research.gif', ['01-free-mode.png', '03-quick-result.png', '08-research-result.png', '05-linkedin-note-inserted.png', '15-cold-email.png']],
    ['people-tracker.gif', ['16-people-suggestions.png', '17-review-queue.png', '19-find-people-who-hire.png', '19b-my-connections.png', '20b-import-connections.png', '10-tracker.png']],
    ['jobs-forms.gif', ['jobs-opportunities-400.png', 'forms-review.png', 'forms-filled.png', '15-cold-email.png']],
  ];
  for (const [target, sources] of gifSets) {
    const list = path.join(TMP, `${target}.txt`);
    writeConcatList(list, sources.map(file => path.join(SOURCE, file)), 1.5);
    execFileSync('ffmpeg', [
      '-y', '-f', 'concat', '-safe', '0', '-i', list,
      '-filter_complex', '[0:v]fps=1,scale=400:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer[v]',
      '-map', '[v]', '-loop', '0', path.join(MEDIA, target),
    ], { stdio: 'ignore' });
  }

  console.log(`Created ${slides.length}-chapter tour and 3 feature GIFs in ${path.relative(ROOT, MEDIA)}.`);
}

try {
  await main();
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
