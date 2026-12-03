# Loom script: Conectere (final)

About 5 minutes at a natural pace. **[SCREEN]** lines are what to show; everything else is what to say.
Nothing in this demo needs you to send an invite or have Premium.

---

## 1. Intro (0:00–0:20)

**[SCREEN]** LinkedIn open, Conectere side panel on the right.

Hi, I'm Mudit. This is Conectere, an independent LinkedIn outreach extension. I'll show how it helps a student find
relevant people, prepare personalized messages, and keep track of outreach, then explain how it works.

## 2. What I found (0:20–1:05)

**[SCREEN]** A LinkedIn profile, then the Conectere side panel.

The people using this are students writing to recruiters and alumni for internships, so I tested it like one. Three
things stood out.

It reads the current LinkedIn profile layout, stays open as a side panel, and can insert a reviewed draft into
LinkedIn's composer. It works in Free mode without a key, or uses a Claude, OpenAI, Gemini, or OpenAI-compatible API
key that the user provides. Conectere has no licensing service or external project integration.

## 3. Demo (1:05–3:55)

**[SCREEN]** Settings → scroll to "What you're looking for".

First, I tell it once what I want: AI and ML internships at AI startups and fintech, and that I'm reaching out to
recruiters and hiring managers.

**[SCREEN]** People → **Search in: My connections** → **Search Recruiters & HR** → the list fills in.

Instead of opening profiles one by one, it starts with who to contact. Free LinkedIn accounts get only a handful of
connection invites a week, and I've used mine up while testing. So I start with people I'm already connected to: I
can message them for free, no invite and no Premium. One click turns my settings into a LinkedIn search of my own
connections and reads the results. They're ranked by what I picked, so a tech recruiter at an AI startup sits above
HR at a travel company, and each person shows why, including "Message, no invite".

**[SCREEN]** Point at **1st + 2nd** and **Browse all my connections**, without clicking.

It can also search 1st and 2nd-degree people, or walk through all my connections. LinkedIn loads those 10 at a time as
you scroll, so it scrolls for me at a person's pace, with a daily cap.

**[SCREEN]** **Select suggested** → **Draft for N people**.

I pick the best matches and it drafts all of them from their headlines, as messages, because these are connections. It
doesn't open their profiles or click anything on LinkedIn. That matters, because this is a student's real account.

**[SCREEN]** Compose opens on the first person with the review bar ("1 of N"). Click **Next** once.

It takes me straight to the first draft, and Next walks me through the rest.

**[SCREEN]** Point at the greeting, then at the three parts of the message.

Two details here. It quietly decides whether someone is a peer or senior to me. Peers get their first name; seniors get
Sir or Ma'am, from their pronouns, how their recommendations describe them, or a quick check on the name. And every
message has the same shape: one line about them, one about me with my best proof point, and one clear ask. If the AI pastes
their headline or writes "Wondering if…", the draft goes back for a rewrite before I ever see it.

**[SCREEN]** Expand **What I read from this profile**.

On someone's profile it reads everything, on the new layout, and shows me exactly what it read, so a wrong parse is
visible before anything goes out.

**[SCREEN]** On their profile click **Message** → in the panel **Insert into LinkedIn**.

Insert puts it straight into LinkedIn's chat box, which sits inside a shadow DOM, so this took some care. Connection
notes work the same way: LinkedIn changed its note box recently, so I checked it on my own account, and the extension
reads my limit from LinkedIn's own counter, 200 characters on a free account. If a note is longer, it shortens it first
and then inserts it, so nothing gets cut off. I review it and press Send myself. The extension never sends anything.

**[SCREEN]** Send as **Email** → **Write** → point at the subject line and the links → **Open in Gmail**.

When LinkedIn's limits get in the way, email still works. It writes a subject line and adds my GitHub and portfolio,
which it pulled out of my resume PDF locally, with no AI call. Open in Gmail fills in the draft.

**[SCREEN]** **Tracker** → click a drafted person.

Everything lands in a tracker: drafted, sent, replied, with a reminder badge when a follow-up is due. Clicking anyone
opens their profile with the draft ready to insert.

**[SCREEN]** Settings → **Free** → back to Compose → **Write**.

And with no key at all, it still writes notes with the same shape, instantly.

## 4. How I built it (3:55–4:35)

**[SCREEN]** README, then the folder structure.

It's a plain Manifest V3 extension with no framework. Every job runs
in the background and is saved, so closing the panel or switching tabs never loses a draft. Behind one interface there
are two writing paths: free templates and a user-owned provider key (Claude through the official SDK, OpenAI,
Gemini, or an OpenAI-compatible endpoint, with a fallback when Gemini's free tier is busy).

I tested it with automated end-to-end checks in Chromium, using LinkedIn-shaped pages and mocked
AI providers. And I checked it on my real LinkedIn, read-only. That's how I found the layout changes and the new note
box, and the test pages now copy what I saw. It never sends anything, and the only thing it ever clicks for me is "Show
more results", slowly and with a daily cap.

## 5. Close (4:35–5:00)

**[SCREEN]** Side panel.

Next, I'd add evidence-backed company matching, discovery of relevant people to contact, and reviewable cold-email
drafts, while keeping messages and external actions under the user's control. Thanks for watching.

---

## Before you hit record

- Reload the extension (`chrome://extensions` → ↻), then refresh your LinkedIn tab.
- Never open `.env` and never click **Show** on the API key.
- Gemini's free tier can take up to a minute per note. Before recording, in People pick **Search in: My connections**,
  run **Search Recruiters & HR** and **Draft** once, so the drafts are waiting. Pause Loom if a live **Write** is slow;
  Free mode is instant.
- Insert into a chat with one of those connections, and don't send it.
- Don't press Send on camera.
- Close other tabs, turn on Do Not Disturb, and only show people you're comfortable showing.
- If you go over 5:15, cut the Free mode beat first, then the Tracker.
