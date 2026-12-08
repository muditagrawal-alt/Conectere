# Privacy notice

Conectere has no account system, project-owned server, analytics, or advertising.
The extension stores its settings and activity in the browser's extension storage.
This includes API keys, resume data and summaries, profile details, saved contacts,
job searches, saved opportunities, and drafts. Use **Settings → Your data → Clear all
data** to remove the extension's locally stored data.

## Data sent outside the browser

- In Free mode, message templates and profile matching run locally.
- Resume profile import runs locally in the browser. It reads selectable PDF text and embedded links; scanned, image-only
  PDFs are not OCR'd. Extracted values are shown for review before being saved. The PDF remains in extension storage
  unless the user removes it.
- When AI writing is enabled, the profile information and prompt needed for the
  requested task are sent directly to the selected provider. With **Other**, that is
  the endpoint the user configured. The extension does not relay these requests
  through a Conectere server.
- A resume PDF can be sent to the selected AI provider to create a resume summary
  when the user starts AI writing, or explicitly selects **Summarize with AI**.
  **Refine with AI** also sends it when requested. Uploading a resume for local import
  does not send it to a provider.
- Research requests are sent to the selected AI provider, which may use its own
  search service. Research is unavailable with the text-only Other adapter.
- Search terms are sent to the external search sites the user chooses to open.
- Form scanning and filling run locally on the user-approved page. The extension
  does not send form contents to Conectere.
- User-triggered job listing reads and form scans use temporary access to the current tab
  and ask for permission on the specific HTTPS site when needed.
- The optional Gmail watcher reads Gmail's visible send/undo notification on the
  tab opened for a draft. It does not read email bodies.

The selected AI provider or search site handles data according to its own terms and
privacy policy. Conectere cannot control that provider's retention or use of data.
API keys are stored in browser extension storage; they are not encrypted by
Conectere. Only configure providers and endpoints you trust.
