function normalizedEndpoint(baseUrl) {
  let url;
  try {
    url = new URL(String(baseUrl || '').trim());
  } catch {
    throw new Error('Enter a valid OpenAI-compatible API base URL.');
  }
  const localHttp = url.protocol === 'http:'
    && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !localHttp) {
    throw new Error('The custom API URL must use HTTPS. HTTP is allowed only for localhost or 127.0.0.1.');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('The custom API URL cannot include credentials, a query, or a fragment.');
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/chat/completions`.replace(/^\/\//, '/');
  return url;
}

export function otherProviderOrigin(baseUrl) {
  return `${normalizedEndpoint(baseUrl).origin}/*`;
}

function textFrom(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('The compatible API returned an unreadable response.');
  }
  const choice = data.choices?.[0];
  if (!choice) throw new Error('The compatible API returned no response choices.');
  if (choice.message?.refusal) throw new Error('The compatible model declined to answer. Try rewording your request.');
  const content = choice.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.filter(part => part.type === 'text').map(part => part.text || '').join('');
  }
  throw new Error('The compatible API returned no readable text.');
}

async function call({ baseUrl, apiKey, model, system, text, maxTokens = 2048, timeout = 90_000 }) {
  const endpoint = normalizedEndpoint(baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          ...(system ? [{ role: 'system', content: system }] : []),
          { role: 'user', content: text },
        ],
        max_tokens: maxTokens,
      }),
      signal: controller.signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('The compatible provider took too long to answer. Try again.');
    throw new Error("Couldn't reach the compatible provider. Check the API URL and your connection.");
  } finally {
    clearTimeout(timer);
  }

  let data;
  try { data = await response.json(); } catch { data = null; }
  if (!response.ok) {
    const detail = data?.error?.message || data?.message || `HTTP ${response.status}`;
    if (response.status === 401 || response.status === 403) throw new Error('The compatible provider rejected this API key or model access.');
    if (response.status === 404) throw new Error(`The compatible API endpoint or model was not found. Check the base URL and model name. (${detail})`);
    if (response.status === 429) throw new Error(`The compatible provider is rate-limiting this key. Try again later. (${detail})`);
    throw new Error(`Compatible API error: ${detail}`);
  }
  return data;
}

export async function complete({ baseUrl, apiKey, model, system, parts, timeout = 90_000 }) {
  if (parts.some(part => part.type === 'pdf')) {
    throw new Error('This OpenAI-compatible adapter sends text only. Remove the resume PDF or use a provider that supports PDF input.');
  }
  const text = parts.filter(part => part.type === 'text').map(part => part.text).join('\n');
  const data = await call({ baseUrl, apiKey, model, system, text, timeout });
  return { text: textFrom(data), usedWebSearch: false, modelUsed: data.model || model };
}

export async function testKey({ baseUrl, apiKey, model }) {
  try {
    const data = await call({
      baseUrl, apiKey, model,
      system: 'Reply with the single word OK.',
      text: 'OK',
      maxTokens: 8,
      timeout: 20_000,
    });
    textFrom(data);
    return { ok: true, detail: data.model || model };
  } catch (error) {
    return { ok: false, detail: error.message };
  }
}
