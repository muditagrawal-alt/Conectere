import assert from 'node:assert/strict';
import fs from 'node:fs';
import { extractPdfText } from '../../extension/lib/pdftext.js';
import { extractResumeProfileLocally } from '../../extension/lib/resume-import.js';
import { scoreOpportunity } from '../../extension/lib/opportunities.js';

const fixture = fs.readFileSync(new URL('./fixtures/resume-with-links.pdf', import.meta.url)).toString('base64');
const previousFetch = globalThis.fetch;
let fetchCalls = 0;
globalThis.fetch = async (...args) => { fetchCalls++; return previousFetch(...args); };

try {
  const text = await extractPdfText(fixture);
  assert.match(text, /Aarav Shah/);
  assert.match(text, /aarav@example\.com/);
  assert.match(text, /Churn model/);

  const profile = await extractResumeProfileLocally(fixture);
  assert.equal(profile.name, 'Aarav Shah');
  assert.equal(profile.email, 'aarav@example.com');
  assert.equal(profile.degree, 'MSc Business Analytics');
  assert.equal(profile.school, 'The University of Manchester');
  assert.equal(profile.links.github, 'https://github.com/aarav-shah-test');
  assert.equal(profile.links.portfolio, 'https://aaravshah.dev/');
  assert.equal(profile.links.linkedin, 'https://www.linkedin.com/in/aarav-shah-test');
  assert.equal(fetchCalls, 0, 'local import must not call a remote service');

  const aiResume = fs.readFileSync(new URL('./fixtures/resume-ai-intern.pdf', import.meta.url)).toString('base64');
  const imported = await extractResumeProfileLocally(aiResume);
  const listing = JSON.parse(fs.readFileSync(new URL('./fixtures/sap-ai-scientist-intern.json', import.meta.url), 'utf8'));
  const fit = scoreOpportunity(listing, {
    userName: imported.name,
    userBio: imported.bio,
    applicationProfile: {
      skills: imported.skills,
      experience: imported.experience,
      school: imported.school,
      degree: imported.degree,
    },
  }, { roles: 'AI Scientist', where: 'Palo Alto' });
  assert.equal(imported.name, 'Morgan Lee');
  assert.equal(imported.degree, 'MSc Computer Science');
  assert.match(imported.skills, /Python.*Machine Learning.*PyTorch/);
  assert.equal(fit.label, 'Strong match');
  assert.ok(fit.evidence.some(item => item.includes('Python, Machine Learning')));
  assert.ok(fit.evidence.some(item => item.includes('Target role: AI Scientist')));
  assert.equal(listing.activeVerifiedOn, '2026-12-08');
  assert.equal(fetchCalls, 0, 'resume import and fit matching stay local');

  const imageOnly = Buffer.from('%PDF-1.4\n%%EOF').toString('base64');
  await assert.rejects(
    () => extractResumeProfileLocally(imageOnly),
    /no readable selectable text.*not uploaded anywhere/i,
  );
  await assert.rejects(() => extractPdfText('not-base64'), /not a readable PDF/);
  console.log('Local resume import tests passed.');
} finally {
  globalThis.fetch = previousFetch;
}
