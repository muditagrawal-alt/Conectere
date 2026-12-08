<div align="center">

<p><img src="extension/icons/conectere-mark.svg" alt="Conectere logo" height="72" /></p>
<h1>Conectere</h1>
<p><strong>A local-first career workflow extension for Chromium.</strong></p>
<p>Discover roles, prepare thoughtful outreach, track follow-through, and review application form fills from one browser side panel.</p>

<p>
  <a href="https://github.com/muditagrawal-alt/Conectere/releases/latest"><img src="https://img.shields.io/github/v/release/muditagrawal-alt/Conectere?display_name=tag&amp;style=flat" alt="Latest release" /></a>
  <a href="https://github.com/muditagrawal-alt/Conectere/actions/workflows/test.yml"><img src="https://github.com/muditagrawal-alt/Conectere/actions/workflows/test.yml/badge.svg?branch=main" alt="CI status" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/muditagrawal-alt/Conectere?style=flat" alt="MIT license" /></a>
  <img src="https://img.shields.io/badge/Browser-Chromium%20MV3-315331?style=flat&amp;logo=googlechrome&amp;logoColor=white" alt="Chromium Manifest V3" />
</p>

<p>
  <a href="#capabilities">Capabilities</a> ·
  <a href="#demo">Demo</a> ·
  <a href="#installation">Installation</a> ·
  <a href="#privacy-and-permissions">Privacy</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#development">Development</a>
</p>

<p><a href="docs/media/conectere-demo.mp4"><img src="docs/media/demo-poster.png" alt="Watch the Conectere product walkthrough" width="880" /></a></p>
<p><sub>Product walkthrough · 2:12 · synthetic demonstration data</sub></p>

</div>

---

## Overview

Conectere brings job discovery, LinkedIn outreach, follow-up tracking, and application preparation into a single Chromium side panel. It helps users organize career workflows while keeping review and final actions in their hands.

Core templates, profile matching, opportunity tracking, and resume import work without an AI key. Optional AI features use a provider configured by the user; requests go directly from the browser to that provider. Conectere has no project-owned backend or account system.

Conectere prepares drafts and fills fields selected by the user. It does not send LinkedIn messages or submit job applications.

## Capabilities

| Area | Functionality |
| --- | --- |
| **Resume setup** | Import selectable text from a PDF locally, review extracted profile details and links, then choose which values to save. |
| **Outreach** | Read supported public LinkedIn profile context, prepare tailored message and connection-note drafts, and insert reviewed text into LinkedIn. |
| **Research** | Gather sourced profile context with supported AI providers and let the user choose which findings inform a draft. |
| **People and tracker** | Scan user-opened LinkedIn lists, import a LinkedIn connections export, rank contacts, prepare batch drafts, track outreach, and manage follow-ups. An optional Gmail watcher reads send-status notices in tabs Conectere opens; it does not read email bodies. |
| **Job discovery** | Open searches at their source, read public structured listing data with site permission, and compare local fit evidence. |
| **Application support** | Map labelled fields on a user-approved HTTPS page to saved profile details; review selections before filling. |

## Demo

The walkthrough uses synthetic data and demonstrates the extension’s major workflows.

<p align="center">
  <video src="docs/media/conectere-demo.mp4" controls preload="metadata" width="100%" poster="docs/media/demo-poster.png">
    Inline video is unavailable in this Markdown viewer. <a href="docs/media/conectere-demo.mp4">Open or download the full demo</a>.
  </video>
</p>
<p align="center"><sub><a href="docs/media/conectere-demo.mp4">Open the full 2:12 video</a></sub></p>

| Compose and research | People and tracker | Jobs and forms |
| --- | --- | --- |
| ![Compose and research workflow](docs/media/compose-research.gif) | ![People and tracker workflow](docs/media/people-tracker.gif) | ![Jobs and forms workflow](docs/media/jobs-forms.gif) |

<details>
<summary>Product screenshots</summary>

<p align="center">
  <img src="docs/media/screenshots/profile-and-draft.png" width="32%" alt="LinkedIn profile context and reviewed outreach draft" />
  <img src="docs/media/screenshots/research-sources.png" width="32%" alt="Sourced research findings" />
  <img src="docs/media/screenshots/people-suggestions.png" width="32%" alt="Ranked people suggestions" />
</p>
<p align="center">
  <img src="docs/media/screenshots/jobs-and-fit.png" width="32%" alt="Saved job listing and local fit evidence" />
  <img src="docs/media/screenshots/resume-review.png" width="32%" alt="Resume details awaiting user review" />
  <img src="docs/media/screenshots/form-review.png" width="32%" alt="Application fields awaiting review" />
</p>

</details>

## Installation

### Install a release

