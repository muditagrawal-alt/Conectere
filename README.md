<p align="center">
  <img src="extension/icons/conectere-mark.svg" width="72" alt="Conectere logo" />
</p>

# Conectere

[![CI](https://github.com/muditagrawal-alt/Conectere/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/muditagrawal-alt/Conectere/actions/workflows/test.yml)

## About

Conectere is an open-source, local-first career workflow extension for Chromium browsers. It brings together
source-linked job discovery, locally scored opportunities, a lightweight application tracker, LinkedIn outreach
drafts, and user-reviewed form assistance. Core discovery, matching, tracking, and templates work without an AI key.
AI writing is optional and uses a provider key configured by the user; requests go directly from the browser to the
selected provider, not through a Conectere server.

Conectere is designed to assist—not act on—a user's behalf: it does not submit job applications or send LinkedIn
messages. Users review and complete those actions themselves. The project is MIT-licensed; see [LICENSE](LICENSE).

## Product tour

[![Watch the full Conectere feature tour](docs/media/demo-poster.png)](docs/media/conectere-demo.mp4)

The 2:12 walkthrough covers every feature area in the product: free and AI-assisted writing, profile reading, resume
extraction, sourced research, LinkedIn insertion and note limits, People search and batch drafts, connection imports,
outreach and application tracking, Gmail follow-through, job discovery and fit evidence, reviewed form assistance,
provider settings, accessibility preferences, and local-first data handling. It uses synthetic fixture data.

<details>
<summary>All 22 video chapters</summary>

| Time | Chapter | Time | Chapter |
| --- | --- | --- | --- |
| 00:00 | Welcome and product overview | 01:06 | Search, scan, and load carefully |
| 00:06 | Compose in Free mode | 01:12 | Import LinkedIn connections |
| 00:12 | Read profile context | 01:18 | Outreach tracker and follow-ups |
| 00:18 | First-run local resume import | 01:24 | Gmail send-status tracking |
| 00:24 | Writing controls and links | 01:30 | Job discovery and fit |
| 00:30 | Message quality and greetings | 01:36 | Application cold email |
| 00:36 | Sourced research hooks | 01:42 | Review form fields |
| 00:42 | LinkedIn insertion and note limits | 01:48 | Fill selected fields, never submit |
| 00:48 | Review, edit, and confirm sends | 01:54 | Settings, privacy, and accessibility |
| 00:54 | Find people who hire | 02:00 | Provider resilience |
| 01:00 | Batch drafts and review queue | 02:06 | Local-first architecture |

</details>

| Compose and research | People and tracker | Jobs and forms |
| --- | --- | --- |
| ![Compose and research demo](docs/media/compose-research.gif) | ![People and tracker demo](docs/media/people-tracker.gif) | ![Jobs and forms demo](docs/media/jobs-forms.gif) |

Selected screens:

<p align="center">
  <img src="docs/media/screenshots/profile-and-draft.png" width="32%" alt="Reviewed LinkedIn profile and drafted message" />
  <img src="docs/media/screenshots/research-sources.png" width="32%" alt="Research hooks with sources" />
  <img src="docs/media/screenshots/people-suggestions.png" width="32%" alt="Ranked people suggestions" />
</p>
<p align="center">
  <img src="docs/media/screenshots/jobs-and-fit.png" width="32%" alt="Saved job with local fit evidence" />
  <img src="docs/media/screenshots/resume-review.png" width="32%" alt="Review selected resume facts before saving" />
  <img src="docs/media/screenshots/form-review.png" width="32%" alt="Review mapped application form fields" />
</p>

## Repository layout

```text
extension/    Installable Manifest V3 browser extension
dev/          Development tooling, fixtures, and automated tests (not shipped)
.github/      Continuous integration and tagged-release workflows
```

## Quick start from source

For local development or a source checkout:

1. Open `chrome://extensions` and enable **Developer mode**.
2. Select **Load unpacked** and choose the repository's `extension/` directory.
3. Open a LinkedIn profile or an HTTPS page with a form, then open Conectere from the toolbar (or press **Alt+Shift+O**).
4. Start in **Free mode**. To enable AI-written outreach, open **Settings → Your API key** and configure Claude,
   OpenAI, Gemini, or **Other** (an OpenAI-compatible endpoint, model, and key).
5. To scan or fill a form, choose **Forms → Scan this page**, grant access to that site's origin, review the mapped
   fields, then explicitly fill the selected fields. Conectere does not submit the form.

> **Keys.** API keys are stored only in `chrome.storage.local` and sent directly from the browser to the provider the user
> selected. Gemini's free tier may use submitted content to improve Google's products; avoid sending sensitive data
> through that tier.

## Install a GitHub release

Download the latest ZIP from [GitHub Releases](https://github.com/muditagrawal-alt/Conectere/releases/latest) and
extract it. In `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the extracted
directory that contains `manifest.json` (the release archive has the extension files at its root).

GitHub-only distribution is free, but it is a manual install: enable Developer mode, and install updates by
downloading and loading the new release yourself. Chrome does not install or auto-update extensions directly from
GitHub Releases for regular users. Browser or organization policies may also block unpacked extensions. Releases are
created automatically when a `vX.Y.Z` tag matches the version in `extension/manifest.json`; each release runs the
test suites and attaches a ZIP with `manifest.json` at its root and a SHA-256 checksum. Until a release is published,
use the source-install instructions above.

See the [privacy notice](PRIVACY.md) for what stays local and what is sent to selected providers.

## Architecture

```mermaid
flowchart LR
  User[User action] --> Panel[Side panel UI]
  Panel --> Worker[MV3 service worker]
  Worker --> Local[(chrome.storage.local<br/>settings, tracker, jobs)]
  Worker --> Session[(chrome.storage.session<br/>active job state)]
  Panel --> Resume[Selectable PDF parser<br/>local profile review]
  Resume --> Local
  Panel --> Content[Permissioned content scripts]
  Content --> LinkedIn[LinkedIn pages]
  Content --> Forms[User-approved HTTPS forms]
  Panel --> Listings[Job pages and public JobPosting data]
  Worker --> Providers[Selected AI provider<br/>optional, direct from browser]
  Panel --> Search[External job/search sites<br/>opened by the user]
```

The side panel owns presentation and user interaction. The service worker coordinates background jobs, provider
requests, persistence, and toolbar reminders. Content scripts read supported LinkedIn page content and perform
user-triggered insertion or form operations. Job listings and profile matching are evaluated locally; provider calls
are optional and are made directly from the browser. There is no Conectere backend, account system, telemetry, or
analytics service.

| Component | Responsibility |
| --- | --- |
| `extension/sidepanel.html`, `sidepanel.css`, `sidepanel.js` | Side-panel interface, settings, job and contact workflows |
| `extension/background.js` | Service-worker message router, background jobs, migrations, and toolbar badge |
| `extension/content_script.js` | LinkedIn profile/list reading and user-triggered message insertion |
| `extension/opportunity_assist.js` | User-triggered structured job-listing reader on a permissioned HTTPS page |
| `extension/lib/shared.js` | Settings, local storage helpers, matching, and contact tracking |
| `extension/lib/draft-matching.js` | Safe same-tab carry-over and corroborated list-draft matching |
| `extension/lib/opportunities.js` | Job search URLs, structured listing extraction, local fit evidence, and job storage |
| `extension/lib/pdftext.js`, `extension/lib/resume-import.js` | Local selectable-PDF text parsing and reviewed resume-profile extraction |
| `extension/lib/engine.js` and `extension/lib/{anthropic,openai,gemini,other,template}.js` | Provider adapters and no-key template engine |
| `extension/lib/pdflinks.js` | Local extraction of links embedded in a resume PDF |

### Technology stack

- Chrome/Chromium Manifest V3 with a module-based JavaScript service worker and side panel
- Vanilla JavaScript ES modules, HTML, and CSS; no application framework or extension build step
- Browser extension storage, temporary access to the current tab for user-triggered reads, and opt-in site permissions; no project-owned backend
- Direct `fetch` integrations for OpenAI, Gemini, and OpenAI-compatible APIs; vendored Anthropic SDK
- Node.js development scripts, Playwright, and Chromium for automated browser testing
- esbuild only for regenerating the pinned, vendored Anthropic SDK bundle

## Product workflows

**1. Free mode that's worth using.** No key needed. It writes from the person's profile: something specific first
(a school you share, a recent post, their role), one line about you from your pitch, and an ask that fits them (a direct
ask when they hire for what you want, a pointer request when they don't). Seniority-based greeting, your links and the
note limit apply as in AI mode. Add a key for AI-written messages and web research.

**2. Side panel instead of popup.** The panel stays open beside LinkedIn and follows you as you browse
profiles. Every job runs in the background service worker and its state lives in `chrome.storage.session`.
Close the panel mid-research, reopen it, and the result is waiting.

**3. Messages that fit LinkedIn.**
- **Send as: Connection note / Message.** Notes have a live character counter and meter against LinkedIn's limit
  (300 Premium, 200 free), with a clear warning when over.
- **Insert into LinkedIn.** Fills the open *Add a note* box or messaging composer in one click (also copies, as a
  fallback). LinkedIn's current note box (checked live, Nov 2026) is a TipTap/ProseMirror editor inside a native
  `<dialog>` with no `role` and generated class names, so Insert recognises `<dialog open>` / `aria-modal` boxes too.
  It **reads the account's note limit** from LinkedIn's "0/200" counter (or a `maxlength`) and the "N personalized
  invitations remaining" line. A note over the limit is never pushed in to be cut off: it's shortened to fit, then
  inserted automatically, and the new limit is remembered for future notes.
- **Quick edits** (own-key mode): *Shorter*, *Warmer*, *More direct*.
- **Your ask** field (e.g. "Referral for JR-2291"). The single biggest driver of a good message. Kept per person.
- New message types: **Coffee chat** and **Follow-up**, each with its own writing guidance.

**4. Research you can steer.** "Research them first" is a single toggle (was: a mode switch plus two buttons). It shows
the hooks it found **with sources**, and you tick which ones the message should use.

**5. Tracker (replaces "Recent", which kept 5 entries).** Up to 200 people, with status *Drafted → Sent → Replied*,
reply rate, **follow-up reminders** (badge on the toolbar icon after N days), one-click *Write follow-up* that
includes the earlier message, and CSV export. Clicking a drafted person (or *Open draft*) opens their profile with the
draft waiting in Compose, ready to insert, even after the browser restarts. Existing "Recent" contacts are migrated on update. The Compose screen
warns you if you've already messaged this person. Sent and replied people are excluded from People recommendations
when their LinkedIn profile URL or email matches; a matching name and company is shown only as a possible duplicate.
- **Sent, without remembering to click.** *Open in Gmail* asks once for access to mail.google.com (an optional
  permission). With it, a tiny read-only watcher runs only in the Gmail tab the extension opened, notices Gmail's own
  "Message sent", and marks the person *Sent* (Gmail's *Undo* puts them back). It reads no email content and ignores
  every other Gmail tab. Without it, or after inserting on LinkedIn, the "Sent it?" prompt stays with the person (in
  Compose and as *Sent it? Mark sent* in the Tracker) until you confirm. Before, switching to the Gmail tab and back
  lost the prompt, so emailed people stayed *Drafted*.

**6. Writes like a student who knows who they're talking to.**
- **Peer or senior, decided quietly.** From their title and years of experience (and your stage: student, early
  career, experienced), peers get "Hi Priya," and seniors get "Hello Ma'am," or "Hello Sir,". Their first name is never
  used for seniors. Sir or Ma'am comes from the pronouns on the profile, else from how recommendations refer to them
  ("She leads hiring…"), else a separate one-word AI question about the name (cached per name). If a draft made from a
  list later meets "(She/Her)" or "(He/Him)" on the real profile, the greeting is corrected.   when nothing can tell,
  the greeting is "Hello Sir/Ma'am,", never a guess. None of this is shown in the UI; it's applied in code.
- **Notes that read like a person wrote them.** The writer works in three parts: one sentence about *them* (never their
  headline pasted in), one about you with your strongest proof point, one clear ask. A quick local check catches the
  usual failures (a headline as the opener, "Wondering if…", "I came across your profile") and sends the draft back
  for one rewrite before you see it. Good drafts are not rewritten, so they cost one AI call.
- **What you're looking for.** Compose asks once (roles, industries/companies; more in Settings: who you're reaching,
  where, when). Every message compares that with the person: a direct ask for a tech recruiter at a company in your
  target industry, a "do you hire for this, or who should I ask?" for HR at an unrelated company.
- **Your links.** GitHub, portfolio, LinkedIn and others are **read out of your resume PDF locally** (no AI call: the
  link annotations are pulled from the PDF's compressed streams). *Add my links* puts them under the message: one link
  in a connection note (only if it fits the limit), a short line in a message, all of them in an email.
- **Cold email.** *Send as: Email* writes a subject line plus body, picks up an email address from the profile if one is
  listed, and **Open in Gmail** opens a filled-in draft. Browsers don't let extensions attach files to Gmail, so
  **Download resume PDF** is one click away for dragging in (or add a resume link in Settings).

**7. Who to reach out to.** The **People** tab finds people who hire, then drafts for them.
- **Find people who hire:** one click opens a LinkedIn people search built from your Settings, e.g.
  `(recruiter OR "talent acquisition" OR HR) AND (AI OR fintech)`, and scans it when it loads. **Search in** picks who:
  **My connections** (1st degree: message them free, no invite or Premium; every recruiter or manager you know, whatever
  their industry), **1st + 2nd** (default), or **Everyone**. Free accounts get few invites a week, so connections matter.
- **Browse all my connections** opens your Connections page and scans it. It has no "Show more" button (checked live):
  10 more load each time you scroll to the bottom, so *Load more* scrolls for you, at the same pace and daily cap.
- **Only people I can message** filters any list down to people who need no invite; each row says *Message, no invite*
  or *Connection note*, and drafts for connections are written as messages. **Next page** adds the next 10. (LinkedIn returns nothing for longer Boolean queries, so searches are
  kept to that size; checked live.)
- **Scan this page** works on any list too: followers, My Network, a company's People tab. Every scan adds to one list
  until you **Clear** it.
- **Load more from this list:** LinkedIn shows followers 10 at a time behind "Show more results". The panel clicks it for
  you at a person's pace (pauses of 1.5–3 s), about 100 people per run and 500 per day, because a burst of hundreds of
  automated clicks is what gets accounts flagged.
- **All your connections at once:** import LinkedIn's own data export (Connections.csv: name and URL are required;
  company and position are optional).
  Every connection is ranked in seconds, with no automation at all. As of Nov 2026, Connections is only in the *larger
  data archive* on LinkedIn's Download my data page (desktop; it can take up to 24 hours), and the panel says so.
- **Ranking:** the people you picked in Settings (Recruiters & HR, Hiring managers incl. founders/CXOs, Founders,
  Engineers) come first, then fit with your roles and industries, so a tech recruiter at an AI startup sits above HR at a
  travel company; students rank lower. Sent/replied people with an exact LinkedIn-profile or email match are hidden;
  name-and-company matches are flagged as possible duplicates, not silently treated as the same person. Changing your
  picks re-ranks immediately.
- Tick people, press **Draft**, and a draft is written for each from their headline (no profile opened, nothing clicked
  on LinkedIn; every page load is your click). Open a person to review it, rewrite it from their full profile if you
  like, and send it yourself.

**8. "What I read from this profile", and drafts that stick.** Everything typed in Compose is kept per person,
so it survives re-renders, closing the panel, and LinkedIn swapping a member-ID link (/in/ACoAA…) for the vanity address.
 "What I read" is a collapsible list of every field the reader extracted (roles, education,
skills…), so a wrong parse is visible before the message goes out.

**9. Polish.** Light/dark theme, keyboard support (⌘/Ctrl+Enter to write, arrow keys in tabs and toggles,
visible focus rings), `aria-live` progress, readable errors with a direct link to Settings, a crisp icon set made
from Conectere's botanical mark.

**10. Cross-site form assistance.** The **Forms** tab works on any HTTPS website after you grant access for that site's
origin. It scans standard HTML controls, semantic forms, supported open shadow roots, and contenteditable text fields,
then maps clearly labelled fields to details in **Settings → About you → Application profile** (name, email, phone,
location, education, employer, title, skills, experience, and links). Existing values are not selected for overwrite
by default. Custom questions, sensitive fields, and unknown fields stay untouched. It does not use AI for form answers
and never submits applications. Closed-shadow widgets and forms inside frames may not be detected.

**11. First-run resume import.** New users can choose **Import resume** in the first-run prompt, or upload a PDF in
Settings. Conectere reads selectable PDF text locally and suggests name, contact details, education, skills, work
experience, summary, and links. Review the extracted values and save them with one click; existing details stay
protected unless you choose to replace them. The PDF stays in browser storage and is not sent to a provider during
local import. Scanned image-only PDFs need OCR and are reported clearly. Optional **Refine with AI** and **Summarize
with AI** actions send the PDF to the configured provider only when clicked; AI writing may also send it once to build
the resume summary used by that request.

**Other LLM providers.** Choose **Other** in Settings and enter an OpenAI-compatible base URL (for example,
`https://api.example.com/v1`), model name, and API key. The endpoint must support `POST /chat/completions` and
Bearer-token authentication. Conectere asks for permission to contact only that endpoint's origin when you test the
key. HTTPS is required, except for `localhost` and `127.0.0.1` local servers. This adapter sends text only; provider
specific web search and PDF upload are not supported. Treat the endpoint as trusted: prompts and profile text are
sent to it, and the provider controls retention and billing.

**12. Job and company discovery.** The **Jobs** tab opens a broad Google search, Google queries targeted at company
career/ATS pages and startup/India job-board domains, and LinkedIn Jobs. Search results stay at their sources; page
through them there and save a listing by reading its public `JobPosting` data (after granting that site's origin access)
or entering details yourself. A simple, evidence-backed fit score is computed locally against saved skills, experience,
role, and location preferences; the resume is not sent to search providers. Saved searches can be rerun manually.
Company contact searches use LinkedIn's people results, where the existing sent/replied-contact deduplication remains
in effect. Editable cold-email drafts use only the selected listing and your approved Settings details; they are saved
locally and copied for you to review and send. No private email addresses are guessed, and there is no background
scraping or automatic alert service.

## Implementation details

No framework and no build step for the extension itself: MV3, ES modules.

```
extension/
  manifest.json        side_panel, activeTab access, optional API and site host permissions
  background.js        router + job runner (writes progress to chrome.storage.session), badge, migration
  content_script.js    profile reader, preview, "Insert into LinkedIn"
  sidepanel.{html,css,js}  UI only; renders job state, never owns it
  lib/shared.js        settings, tracker storage, profile URL normalisation (used by worker + panel)
  lib/opportunities.js local listing/search storage, JobPosting extraction, fit evidence, search URLs, and drafts
  opportunity_assist.js user-triggered JobPosting reader on a permissioned HTTPS page
  lib/engine.js        one interface over template and own-key engines
  lib/anthropic.js     Claude via the official SDK (vendored)
  lib/openai.js        OpenAI Responses API via fetch
  lib/gemini.js        Gemini API via fetch (Google Search grounding; falls back to another Flash model when one is overloaded)
  lib/other.js         OpenAI-compatible chat completions adapter for custom or local providers
  lib/template.js      Free mode: template writer, no AI and no key
  lib/pdftext.js       parses selectable PDF text, embedded fonts, and compressed streams locally
  lib/resume-import.js extracts and normalizes profile fields for review
  lib/pdflinks.js      reads links out of a resume PDF locally (inflates FlateDecode streams with DecompressionStream)
  (content_script.js also scans list pages for people; lib/shared.js scores them against your targets)
  lib/prompts.js       writing/research/resume prompts for own-key mode
  vendor/anthropic-sdk.mjs  @anthropic-ai/sdk 1.4.0 bundled with esbuild (see dev/package.json)
```

Decisions worth calling out:
- **The reader parses fields by LinkedIn's order** (title → company → dates → location) and groups entries by list
  item. Nested roles inherit the company. It also sends the profile's visible text, capped at 12k characters, so the
  AI has the full page as ground truth when parsing misses something.
- **Claude defaults:** `claude-opus-5-5`, effort `low` for writing and `medium` for research, the
  `web_search_20260209` tool (resuming `pause_turn`), and server-side refusal fallbacks. If web search is disabled
  for an org, research falls back to profile-only. The model can be changed in Settings.
- **Connection notes are length-checked after writing.** Models don't count characters reliably (a live Gemini test
  returned 327 characters for a 300 limit), so an over-limit note gets one automatic shortening pass.
## Tests

The automated browser suite uses local LinkedIn-shaped pages, synthetic resume data, and mocked provider/search
endpoints. It does **not** log into LinkedIn, use a personal resume, contact employers, send messages, or submit forms
or job applications. It validates expected interactions without making external account changes; it is not a substitute
for a live compatibility check.

Resume fit is also checked locally against the [SAP iXp Intern - AI Scientist listing](https://jobs.sap.com/en/jobs/744000161297575/sap-ixp-intern-ai-scientist/),
whose careers page showed an **Apply Now** link when verified on 2026-12-08. The fixture resume is synthetic; no application is submitted.

`dev/test/e2e.mjs` loads the real extension in Chromium. It serves LinkedIn-shaped fixture pages and mocks
Anthropic, OpenAI, Gemini, and an OpenAI-compatible custom endpoint, then drives the side panel through setup, quick and research messages, insert,
limit detection, closing the panel mid-job, hook steering, tracker and follow-ups, errors, OpenAI, and the
upgrade migration, Gemini's overload fallback, key auto-detection, peer/senior greetings, links, cold email,
and Insert into an iframe modal and a shadow-root rich editor on a Trusted Types page, plus recovery after an
extension reload, LinkedIn's current layout (h2 name, inner scroller, no list items), targeting, gender signals
member-ID URL swaps, People suggestions from followers and search pages (ranking by your picks, rescans),
batch drafting, Find people who hire (search + next page), Load more with daily limits, Connections.csv import (with the current export steps), searching and browsing your own connections, Gmail "Message sent" marking the tracker (with the optional permission pre-granted
in a second browser, since a test can't click Chrome's Allow), same-name drafts matched with profile corroboration,
reference-email fields excluded from profile autofill,
Free mode, legacy key and license cleanup, name-based Sir/Ma'am with profile correction, the automatic rewrite of a weak
draft, opening a tracker draft in Compose, legacy licensed-mode migration, and Insert into the current `<dialog>` note
editor with automatic shortening to the account's limit, plus opportunity search preferences, structured listing review,
local match evidence, job status tracking, saved searches, and company contact search. Screenshots go to
`dev/test/screenshots/`.

```bash
cd dev
npm install
npx playwright install chromium
npm run test:resume # focused extraction validation (no browser required)
npm run test:resume-import # local PDF parsing and AI-intern fit validation
npm run test:opportunities # local discovery, matching, storage, and email draft checks
npm run test:regressions # tab carry-over, list-draft identity, and sensitive email-field checks
npm test            # runs the Chromium end-to-end checks
npm run vendor      # rebuilds vendor/anthropic-sdk.mjs from the pinned SDK version
```

## Known limits / what I'd do next

- The reader and Insert are covered by automated tests against fixture pages built to mirror LinkedIn's markup
  (both `<p>`-based and `<span>`/list-based). LinkedIn changes its DOM often, so check a handful of live profiles
  after any LinkedIn redesign. The page text is always sent alongside the parsed fields as a fallback.
- Reply detection is manual (*Mark as replied*). Reading the LinkedIn inbox could automate it, but it needs care.

## Conectere roadmap

The extension now includes source-linked job searches, local opportunity scoring and tracking, and company-based
LinkedIn people searches alongside generic form assistance and outreach. Search results are not aggregated into
Conectere and source coverage is not exhaustive. Further work:

1. **In-panel, paginated results:** add source adapters only where public access rules permit, while preserving source
   links, deduplication, user-triggered refresh, and transparent limits. Current search pages can be paged through at
   their source but are not harvested into a combined feed.
2. **Deeper company matching:** compare approved skills and experience with public evidence about products, teams,
   sector, stage, and hiring signals. Show citations and distinguish a lead from a confirmed opening.
3. **Broader contact discovery:** find relevant people from additional public sources where permitted, preserve
   profile/source evidence, prioritize reachable introductions, and continue excluding people already contacted.
4. **Richer email drafts:** use cited company/contact evidence to tailor the current local template. Keep drafts
   editable, reviewable, and unsent until the user chooses to send them.
5. **Broader application preparation:** expand the current standard-field mapper with site-specific adapters only
   where useful, and support user-authored reusable answers for common questions. Users always review and submit
   applications themselves; automatic submission is out of scope.
6. **Unified reporting and alerts:** the Tracker shows application stages and outreach contacts, with separate CSV
   exports. Add shared exports, deadlines, resume versions, and opt-in alerts without introducing a paid service.
7. **Trust and resilience:** make data retention controls more visible and add fixture-based tests for every source
   adapter so site changes fail visibly rather than silently dropping results.

The product targets Chrome, Edge, and Brave. Safari support is out of scope; Chromium E2E coverage does not by itself
guarantee every Chromium browser has been manually verified.
