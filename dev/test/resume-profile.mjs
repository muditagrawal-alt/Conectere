import assert from 'node:assert/strict';
import { makeEngine } from '../../extension/lib/engine.js';

const responses = [
  JSON.stringify({
    name: 'Aarav Shah',
    email: 'a'.repeat(260),
    skills: 'x'.repeat(520),
    bio: 'A factual pitch',
    links: {
      github: 'javascript:alert(1)',
      portfolio: 'https://example.test/portfolio',
      linkedin: 'file:///private',
      other: 'https://example.test/other',
    },
  }),
  JSON.stringify({ name: 7, email: null, skills: [], links: {} }),
  'not JSON',
];
const requests = [];
const previousFetch = globalThis.fetch;

globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  requests.push({ url: String(url), body });
  const text = responses.shift();
  return new Response(JSON.stringify({
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-test',
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
  }), { status: 200, headers: { 'content-type': 'application/json' } });
};

try {
  const engine = makeEngine({
    engine: 'own',
    provider: 'anthropic',
    anthropicKey: 'test-key',
    anthropicModel: 'claude-opus-5-5',
    resumeBase64: 'JVBERi0xLjQ=',
    resumeFileName: 'resume.pdf',
    links: {},
    targets: {},
    noteLimit: 300,
  });
  const profile = await engine.extractResumeProfile();
  assert.equal(profile.name, 'Aarav Shah');
  assert.equal(profile.email.length, 254);
  assert.equal(profile.skills.length, 500);
  assert.equal(profile.links.github, '');
  assert.equal(profile.links.linkedin, '');
  assert.equal(profile.links.portfolio, 'https://example.test/portfolio');
  assert.equal(requests[0].body.messages[0].content[0].type, 'document');
  assert.equal(requests[0].body.messages[0].content[1].type, 'text');
  assert.match(requests[0].body.messages[0].content[1].text, /Do not guess or fill gaps/);
  await assert.rejects(() => engine.extractResumeProfile(), /No profile details could be read/);
  await assert.rejects(() => engine.extractResumeProfile(), /did not return readable profile details/);
  console.log('Resume profile extraction tests passed.');
} finally {
  globalThis.fetch = previousFetch;
}
