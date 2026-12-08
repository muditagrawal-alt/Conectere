import { extractPdfText } from './pdftext.js';
import { extractPdfLinks, classifyLinks } from './pdflinks.js';

const SECTION_RE = /^(?:professional\s+)?(?:summary|profile|about(?:\s+me)?|skills|technical\s+skills|core\s+competencies|experience|work\s+experience|professional\s+experience|employment|education|projects|certifications|awards|publications|interests)\s*:?[\s]*$/i;
const DEGREE_RE = /\b(?:ph\.?d\.?|doctorate|m\.?\s?sc\.?|m\.?\s?b\.?a\.?|m\.?\s?tech\.?|m\.?\s?eng\.?|m\.?\s?s\.?|m\.?\s?a\.?|master(?:'s)?|b\.?\s?tech\.?|b\.?\s?sc\.?|b\.?\s?e\.?|b\.?\s?a\.?|b\.?\s?s\.?|bachelor(?:'s)?|associate(?:'s)?|ll\.?m\.?|j\.?d\.?)\b/i;

function cleanLine(value) {
  return String(value || '').replace(/^[\s•●▪◦*-]+/, '').replace(/\s+/g, ' ').trim();
}

function sectionAfter(lines, pattern, maxChars) {
  const start = lines.findIndex(line => pattern.test(line));
  if (start < 0) return '';
  const selected = [];
  for (let i = start + 1; i < lines.length && selected.join(' ').length < maxChars; i++) {
    if (SECTION_RE.test(lines[i])) break;
    if (lines[i]) selected.push(lines[i]);
  }
  return selected.join(' ').slice(0, maxChars).trim();
}

function parseName(lines, email) {
  const candidates = lines.slice(0, 12).filter(Boolean);
  for (const line of candidates) {
    if (email && line.toLowerCase().includes(email.toLowerCase())) continue;
    if (/@|https?:\/\/|linkedin\.com|github\.com/i.test(line)) continue;
    if (SECTION_RE.test(line) || line.length > 100 || /\d{3,}/.test(line)) continue;
    const words = line.split(/\s+/).filter(Boolean);
    if (words.length >= 2 && words.length <= 5 && words.every(word => /^[\p{L}][\p{L}'’.\-]*$/u.test(word))) return line;
  }
  return '';
}

function parsePhone(text) {
  for (const match of text.matchAll(/(?:\+\s?\d{1,3}[\s().-]?)?(?:\(?\d{2,4}\)?[\s.-]?)?\d{3}[\s.-]?\d{3,4}/g)) {
    const digits = match[0].replace(/\D/g, '');
    if (digits.length >= 10 && digits.length <= 15) return match[0].trim();
  }
  return '';
}

function parseDegree(lines) {
  const education = lines.findIndex(line => /^education\s*:?[\s]*$/i.test(line));
  const candidates = [];
  if (education >= 0) {
    for (const line of lines.slice(education + 1)) {
      if (SECTION_RE.test(line)) break;
      candidates.push(line);
    }
  } else candidates.push(...lines.filter(value => /,|\b(?:university|college|institute|19|20)\d*/i.test(value)));
  for (const line of candidates) {
    const match = line.match(DEGREE_RE);
    if (!match) continue;
    const after = line.slice(match.index).split(/\s(?:at|from)\s|[,|·(]/i)[0].trim();
    if (after.length >= 3 && after.length <= 160) return after;
  }
  return '';
}

function parseSchool(lines) {
  const line = lines.find(value => /\b(?:university|college|institute|school of|polytechnic)\b/i.test(value) && value.length <= 200) || '';
  if (!line) return '';
  const school = line.split(/\s*[,|·]\s*/).map(cleanLine)
    .find(part => /\b(?:university|college|institute|school of|polytechnic)\b/i.test(part)) || line;
  return school.replace(/\s*\(?(?:19|20)\d{2}\)?\s*$/, '').replace(/[ ,|·]+$/, '').slice(0, 200);
}

function parseLocation(lines) {
  for (const line of lines.slice(0, 12)) {
    const parts = line.split(/\s*[|•·]\s*/).map(cleanLine);
    const candidate = parts.find(part => part.length <= 80 && !/@|https?:\/\/|\d{3,}|university|college|institute/i.test(part)
      && /^[\p{L}][\p{L} .'-]{1,35},\s*[\p{L}][\p{L} .'-]{1,35}$/u.test(part));
    if (candidate) return candidate;
  }
  return '';
}

function parseWork(lines) {
  const start = lines.findIndex(line => /^(?:work\s+)?(?:professional\s+)?experience|^employment\b/i.test(line));
  if (start < 0) return { title: '', employer: '' };
  for (const line of lines.slice(start + 1, start + 8)) {
    if (!line || SECTION_RE.test(line)) continue;
    const at = line.match(/^(.{2,100}?)\s+(?:at|@)\s+(.{2,100})$/i);
    if (at) return { title: at[1].trim(), employer: at[2].replace(/\s*[|·–—].*$/, '').trim() };
    const separated = line.match(/^(.{2,80}?)\s*[|·–—]\s*([A-Z][\w&.' -]{1,80})$/);
    if (separated && !/\b(?:19|20)\d{2}\b/.test(line)) return { title: separated[1].trim(), employer: separated[2].trim() };
  }
  return { title: '', employer: '' };
}

function safeHttpUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch (_) { return ''; }
}

/** Read commonly used profile fields from a resume PDF locally, without contacting an AI provider. */
export async function extractResumeProfileLocally(base64) {
  const text = await extractPdfText(base64);
  if (text.replace(/\s/g, '').length < 20) {
    throw new Error('This PDF has no readable selectable text. Scanned PDFs need OCR; the file was not uploaded anywhere.');
  }
  const lines = text.split(/\r?\n/).map(cleanLine).filter(Boolean);
  const email = (text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i) || [])[0] || '';
  let linkUrls = [];
  try { linkUrls = await extractPdfLinks(base64); } catch (_) { /* textual URLs below are still useful */ }
  linkUrls.push(...(text.match(/https?:\/\/[^\s)>]+/gi) || []));
  const links = classifyLinks([...new Set(linkUrls.map(url => url.replace(/[),.;]+$/, '')))]);
  for (const key of ['github', 'portfolio', 'linkedin', 'other']) links[key] = safeHttpUrl(links[key]);
  const summary = sectionAfter(lines, /^(?:professional\s+)?(?:summary|profile|about(?:\s+me)?)\s*:?[\s]*$/i, 1200);
  const experience = summary || sectionAfter(lines, /^(?:(?:work|professional)\s+)?(?:experience|employment|projects)\s*:?[\s]*$/i, 1200);
  const skills = sectionAfter(lines, /^(?:technical\s+)?skills\s*:?[\s]*$|^core\s+competencies\s*:?[\s]*$/i, 500);
  const work = parseWork(lines);
  const profile = {
    name: parseName(lines, email).slice(0, 120),
    email: email.slice(0, 254),
    phone: parsePhone(text).slice(0, 80),
    location: parseLocation(lines).slice(0, 160),
    employer: work.employer.slice(0, 160),
    title: work.title.slice(0, 160),
    school: parseSchool(lines).slice(0, 200),
    degree: parseDegree(lines).slice(0, 160),
    skills: skills.slice(0, 500),
    experience: experience.slice(0, 1200),
    bio: summary.split(/(?<=[.!?])\s+/)[0]?.slice(0, 500) || '',
    links,
  };
  if (!Object.values(profile).some(value => typeof value === 'string' ? value : Object.values(value).some(Boolean))) {
    throw new Error('No profile details were found in this PDF. Try a resume with selectable text.');
  }
  return profile;
}
