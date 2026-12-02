// Gemini provider for "own API key" mode (Gemini API over fetch). Same interface as anthropic.js / openai.js.
const API = 'https://generativelanguage.googleapis.com/v1beta';

// Free-tier capacity changes hour to hour ("model is experiencing high demand"). If the chosen model is
// overloaded or rate-limited, try these aliases next; they always point at Google's current Flash models.
const FALLBACKS = ['gemini-flash-latest', 'gemini-flash-lite-latest'];

const retryable = status => status === 0 || status === 429 || status >= 500;

function toContents(parts) {
  const out = [];
  for (const p of parts) if (p.type === 'pdf') out.push({ inline_data: { mime_type: 'application/pdf', data: p.data } });
  for (const p of parts) if (p.type === 'text') out.push({ text: p.text });
  return [{ role: 'user', parts: out }];
}

function friendly(status, detail, model) {
  if (status === 0) return 'Gemini took too long to answer. Try again.';
  if (status === 401 || status === 403 || (status === 400 && /api key/i.test(detail || ''))) return 'Google rejected this API key. Check it in Settings.';
  if (status === 404) return `Model "${model}" isn't available to this key. Pick another model in Settings.`;
  if (status === 429) return 'Gemini free-tier limit reached. Wait a minute and try again (daily limits reset at midnight Pacific time).';
  if (status >= 500) return 'Gemini is overloaded right now. Try again in a minute.';
  return `Gemini: ${detail || `HTTP ${status}`}`;
}

async function call(path, { apiKey, method = 'POST', body, timeout, model }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch (err) {
    const e = new Error(err.name === 'AbortError' ? friendly(0) : "Couldn't reach Gemini. Check your connection.");
    e.status = 0;
    throw e;
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = await res.json(); } catch (_) { /* non-JSON error page */ }
  if (!res.ok) {
    const e = new Error(friendly(res.status, data?.error?.message, model));
    e.status = res.status;
    throw e;
  }
  return data;
}

function textOf(data) {
  if (data.promptFeedback?.blockReason) {
    throw Object.assign(new Error('Gemini blocked this request. Try rewording your ask.'), { status: 400 });
  }
  const c = data.candidates?.[0];
  if (!c) throw Object.assign(new Error('Gemini returned no answer. Try again.'), { status: 500 });
  if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION'].includes(c.finishReason)) {
    throw Object.assign(new Error('Gemini declined to write this one. Try rewording your ask.'), { status: 400 });
  }
  return (c.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
}

/**
 * Returns { text, usedWebSearch, modelUsed }. Web search uses Gemini's Google Search grounding.
 */
export async function complete({ apiKey, model, system, parts, webSearch = false, timeout = 90_000 }) {
  const models = [...new Set([model, ...FALLBACKS].filter(Boolean))];
  const perAttempt = Math.min(timeout, webSearch ? 60_000 : 40_000);
  let lastErr;
  for (const m of models) {
    const attempt = async withSearch => {
      const body = { system_instruction: { parts: [{ text: system }] }, contents: toContents(parts) };
      if (withSearch) body.tools = [{ google_search: {} }];
      const data = await call(`/models/${encodeURIComponent(m)}:generateContent`, { apiKey, body, timeout: perAttempt, model: m });
      return { text: textOf(data), usedWebSearch: withSearch, modelUsed: data.modelVersion || m };
    };
    try {
      try {
        return await attempt(webSearch);
      } catch (err) {
        // Search grounding isn't available on every model or tier; research still works from the profile.
        if (webSearch && (err.status === 400 || err.status === 429)) return await attempt(false);
        throw err;
      }
    } catch (err) {
      lastErr = err;
      if (!retryable(err.status)) throw err; // bad key or bad request: another model won't help
    }
  }
  throw lastErr;
}

export async function testKey({ apiKey, model }) {
  try {
    const m = await call(`/models/${encodeURIComponent(model)}`, { apiKey, method: 'GET', timeout: 20_000, model });
    return { ok: true, detail: m.displayName || model };
  } catch (err) {
    return { ok: false, detail: err.message };
  }
}
