import assert from 'node:assert/strict';
import {
  buildOpportunitySearches, createColdEmailDraft, extractOpportunity,
  getOpportunities, saveOpportunity, updateOpportunity, deleteOpportunity,
  getOpportunitySearches, saveOpportunitySearch, deleteOpportunitySearch, scoreOpportunity, opportunitiesToCsv,
} from '../../extension/lib/opportunities.js';

const storage = {};
const previousChrome = globalThis.chrome;
globalThis.chrome = {
  storage: {
    local: {
      async get(key) {
        return { [key]: storage[key] };
      },
      async set(value) {
        Object.assign(storage, value);
      },
    },
  },
};

try {
  const graph = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [{
      '@type': 'JobPosting',
      title: 'Machine Learning Engineer Intern',
      hiringOrganization: { '@type': 'Organization', name: 'NVIDIA' },
      jobLocation: { address: { addressLocality: 'Santa Clara', addressRegion: 'CA', addressCountry: 'US' } },
      description: '<p>Build Python and machine learning systems with RAG and evaluation.</p>',
      employmentType: ['INTERN', 'FULL_TIME'],
      datePosted: '2026-11-01',
      url: '/careers/ml-intern?utm_source=search',
    }],
  });
  const listing = extractOpportunity(['{bad json', graph], 'https://jobs.example.test/view/123');
  assert.equal(listing.title, 'Machine Learning Engineer Intern');
  assert.equal(listing.company, 'NVIDIA');
  assert.equal(listing.location, 'Santa Clara, CA, US');
  assert.equal(listing.description, 'Build Python and machine learning systems with RAG and evaluation.');
  assert.equal(listing.url, 'https://jobs.example.test/careers/ml-intern');
  assert.equal(extractOpportunity(['{"@type":"Organization","name":"Example"}'], 'https://example.test/'), null);
  assert.throws(() => extractOpportunity([graph], 'http://jobs.example.test/view/123'), /HTTPS/);

  const fit = scoreOpportunity(listing, {
    applicationProfile: { skills: 'Python, machine learning' },
    userBio: 'I build RAG systems',
  }, { roles: 'Machine Learning Engineer', where: 'Santa Clara' });
  assert.ok(fit.score >= 65);
  assert.ok(fit.evidence.some(item => item.includes('Python')));
  const noProfile = scoreOpportunity(listing, {}, {});
  assert.equal(noProfile.score, null);

  const searches = buildOpportunitySearches({
    roles: 'SDE, AI internship',
    companies: 'NVIDIA, startups',
    location: 'Bengaluru',
    when: 'Summer 2027',
  });
  assert.equal(searches.length, 4);
  assert.ok(searches.every(search => new URL(search.url).protocol === 'https:'));
  assert.ok(searches.some(search => new URL(search.url).hostname === 'www.linkedin.com'));
  assert.ok(decodeURIComponent(searches[0].url).includes('NVIDIA'));
  assert.ok(searches.some(search => decodeURIComponent(search.url).includes('jobs.ashbyhq.com')));
  assert.throws(() => buildOpportunitySearches({ roles: '', companies: '' }), /role or company/);

  const draft = createColdEmailDraft(listing, {
    userName: 'Aarav Shah',
    userBio: 'I build retrieval-augmented generation systems.',
  }, 'Riya Sharma');
  assert.match(draft, /Subject: Interest in Machine Learning Engineer Intern at NVIDIA/);
  assert.match(draft, /Hello Riya Sharma,/);
  assert.match(draft, /retrieval-augmented generation/);
  assert.match(draft, /https:\/\/jobs\.example\.test\/careers\/ml-intern/);
  assert.doesNotMatch(draft, /I have \d+ years|I was referred|we spoke/i);

  const saved = await saveOpportunity({ ...listing, status: 'applied', emailDraft: draft });
  await saveOpportunity({ ...listing, title: 'ML Engineer Intern (updated)' });
  assert.equal((await getOpportunities()).length, 1);
  assert.equal((await getOpportunities())[0].id, saved.id);
  assert.equal((await getOpportunities())[0].status, 'applied');
  assert.equal((await getOpportunities())[0].emailDraft, draft);
  await updateOpportunity(saved.id, { status: 'interviewing' });
  assert.equal((await getOpportunities())[0].status, 'interviewing');
  await deleteOpportunity(saved.id);
  assert.equal((await getOpportunities()).length, 0);

  const search = await saveOpportunitySearch({ roles: 'SDE intern', location: 'Remote' });
  await saveOpportunitySearch({ roles: 'Data analyst', location: 'London' });
  const updatedSearch = await saveOpportunitySearch({ roles: 'SDE intern', location: 'Remote' });
  assert.equal((await getOpportunitySearches()).length, 2);
  assert.equal(updatedSearch.id, search.id);
  await deleteOpportunitySearch(search.id);
  assert.equal((await getOpportunitySearches()).length, 1);

  const csv = opportunitiesToCsv([{ ...listing, title: 'Engineer, ML', emailDraft: 'Hello\nTeam' }]);
  assert.match(csv, /"Engineer, ML"/);
  assert.match(csv, /"Hello\nTeam"/);

  console.log('Opportunity discovery tests passed.');
} finally {
  if (previousChrome === undefined) delete globalThis.chrome;
  else globalThis.chrome = previousChrome;
}
