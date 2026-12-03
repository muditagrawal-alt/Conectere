# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

People looking for jobs or internships who want help finding opportunities and preparing relevant outreach and applications.

## Product Purpose

Conectere helps job and internship seekers organize their search, find relevant opportunities, contact people, and prepare applications. Success means helping a user move from their profile or resume to a relevant, personally reviewed next step.

## Positioning

The product combines opportunity discovery, personalized outreach, and application preparation around the seeker's own profile and resume, while keeping the user in control of external actions.

## Operating Context

Users browse professional networks, job boards, and company career pages; provide their resume and job preferences; review suggested people or opportunities; and decide what to send or submit.

## Capabilities and Constraints

- The shipped extension combines LinkedIn-specific profile/people workflows, source-linked opportunity search, local application tracking, and generic, user-triggered form assistance on HTTPS websites.
- AI writing can use the built-in Claude, OpenAI, and Gemini integrations or a user-configured OpenAI-compatible endpoint. The custom adapter is text-only; it does not provide web search or PDF uploads.
- The form assistant runs on HTTPS websites with per-origin permission, matching labelled standard controls and supported open-shadow/contenteditable fields against user-entered profile details; users review proposed values, unknown fields stay blank, and forms are never submitted. Cross-origin frames and some custom widgets remain unsupported.
- The Jobs panel opens source-linked public searches at Google and LinkedIn, with Google queries targeting ATS, company career pages, startup, and India-focused job-board results. Results remain at their sources; source pagination and indexing are not controlled by Conectere and coverage is not exhaustive.
- Users can save jobs from public `JobPosting` structured data after granting that HTTPS origin access, or enter listing details manually. Saved roles receive a local fit score with visible role, skill, experience, and location evidence, can be tracked through application stages, and can be exported.
- Saved searches are stored locally and rerun by user action; the extension does not crawl sources in the background or promise automatic search alerts.
- Company contact discovery opens LinkedIn people searches for recruiters, talent acquisition, hiring managers, and founders. Existing outreach identity checks continue to suppress people already contacted when their LinkedIn profile URL or email matches.
- Reviewable cold-email templates use the saved listing and user-approved profile details. They are stored locally and copied for the user to edit/send; no private email addresses are guessed and no bulk outreach is automated.
- Future work may add compliant in-panel source adapters, broader public contact discovery, company-product/hiring-signal evidence, richer source-grounded email drafts, and shared reporting/alerts.
- Company/contact discovery sources must respect source access rules; do not guess private email addresses or automate bulk outreach.
- Intended job-board/career-page search targets include LinkedIn, Glassdoor, Internshala, Wellfound, and company ATS boards, but direct adapters must be independently validated against current access rules.
- Chrome, Edge, and Brave are in scope. Safari is explicitly out of scope.
- Application autofill may prepare forms, but users review and manually submit every application; automatic submission is not wanted.
- Conectere is independently developed and has no project-owned licensing or generation server; AI requests go directly to the provider selected by the user.

## Brand Commitments

- Product name: Conectere.
- Product ownership and development: independent project.

## Evidence on Hand

- Current extension implementation: `extension/`.
- Chromium end-to-end tests and fixtures: `dev/test/`; regression coverage includes branding, resume extraction review, cross-site form assistance, tracker status and identity handling, stalled list-load accounting, and sparse CSV rows.
- Discovery is user-directed and source-linked, not an exhaustive aggregated job feed. JSON-LD listing reads support pages that expose public `JobPosting` structured data; other pages can be saved manually.
- Chromium E2E coverage does not itself guarantee live compatibility with every job board, career page, or LinkedIn account.

## Product Principles

- Keep the user in control of messages and applications.
- Make suggested people and opportunities relevant to the user's stated goals.
- Show the evidence behind company-fit recommendations and contact suggestions.
- Make data handling and the information used in drafts understandable.
- Expand to new job sources through a maintainable, testable approach.