1. Download the latest [GitHub release](https://github.com/muditagrawal-alt/Conectere/releases/latest) and extract the ZIP.
2. Open `chrome://extensions` in Chrome and enable **Developer mode**.
3. Select **Load unpacked** and choose the extracted directory containing `manifest.json`.

To update, download and load the next release. GitHub Releases are a manual installation channel; browser or organization policies may restrict unpacked extensions.

### Load from source

1. Clone the repository.
2. Open `chrome://extensions`, enable **Developer mode**, and select **Load unpacked**.
3. Choose the repository’s `extension/` directory.

The extension targets Chrome 116+. Other Chromium browsers may work where the required extension APIs are supported; Safari is not supported.

## First-run resume import

Choose **Import resume** from the first-run prompt or upload a PDF in Settings. Conectere extracts selectable PDF text and links locally, then presents suggested profile fields for review. Users choose which fields to save; existing values are protected unless replacement is selected.

Scanned, image-only PDFs require OCR, which is not included. The uploaded PDF remains in extension storage until removed. Local import does not send the file to an AI provider. **Refine with AI**, **Summarize with AI**, and AI writing may send resume content to the selected provider when the user invokes those features.

## Privacy and permissions

- Profile details, resume files, drafts, contacts, and opportunities are stored in browser extension storage.
- Conectere has no project-owned backend, analytics service, or account system.
- Provider keys are stored in browser extension storage. Optional requests go directly from the browser to the provider configured by the user.
- LinkedIn features require LinkedIn access. Reading a job listing or scanning a form may request access to the current site when that feature is used.
- Form values are mapped locally. Sensitive or unknown fields are left for the user, and Conectere never submits the form.

See [PRIVACY.md](PRIVACY.md) for data handling details and provider-specific behavior.

## Architecture

~~~~mermaid
flowchart LR
  User[User action] --> Panel[Browser side panel]
  Panel --> Worker[MV3 service worker]
  Worker --> Local[(chrome.storage.local<br/>profile, tracker, opportunities)]
  Worker --> Session[(chrome.storage.session<br/>active workflow state)]
  Panel --> Resume[Local PDF text and link parser]
  Resume --> Review[User-reviewed profile fields]
  Review --> Local
  Panel --> LinkedIn[Permissioned LinkedIn content scripts]
  Panel --> Jobs[User-triggered job listing reader]
  Panel --> Forms[User-approved form scanner and fill]
  Worker --> Provider[Optional AI provider<br/>direct browser request]
  Panel --> Search[External job searches<br/>opened by the user]
~~~~

The side panel handles interaction. The service worker coordinates provider requests, workflow state, persistence, and reminders. Content scripts support LinkedIn reading and insertion, along with user-triggered form and listing workflows. Resume import, profile matching, and opportunity scoring run locally.

| Layer | Implementation |
| --- | --- |
| **Browser extension** | Manifest V3, side panel, module service worker, content scripts |
| **Interface** | Vanilla JavaScript, HTML, and CSS; no framework or extension build step |
| **Persistence** | Chrome extension local and session storage |
| **AI integration** | Optional direct browser requests to configured providers; no Conectere API server |
| **Automated checks** | Node.js, Playwright, Chromium, and GitHub Actions |

## Development

### Requirements

- Node.js 22 or newer
- npm
- Chromium for end-to-end tests

### Set up

~~~~sh
git clone https://github.com/muditagrawal-alt/Conectere.git
cd Conectere/dev
npm ci
npx playwright install chromium
~~~~

To load the development build, choose the repository’s `extension/` directory in **Load unpacked**.

### Test

Run the automated checks from the `dev/` directory:

~~~~sh
npm run test:resume
npm run test:resume-import
npm run test:opportunities
npm run test:regressions
npm test
~~~~

The end-to-end suite runs the extension in Chromium against local fixture pages and mocked provider endpoints. It does not submit applications, send LinkedIn messages, or use a personal resume.

### Repository layout

| Path | Description |
| --- | --- |
| `extension/` | Installable Manifest V3 extension |
| `extension/lib/` | Profile, opportunity, provider, and PDF modules |
| `dev/test/` | Automated tests and synthetic fixtures |
| `docs/media/` | Product walkthrough, GIFs, and screenshots |
| `.github/workflows/` | Continuous integration and tagged release workflows |

## Release process

Update the version in `extension/manifest.json`, commit the change, and push a matching `vX.Y.Z` tag to run the GitHub release workflow. The workflow validates the version, runs the test suites, packages the extension with `manifest.json` and `LICENSE` at the ZIP root, and attaches a SHA-256 checksum.

## Limitations

- Resume import reads selectable text. OCR for image-only PDFs is not included.
- LinkedIn and third-party page structures can change; compatibility depends on supported page markup.
- Search results are opened at their source and are not collected into a background feed.
- Form support depends on accessible labels and supported page controls. Closed shadow roots and some framed forms may not be detected.

## License

Conectere is released under the MIT License. See [LICENSE](LICENSE).
