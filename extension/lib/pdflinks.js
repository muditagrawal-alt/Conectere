// Finds the links inside a PDF resume (GitHub, portfolio, LinkedIn…) locally, with no AI call and no library.
// Hyperlinks live in /URI entries, which modern PDFs (LaTeX, Word, Google Docs) usually keep in compressed
// object streams, so FlateDecode streams are inflated with the browser's DecompressionStream first.

const MAX_STREAMS = 600;
const MAX_STREAM_BYTES = 2_000_000;

async function inflate(bytes) {
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500));
    return new Uint8Array(await Promise.race([new Response(stream).arrayBuffer(), timeout]));
  } catch (_) {
    return null; // corrupt or not really Flate data: skip this stream
  }
}

function pdfStringToText(raw) {
  return raw.replace(/\\([()\\])/g, '$1').replace(/\\\r?\n/g, '');
}

export async function extractPdfLinks(base64) {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  // latin1 keeps a 1:1 mapping between bytes and characters, so string offsets are byte offsets.
  const decode = b => new TextDecoder('latin1').decode(b);
  const whole = decode(bytes);
  const texts = [whole];

  const streamRe = /(?<!end)stream\r?\n/g; // "endstream" also contains "stream"; skip it
  let m;
  let count = 0;
  while ((m = streamRe.exec(whole)) && count < MAX_STREAMS) {
    const start = m.index + m[0].length;
    let end = whole.indexOf('endstream', start);
    if (end === -1) break;
    streamRe.lastIndex = end + 'endstream'.length;
    const dict = whole.slice(Math.max(0, m.index - 400), m.index);
    const ownDict = dict.slice(dict.lastIndexOf('<<'));
    // The decompressor rejects trailing bytes, so cut the stream at its declared /Length (or trim the EOL).
    const declared = Number((ownDict.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/) || [])[1]);
    if (declared > 0 && start + declared <= end) end = start + declared;
    while (end > start && (bytes[end - 1] === 0x0a || bytes[end - 1] === 0x0d)) end--;
    if (/FlateDecode/.test(ownDict) && end - start < MAX_STREAM_BYTES) {
      const out = await inflate(bytes.subarray(start, end));
      if (out) texts.push(decode(out));
      count++;
    }
  }

  const urls = new Set();
  for (const t of texts) {
    for (const u of t.matchAll(/\/URI\s*\(((?:\\.|[^\\)])*)\)/g)) urls.add(pdfStringToText(u[1]).trim());
  }
  return [...urls].filter(u => /^(?:https?:\/\/|mailto:|www\.)/i.test(u));
}

// Sorts links into the fields the extension uses.
export function classifyLinks(urls) {
  const out = { github: '', portfolio: '', linkedin: '', other: '' };
  const others = [];
  for (const raw of urls) {
    const url = raw.startsWith('www.') ? `https://${raw}` : raw;
    let host = '';
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (_) { continue; }
    if (url.startsWith('mailto:') || /^(?:tel|sms):/.test(url)) continue;
    if (host === 'github.com' && !out.github && /^https?:\/\/(?:www\.)?github\.com\/[^/]+\/?$/i.test(url)) out.github = url;
    else if (host === 'linkedin.com' && !out.linkedin && /\/in\//.test(url)) out.linkedin = url;
    else if (/github\.com|linkedin\.com|google\.com|drive\.google/.test(host)) continue; // repo links, docs: not profile links
    else others.push(url);
  }
  // A personal site is the first remaining link whose host looks personal (not a demo app of a project).
  const portfolio = others.find(u => /portfolio|\.me\b|\.dev\b|\.io\b|vercel\.app|netlify\.app|github\.io/i.test(u)) || '';
  out.portfolio = portfolio;
  const hf = others.find(u => /huggingface\.co/.test(u));
  out.other = hf || '';
  return out;
}
