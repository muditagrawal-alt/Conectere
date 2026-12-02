// Claude provider for "own API key" mode, using the official Anthropic SDK (vendored, see dev/package.json).
import Anthropic from '../vendor/anthropic-sdk.mjs';

// Models that accept server-side refusal fallbacks (`fallbacks: "default"`).
const FALLBACK_MODELS = /^claude-(?:opus-5|opus-5-5|fable-5|fable-5-1|fable-5-2|sonnet-5-5)$/;
// Models that take output_config.effort (not Haiku 4.5 / Sonnet 4.5 / older).
const EFFORT_MODELS = /^claude-(?:opus|sonnet|haiku|fable|mythos)-(?:5|4-[6-9])/;
// Models that take the dynamic-filtering web search tool; older ones get the basic version.
const WEB_SEARCH_2026 = /^claude-(?:opus-(?:5|4-[6-9])|sonnet-(?:5|4-6)|fable|mythos)/;

function client(apiKey, timeout) {
  // Runs in the extension's service worker; the key never leaves this browser except to api.anthropic.com.
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1, timeout });
}

function toContent(parts) {
  // Documents first, then text (recommended ordering for PDFs).
  const docs = parts.filter(p => p.type === 'pdf').map(p => ({
    type: 'document',
    source: { type: 'base64', media_type: 'application/pdf', data: p.data },
  }));
  const texts = parts.filter(p => p.type === 'text').map(p => ({ type: 'text', text: p.text }));
  return [...docs, ...texts];
}

export function friendlyError(err, model) {
  if (err instanceof Anthropic.AuthenticationError) return new Error('Anthropic rejected this API key. Check it in Settings.');
  if (err instanceof Anthropic.PermissionDeniedError) return new Error(`This API key can't use ${model}. Pick another model in Settings.`);
  if (err instanceof Anthropic.NotFoundError) return new Error(`Model "${model}" wasn't found. Check the model name in Settings.`);
  if (err instanceof Anthropic.RateLimitError) return new Error('Anthropic is rate-limiting this key. Wait a moment and try again.');
  if (err instanceof Anthropic.APIConnectionTimeoutError) return new Error('Claude took too long to answer. Try again.');
  if (err instanceof Anthropic.APIConnectionError) return new Error("Couldn't reach Anthropic. Check your connection.");
  if (err instanceof Anthropic.InternalServerError) return new Error('Anthropic is busy right now. Try again in a minute.');
  if (err instanceof Anthropic.BadRequestError) return new Error(`Anthropic: ${err.error?.error?.message || err.message}`);
  return err instanceof Error ? err : new Error(String(err));
}

/**
 * One request/response with Claude.
 * parts: [{type:'text', text}] and optionally [{type:'pdf', data}]
 * Returns { text, usedWebSearch }.
 */
export async function complete({ apiKey, model, system, parts, effort = 'low', webSearch = false, timeout = 90_000 }) {
  const c = client(apiKey, timeout);
  const base = { model, max_tokens: 16000, system };
  if (EFFORT_MODELS.test(model)) base.output_config = { effort };
  if (FALLBACK_MODELS.test(model)) {
    base.betas = ['server-side-fallback-2026-07-01'];
    base.fallbacks = 'default';
  }

  const run = async (withSearch) => {
    const params = { ...base };
    if (withSearch) {
      params.tools = [{
        type: WEB_SEARCH_2026.test(model) ? 'web_search_20260209' : 'web_search_20250305',
        name: 'web_search',
        max_uses: 3,
      }];
    }
    let messages = [{ role: 'user', content: toContent(parts) }];
    // A server-tool turn can pause; send it back unchanged so the server resumes it.
    for (let i = 0; i < 4; i++) {
      const res = params.betas
        ? await c.beta.messages.create({ ...params, messages })
        : await c.messages.create({ ...params, messages });
      if (res.stop_reason === 'refusal') {
        throw new Error('Claude declined to write this one. Try rewording your ask.');
      }
      if (res.stop_reason === 'pause_turn') {
        messages = [...messages, { role: 'assistant', content: res.content }];
        continue;
      }
      const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
      return { text, usedWebSearch: withSearch };
    }
    throw new Error('Research took too many steps. Try again.');
  };

  try {
    return await run(webSearch);
  } catch (err) {
    // Web search can be switched off for an organisation; research still works from the profile alone.
    if (webSearch && (err instanceof Anthropic.BadRequestError || err instanceof Anthropic.PermissionDeniedError)) {
      try { return await run(false); } catch (err2) { throw friendlyError(err2, model); }
    }
    throw friendlyError(err, model);
  }
}

// Cheap key check: looks up the model instead of generating anything.
export async function testKey({ apiKey, model }) {
  try {
    const m = await client(apiKey, 20_000).models.retrieve(model);
    return { ok: true, detail: m.display_name || model };
  } catch (err) {
    return { ok: false, detail: friendlyError(err, model).message };
  }
}
