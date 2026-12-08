const normalize = value => String(value || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const memberIdKey = key => /\/in\/acoa/i.test(key || '');

function headlineParts(headline) {
  const text = String(headline || '').trim();
  const at = text.match(/^(.+?)\s+(?:at|@)\s+(.+?)(?:\s*[|·].*)?$/i);
  if (at) return { title: at[1].trim(), company: at[2].trim() };
  const pipe = text.match(/^(.+?)\s*[|·]\s*(.+)$/);
  return pipe ? { title: pipe[1].trim(), company: pipe[2].trim() } : { title: text, company: '' };
}

function sameProfileUrl(a, b) {
  const getKey = value => {
    const match = String(value || '').match(/linkedin\.com\/in\/([^/?#]+)/i);
    return match ? match[1].toLowerCase() : '';
  };
  const first = getKey(a);
  return Boolean(first && first === getKey(b));
}

export function shouldCarryMemberIdState({ previousTabId, currentTabId, previousKey, currentKey }) {
  return previousTabId != null
    && previousTabId === currentTabId
    && memberIdKey(previousKey)
    && Boolean(currentKey)
    && !memberIdKey(currentKey);
}

// List drafts can be adopted only when the visible profile corroborates the list entry
// with a URL, exact headline, or matching title and company. Ambiguous matches are ignored.
export function findListDraftHit(entries, currentKey, profile = {}) {
  const targetName = normalize(profile.name);
  if (!targetName) return null;
  const candidates = entries.filter(([storageKey, job]) => storageKey.startsWith('job:')
    && storageKey !== `job:${currentKey}`
    && job?.source === 'list'
    && normalize(job.profile?.name) === targetName);
  if (!candidates.length) return null;

  const targetHeadline = normalize(profile.headline);
  const targetParts = headlineParts(profile.headline);
  const targetTitle = normalize(profile.currentTitle || targetParts.title);
  const targetCompany = normalize(profile.currentCompany || targetParts.company);

  const corroborated = candidates.filter(([, job]) => {
    const candidate = job.profile || {};
    if (sameProfileUrl(candidate.profileUrl, currentKey)) return true;
    const candidateParts = headlineParts(candidate.headline);
    const candidateTitle = normalize(candidate.currentTitle || candidateParts.title);
    const candidateCompany = normalize(candidate.currentCompany || candidateParts.company);
    return Boolean(targetHeadline && normalize(candidate.headline) === targetHeadline)
      || Boolean(targetTitle && targetCompany
        && candidateTitle === targetTitle && candidateCompany === targetCompany);
  });

  return corroborated.length === 1 ? corroborated[0] : null;
}
