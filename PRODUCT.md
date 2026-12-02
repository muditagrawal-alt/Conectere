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

- The shipped extension combines LinkedIn-specific profile/people workflows with generic, user-triggered form assistance on HTTPS websites.
- The form assistant runs on HTTPS websites with per-origin permission, matching labelled standard controls and supported open-shadow/contenteditable fields against user-entered profile details; users review proposed values, unknown fields stay blank, and forms are never submitted. Cross-origin frames and some custom widgets remain unsupported.
- The current version does not discover companies or job listings, or discover new contacts outside LinkedIn people pages.
- Planned opportunity discovery should search public web results, company career pages, and supported job boards for roles matching user-approved preferences, skills, and experience. Results should include source links and support continued pagination without an arbitrary product-level result cap, while deduplicating listings and stating that search sources cannot guarantee exhaustive coverage.
- Future company-first outreach should match user-approved skills and experience against public company evidence, find relevant people to contact with source links, and prepare reviewable cold-email drafts.
- Company/contact discovery sources should respect source access rules; do not guess private email addresses or automate bulk outreach.
- The intended future scope includes job boards and company career pages, including LinkedIn, Glassdoor, Internshala, and Wellfound.
- Chrome, Edge, and Brave are in scope. Safari is explicitly out of scope.
- Application autofill may prepare forms, but users review and manually submit every application; automatic submission is not wanted.
- Conectere is independently developed and has no project-owned licensing or generation server; AI requests go directly to the provider selected by the user.

## Brand Commitments

- Product name: Conectere.
- Product ownership and development: independent project.

## Evidence on Hand

- Current extension implementation: `extension/`.
- Chromium end-to-end tests and fixtures: `dev/test/`; regression coverage includes branding, resume extraction review, cross-site form assistance, tracker status and identity handling, stalled list-load accounting, and sparse CSV rows.
- Job listing and company discovery are not implemented yet; do not present them as existing capabilities.

## Product Principles

- Keep the user in control of messages and applications.
- Make suggested people and opportunities relevant to the user's stated goals.
- Show the evidence behind company-fit recommendations and contact suggestions.
- Make data handling and the information used in drafts understandable.
- Expand to new job sources through a maintainable, testable approach.
