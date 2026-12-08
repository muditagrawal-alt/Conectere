import assert from 'node:assert/strict';
import { findListDraftHit, shouldCarryMemberIdState } from '../../extension/lib/draft-matching.js';
import { resolveCurrentTabUrl } from '../../extension/lib/current-tab.js';

const requestedScripts = [];
const scripting = {
  async executeScript(options) {
    requestedScripts.push(options);
    return [{ result: 'https://jobs.example.test/ai-intern' }];
  },
};
assert.equal(await resolveCurrentTabUrl(42, '', scripting), 'https://jobs.example.test/ai-intern');
assert.equal(requestedScripts[0].target.tabId, 42);
assert.equal(await resolveCurrentTabUrl(42, 'https://jobs.example.test/cached', scripting), 'https://jobs.example.test/cached');
assert.equal(requestedScripts.length, 1, 'a known tab URL does not inject a script');
assert.equal(await resolveCurrentTabUrl(42, '', { executeScript: async () => { throw new Error('restricted tab'); } }), '',
  'a tab outside activeTab access fails safely');

const memberKey = 'https://www.linkedin.com/in/ACoAAbc123/';
const vanityKey = 'https://www.linkedin.com/in/alex-kim/';

assert.equal(shouldCarryMemberIdState({
  previousTabId: 10, currentTabId: 10, previousKey: memberKey, currentKey: vanityKey,
}), true, 'same-tab LinkedIn member-ID swaps carry the draft');
assert.equal(shouldCarryMemberIdState({
  previousTabId: 10, currentTabId: 11, previousKey: memberKey, currentKey: vanityKey,
  previousName: 'Neha Kapoor', currentName: 'Neha Kapoor',
}), false, 'a same-name profile in another tab is not an in-place member-ID URL swap');
assert.equal(shouldCarryMemberIdState({
  previousTabId: 10, currentTabId: 10, previousKey: vanityKey, currentKey: 'https://www.linkedin.com/in/other-person/',
}), false, 'switching profiles in one tab does not carry the old draft');

const acmeJob = ['job:https://www.linkedin.com/in/ACoAAcme/', {
  source: 'list',
  profile: { name: 'Alex Kim', headline: 'Talent Partner at Acme', currentTitle: 'Talent Partner', currentCompany: 'Acme' },
  message: 'Draft for Acme',
}];
const betaJob = ['job:https://www.linkedin.com/in/ACoABeta/', {
  source: 'list',
  profile: { name: 'Alex Kim', headline: 'Recruiting Lead at Beta', currentTitle: 'Recruiting Lead', currentCompany: 'Beta' },
  message: 'Draft for Beta',
}];

const target = {
  name: 'Alex Kim', headline: 'Recruiting Lead at Beta',
  currentTitle: 'Recruiting Lead', currentCompany: 'Beta',
};
assert.deepEqual(findListDraftHit([acmeJob, betaJob], vanityKey, target), betaJob,
  'a duplicate name is disambiguated with the current headline/company');
assert.equal(findListDraftHit([acmeJob], vanityKey, { name: 'Alex Kim' }), null,
  'name alone is not enough to adopt a draft');
assert.equal(findListDraftHit([betaJob, [
  'job:https://www.linkedin.com/in/ACoAOtherBeta/', { ...betaJob[1] },
]], vanityKey, target), null,
  'two equally corroborated drafts remain ambiguous and are not adopted');

console.log('Regression tests passed.');
