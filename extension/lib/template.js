// Free mode: writes messages from the profile with templates. No AI call and no key, so anyone can use the
// extension straight away. It follows the same rules as the AI writer: something specific about them first, one line
// about the sender, one clear ask that fits the person, and LinkedIn's length limits. Greetings (first name vs
// Sir / Ma'am), the subject line and links are added afterwards by background.js, exactly as for AI messages.
import { firstNameOf, splitHeadline, targetMatches } from './shared.js';

const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : '');
// "Final-year B.Tech student" → "final-year B.Tech student", but leave acronyms ("MSc", "AI") alone.
const lcFirst = s => (s && !/^[A-Z]{2}|^[A-Z][a-z]*[A-Z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const articleFor = s => (/^(?:a|an|the|currently|now|working|studying|one)\b/i.test(s) ? '' : (/^[aeiou]/i.test(s) ? 'an ' : 'a '));
const trim = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const PAST_VERB_RE = /^(?:built|led|worked|shipped|developed|created|designed|launched|interned|completed|published|won|founded|scaled|ran)\b/i;
const SCHOOL_STOP = new Set(['university', 'institute', 'college', 'school', 'of', 'the', 'and', 'technology', 'management', 'business', 'engineering']);

function whoTheyAre(p) {
  const fromHeadline = splitHeadline(p.headline);
  return {
    role: p.currentTitle || fromHeadline.title || '',
    company: p.currentCompany || fromHeadline.company || '',
  };
}

// "Human Resources", "Operations" are departments, not job titles: "you work in Human Resources at TripXL".
const PERSON_NOUN_RE = /\b(?:manager|lead|engineer|recruiter|specialist|executive|director|head|partner|analyst|intern|consultant|officer|associate|scientist|developer|designer|founder|ceo|cto|coo|vp|president|architect|coordinator|generalist|advisor|sourcer|researcher|professor|student|owner|strategist|writer|marketer)\b/i;
const youAre = (role, company) => (PERSON_NOUN_RE.test(role)
  ? `you're ${articleFor(role)}${role} at ${company}`
  : `you work in ${role} at ${company}`);
// "AI/ML engineering internship" → "AI/ML engineering internships"; "GenAI engineer" → "GenAI engineer roles".
const plural = want => (/(?:internship|role|position|job)$/i.test(want) ? `${want}s` : `${want} roles`);

function roleWanted(s) {
  const first = (s.targets?.roles || '').split(/[,;]/)[0].trim();
  return first || (s.myStage === 'student' ? 'internship' : 'open');
}

// Something specific and true about them, best first: a school you share, a recent post, their current role.
export function localHooks(p, s) {
  const hooks = [];
  const mine = `${s.userBio || ''} ${s.resumeDigest || ''}`.toLowerCase();
  for (const entry of p.educationEntries || []) {
    const school = String(entry).split(' — ')[0].trim();
    const words = school.toLowerCase().split(/\W+/).filter(w => w.length >= 3 && !SCHOOL_STOP.has(w));
    if (school && (mine.includes(school.toLowerCase()) || (words.length && words.every(w => mine.includes(w))))) {
      hooks.push({ text: `We both studied at ${school}.`, source: 'profile' });
      break;
    }
  }
  if (p.recentPosts?.length) hooks.push({ text: `I read your recent post about "${trim(p.recentPosts[0], 70)}".`, source: 'profile' });
  const { role, company } = whoTheyAre(p);
  if (role && company) hooks.push({ text: `I saw that ${youAre(role, company)}.`, source: 'profile' });
  else if (company) hooks.push({ text: `I saw your work at ${company}.`, source: 'profile' });
  else if (p.headline) hooks.push({ text: `I noticed your work in ${trim(lcFirst(splitHeadline(p.headline).title || p.headline), 60)}.`, source: 'profile' });
  const past = (p.pastCompanies || [])[0];
  if (past && company) hooks.push({ text: `I saw you moved from ${past} to ${company}.`, source: 'profile' });
  return hooks;
}

function senderLines(s, want) {
  const first = firstNameOf(s.userName);
  const clauses = String(s.userBio || '').split(/;|\.\s+|\n/).map(c => c.trim().replace(/\.$/, '')).filter(Boolean);
  if (!clauses.length) {
    return { short: `I'm ${first ? `${first}, ` : ''}looking for ${want} opportunities.`, more: '' };
  }
  const [c1, c2] = clauses;
  const short = /^I\b/.test(c1) ? `${c1}.` : `I'm ${first ? `${first}, ` : ''}${articleFor(c1)}${lcFirst(c1)}.`;
  let more = '';
  if (c2 && PAST_VERB_RE.test(c2)) more = `I've ${lcFirst(c2)}.`;
  else if (c2 && /^I\b/.test(c2)) more = `${c2}.`;
  return { short, more };
}

function ask(p, s, prefs, previous) {
  const want = roleWanted(s);
  const { role, company } = whoTheyAre(p);
  const atCo = company ? ` at ${company}` : '';
  if (prefs.messageType === 'FollowUp' || previous?.message) {
    return 'Just following up on my earlier note in case it got buried. Happy to share more if it helps.';
  }
  if (prefs.goal) return `${cap(prefs.goal.replace(/[.?!]$/, ''))}: would you be open to helping with this, or pointing me to the right person?`;
  // Does this person's role or company match what the sender is after? Ask directly if so; otherwise ask for a pointer.
  const fits = targetMatches(`${p.headline || ''} ${company} ${p.about || ''}`, s.targets) > 0;
  switch (prefs.messageType) {
    case 'Job':
      return fits
        ? `Are you hiring for ${plural(want)}${atCo}? I'd love to be considered.`
        : `Does ${company || 'your company'} hire for ${plural(want)}? If not, could you point me to someone who might know?`;
    case 'Referral':
      return fits
        ? `Would you be open to referring me for ${plural(want)}${atCo}, or pointing me to the right person?`
        : `Would you know anyone hiring for ${plural(want)} I could reach out to?`;
    case 'CoffeeChat':
      return `Would you have 15 minutes for a quick chat about your path into ${role ? lcFirst(role) : 'your role'}?`;
    case 'Collaboration':
      return 'Would you be open to a quick chat about working on something together?';
    default:
      return `I'd love to connect and learn from your work${atCo}.`;
  }
}

function writeTemplate(p, s, prefs, hooks, previous) {
  const want = roleWanted(s);
  const greet = `Hi ${firstNameOf(p.name) || 'there'},`;
  const hookList = hooks?.length ? hooks : localHooks(p, s);
  const hook = hookList[0]?.text || '';
  const { short, more } = senderLines(s, want);
  const theAsk = ask(p, s, prefs, previous);
  const me = firstNameOf(s.userName);
  const signoff = { Formal: 'Best regards,', Casual: 'Cheers,' }[prefs.tone] || 'Thanks,';

  if (prefs.format === 'email') {
    const subject = prefs.goal ? cap(prefs.goal) : `${cap(want)} enquiry${s.userName ? ` from ${s.userName}` : ''}`;
    const resume = s.resumeBase64 || s.links?.resume ? " I've attached my resume." : '';
    return `Subject: ${trim(subject, 80)}\n\n${greet}\n\n${[hook, short, more].filter(Boolean).join(' ')}\n\n${theAsk}${resume}\n\nBest regards,\n${s.userName || me}`;
  }
  if (prefs.format === 'message') {
    return `${greet}\n\n${[hook, short, more].filter(Boolean).join(' ')}\n\n${theAsk}\n\n${signoff}\n${me}`.trim();
  }
  // Connection note: keep the richest version that fits, leaving room for the greeting to change length.
  const budget = (s.noteLimit || 300) - (prefs.reserve || 0) - 8;
  const roleHook = hookList.find(h => /^I saw that you|^I saw your work/.test(h.text))?.text || hook;
  const candidates = [
    [hook, short, theAsk], [hook, theAsk], [roleHook, theAsk], [theAsk],
  ].map(parts => `${greet}\n${parts.filter(Boolean).join(' ')}${me ? `\n${me}` : ''}`);
  return candidates.find(c => [...c].length <= budget) || trim(candidates.at(-1), budget);
}

export function templateEngine(s) {
  const out = message => ({ message, modelUsed: 'free template' });
  return {
    kind: 'free',
    canRefine: false,
    needsResumeDigest: () => false,
    quick: async ({ profile, prefs, previous }) => out(writeTemplate(profile, s, prefs, [], previous)),
    research: async ({ profile }) => ({ profile, hooks: localHooks(profile, s), usedWebSearch: false }),
    write: async ({ research, selectedHooks, prefs, previous }) => out(writeTemplate(research.profile, s, prefs, selectedHooks, previous)),
  };
}
