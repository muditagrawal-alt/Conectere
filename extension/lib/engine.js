// One interface over template messages and the user's own AI provider.
import * as claude from './anthropic.js';
import * as openai from './openai.js';
import * as gemini from './gemini.js';
import * as other from './other.js';
import { templateEngine } from './template.js';
import { activeApiKey, activeModel, resumeFingerprint, saveSettings, daysAgo, targetsText } from './shared.js';
import { writePrompt, refinePrompt, researchPrompt, resumeDigestPrompt, resumeProfilePrompt, extractJson, cleanMessage, REFINE_INSTRUCTIONS, genderPrompt, draftProblems } from './prompts.js';

function followUpGoal(prefs, previous) {
  if (!previous?.message) return prefs.goal;
  return [`This is a follow-up to my message from ${previous.when}: "${previous.message}"`, prefs.goal].filter(Boolean).join(' ');
}

// ─── Own API key ──────────────────────────────────────────────────────────────
function ownEngine(s) {
  const provider = { anthropic: claude, openai, gemini, other }[s.provider] || claude;
  const apiKey = activeApiKey(s);
  const model = activeModel(s);
  const providerOptions = s.provider === 'other' ? { baseUrl: s.otherBaseUrl } : {};
  const sender = () => ({
    name: s.userName, bio: s.userBio, resumeDigest: s.resumeDigest, stage: s.myStage,
    hasResume: Boolean(s.resumeBase64 || s.links?.resume),
    targets: targetsText(s.targets),
  });
  // Room left in a connection note once the sender's link is added underneath.
  const limitFor = prefs => s.noteLimit - (prefs.reserve || 0);

  const ask = (prompt, opts = {}) => provider.complete({
    ...providerOptions, apiKey, model, system: prompt.system, parts: [...(opts.pdf ? [{ type: 'pdf', data: opts.pdf, name: s.resumeFileName }] : []), { type: 'text', text: prompt.text }],
    effort: opts.effort, webSearch: opts.webSearch, timeout: opts.timeout,
  });

  const writeWith = async ({ profile, hooks, prefs, previous, audience }) => {
    const noteLimit = limitFor(prefs);
    const out = await ask(writePrompt({ profile, hooks, sender: sender(), prefs, noteLimit, previous, audience }), { effort: 'low' });
    let message = cleanMessage(out.text);
    if (!message) throw new Error('The model returned an empty message. Try again.');
    let modelUsed = out.modelUsed || model;
    // One automatic rewrite if the draft has the usual weaknesses (headline pasted as the opener, "Wondering if…").
    const problems = draftProblems(message, profile?.headline);
    if (problems.length) {
      const fixedUp = await ask(refinePrompt({ message, instruction: `${problems.join('; ')}. Keep the three parts: about them, about the sender with one proof point, one clear ask.`, prefs, noteLimit }), { effort: 'low' }).catch(() => null);
      const better = cleanMessage(fixedUp?.text);
      if (better && draftProblems(better, profile?.headline).length < problems.length) {
        message = better;
        modelUsed = fixedUp.modelUsed || modelUsed;
      }
    }
    // Models don't count characters reliably. A note over LinkedIn's limit gets one automatic shortening pass.
    if (prefs.format === 'note' && [...message].length > noteLimit) {
      const how = `cut it to at most ${Math.round(noteLimit * 0.9)} characters including spaces. Keep the hook and the ask.`;
      const shorter = await ask(refinePrompt({ message, instruction: how, prefs, noteLimit }), { effort: 'low' }).catch(() => null);
      const fixed = cleanMessage(shorter?.text);
      if (fixed && [...fixed].length < [...message].length) {
        message = fixed;
        modelUsed = shorter.modelUsed || modelUsed;
      }
    }
    return { message, modelUsed };
  };

  return {
    kind: 'own',
    canRefine: true,
    // The resume PDF is summarised once and the short summary is reused instead of re-uploading it with every message.
    needsResumeDigest: () => s.provider !== 'other' && Boolean(s.resumeBase64) && s.resumeDigestFor !== resumeFingerprint(s),
    async buildResumeDigest() {
      const { text } = await ask(resumeDigestPrompt(), { pdf: s.resumeBase64, effort: 'low', timeout: 120_000 });
      const digest = text.trim();
      s.resumeDigest = digest;
      s.resumeDigestFor = resumeFingerprint(s);
      await saveSettings({ resumeDigest: digest, resumeDigestFor: s.resumeDigestFor });
      return digest;
    },
    async extractResumeProfile() {
      const { text } = await ask(resumeProfilePrompt(), { pdf: s.resumeBase64, effort: 'low', timeout: 120_000 });
      const parsed = extractJson(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('The provider did not return readable profile details. Try again or check that your PDF contains selectable text.');
      }
      const clean = value => typeof value === 'string' ? value.trim().slice(0, 1200) : '';
      const links = {};
      for (const key of ['github', 'portfolio', 'linkedin', 'other']) {
        const value = clean(parsed.links?.[key]);
        try {
          const url = new URL(value);
          links[key] = ['http:', 'https:'].includes(url.protocol) ? value : '';
        } catch { links[key] = ''; }
      }
      const profile = {
        name: clean(parsed.name).slice(0, 120),
        email: clean(parsed.email).slice(0, 254),
        phone: clean(parsed.phone).slice(0, 80),
        location: clean(parsed.location).slice(0, 160),
        employer: clean(parsed.employer).slice(0, 160),
        title: clean(parsed.title).slice(0, 160),
        school: clean(parsed.school).slice(0, 200),
        degree: clean(parsed.degree).slice(0, 160),
        skills: clean(parsed.skills).slice(0, 500),
        experience: clean(parsed.experience).slice(0, 1200),
        bio: clean(parsed.bio).slice(0, 500),
        links,
      };
      if (!Object.values(profile).some(value => typeof value === 'string' ? value : Object.values(value).some(Boolean))) {
        throw new Error('No profile details could be read. Check that the PDF is legible and try again.');
      }
      return profile;
    },
    quick: ({ profile, prefs, previous, audience }) => writeWith({ profile, hooks: [], prefs, previous, audience }),
    // Sir or Ma'am when the profile doesn't say: a short, focused question about the name. 'he' | 'she' | null.
    async guessGender(name) {
      if (!name) return null;
      const { text } = await ask(genderPrompt(name), { effort: 'low', timeout: 20_000 });
      const word = String(text || '').trim().toLowerCase();
      if (/^ma'?am|^madam/.test(word)) return 'she';
      if (/^sir/.test(word)) return 'he';
      return null;
    },
    async research({ profile, prefs }) {
      const { text, usedWebSearch } = await ask(
        researchPrompt({ profile, sender: sender(), prefs, withWebSearch: true }),
        { effort: 'medium', webSearch: true, timeout: 150_000 },
      );
      const json = extractJson(text) || {};
      const hooks = (Array.isArray(json.hooks) ? json.hooks : [])
        .map(h => ({ text: String(h.text || '').trim(), source: String(h.source || 'profile').trim() }))
        .filter(h => h.text)
        .slice(0, 5);
      const parsed = pick(json.profile || {}, ['name', 'headline', 'currentTitle', 'currentCompany', 'location', 'summary']);
      return { profile: { ...profile, ...parsed }, hooks, usedWebSearch };
    },
    write: ({ research, selectedHooks, prefs, previous, audience }) =>
      writeWith({ profile: research.profile, hooks: selectedHooks, prefs, previous, audience }),
    async refine({ message, instruction, prefs }) {
      const how = REFINE_INSTRUCTIONS[instruction] || instruction;
      const out = await ask(refinePrompt({ message, instruction: how, prefs, noteLimit: limitFor(prefs) }), { effort: 'low' });
      return { message: cleanMessage(out.text), modelUsed: out.modelUsed || model };
    },
  };
}

export function makeEngine(settings) {
  if (settings.engine === 'free') return templateEngine(settings);
  if (settings.engine === 'own') return ownEngine(settings);
  throw new Error('Choose a supported message-writing option in Settings.');
}

export function previousFromContact(contact) {
  if (!contact?.message) return null;
  return { message: contact.message, when: daysAgo(contact.sentAt || contact.updatedAt) };
}

function pick(obj, keys) {
  const out = {};
  for (const key of keys) if (obj?.[key]) out[key] = obj[key];
  return out;
}
