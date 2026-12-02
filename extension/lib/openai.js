// OpenAI provider for "own API key" mode (Responses API over fetch). Same interface as anthropic.js.
const API = 'https://api.openai.com/v1';

function toInput(parts) {
  const content = [];
  for (const p of parts) {
    if (p.type === 'pdf') content.push({ type: 'input_file', filename: p.name || 'resume.pdf', file_data: `data:application/pdf;base64,${p.data}` });
  }
  for (const p of parts) {
    if (p.type === 'text') content.push({ type: 'input_text', text: p.text });
  }
  return [{ role: 'user', content }];
}

function friendlyStatus(status, detail, model) {
  if (status === 401) return 'OpenAI rejected this API key. Check it in Settings.';
  if (status === 403) return `This API key can't use ${model}. Pick another model in Settings.`;
  if (status === 404) return `Model "${model}" wasn't found. Check the model name in Settings.`;
  if (status === 429) return detail && /quota|billing/i.test(detail) ? `OpenAI: ${detail}` : 'OpenAI is rate-limiting this key. Wait a moment and try again.';
  if (status >= 500) return 'OpenAI is having trouble right now. Try again in a minute.';
  return `OpenAI: ${detail || `HTTP ${status}`}`;
}

async function call(path, { apiKey, method = 'POST', body, timeout, model }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch (err) {
    throw new Error(err.name === 'AbortError' ? 'OpenAI took too long to answer. Try again.' : "Couldn't reach OpenAI. Check your connection.");
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = await res.json(); } catch (_) { /* non-JSON error page */ }
  if (!res.ok) {
    const err = new Error(friendlyStatus(res.status, data?.error?.message, model));
    err.status = res.status;
    throw err;
  }
  return data;
}

function outputText(data) {
  if (typeof data.output_text === 'string') return data.output_text;
  let text = '';
  for (const item of data.output || []) {
    if (item.type !== 'message') continue;
    for (const c of item.content || []) {
      if (c.type === 'output_text') text += c.text;
      if (c.type === 'refusal') throw new Error('OpenAI declined to write this one. Try rewording your ask.');
    }
  }
  return text;
}

export async function complete({ apiKey, model, system, parts, webSearch = false, timeout = 90_000 }) {
  const run = async (withSearch) => {
    const body = { model, instructions: system, input: toInput(parts) };
    if (withSearch) body.tools = [{ type: 'web_search' }];
    const data = await call('/responses', { apiKey, body, timeout, model });
    return { text: outputText(data), usedWebSearch: withSearch };
  };
  try {
    return await run(webSearch);
  } catch (err) {
    // Some models/accounts don't have the web search tool; fall back to profile-only research.
    if (webSearch && err.status === 400) return run(false);
    throw err;
  }
}

export async function testKey({ apiKey, model }) {
  try {
    await call(`/models/${encodeURIComponent(model)}`, { apiKey, method: 'GET', timeout: 20_000, model });
    return { ok: true, detail: model };
  } catch (err) {
    return { ok: false, detail: err.message };
  }
}
