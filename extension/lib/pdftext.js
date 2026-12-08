// Small, local text extractor for selectable-text PDFs. It reads PDF content streams and ToUnicode
// maps directly; it does not upload the document or need a provider key. Scanned/image-only PDFs
// need OCR and are reported as unsupported instead of being guessed from metadata.

const MAX_PDF_BYTES = 4 * 1024 * 1024;
const MAX_STREAMS = 800;
const MAX_INFLATED_STREAM_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_INFLATED_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_TEXT = 250_000;

const latin1 = bytes => new TextDecoder('latin1').decode(bytes);

function decodeAscii85(bytes) {
  let input = latin1(bytes).replace(/\s/g, '');
  if (input.startsWith('<~')) input = input.slice(2);
  const output = [];
  let group = [];
  for (const char of input) {
    if (char === '~') break;
    if (char === 'z') {
      if (group.length) return null;
      output.push(0, 0, 0, 0);
      continue;
    }
    const code = char.charCodeAt(0);
    if (code < 33 || code > 117) continue;
    group.push(code - 33);
    if (group.length === 5) {
      const value = group.reduce((total, digit) => total * 85 + digit, 0);
      output.push((value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255);
      group = [];
    }
  }
  if (group.length === 1) return null;
  if (group.length > 1) {
    const count = group.length;
    while (group.length < 5) group.push(84);
    const value = group.reduce((total, digit) => total * 85 + digit, 0);
    const tail = [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
    output.push(...tail.slice(0, count - 1));
  }
  return Uint8Array.from(output);
}

async function inflateBounded(bytes, maximum = MAX_INFLATED_STREAM_BYTES) {
  try {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximum) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const out = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
    return out;
  } catch (_) {
    return null;
  }
}

function parseObjects(source, bytes) {
  const objects = new Map();
  const header = /(?:^|\n)(\d+)\s+(\d+)\s+obj\b/g;
  let match;
  let streamCount = 0;
  while ((match = header.exec(source)) && objects.size < 2500) {
    const id = Number(match[1]);
    const bodyStart = header.lastIndex;
    const streamAt = source.indexOf('stream', bodyStart);
    const endObj = source.indexOf('endobj', bodyStart);
    if (endObj < 0) break;
    if (streamAt < 0 || streamAt > endObj) {
      objects.set(id, { body: source.slice(bodyStart, endObj), stream: '' });
      header.lastIndex = endObj + 6;
      continue;
    }

    const dict = source.slice(bodyStart, streamAt);
    let dataStart = streamAt + 6;
    if (source[dataStart] === '\r') dataStart++;
    if (source[dataStart] === '\n') dataStart++;
    const declaredLength = Number((dict.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/) || [])[1]);
    let dataEnd = declaredLength > 0 && dataStart + declaredLength <= bytes.length
      ? dataStart + declaredLength
      : source.indexOf('endstream', dataStart);
    if (dataEnd < dataStart) {
      objects.set(id, { body: dict, stream: '' });
      header.lastIndex = endObj + 6;
      continue;
    }

    let streamText = '';
    if (streamCount < MAX_STREAMS && dataEnd - dataStart <= MAX_PDF_BYTES) {
      let payload = bytes.subarray(dataStart, dataEnd);
      while (payload.length && (payload.at(-1) === 10 || payload.at(-1) === 13)) payload = payload.subarray(0, payload.length - 1);
      const filters = [...dict.matchAll(/\/(ASCII85Decode|A85|FlateDecode|Fl)\b/g)].map(item => item[1]);
      if (filters.length) {
        streamCount++;
        // Decode after object scanning so the page map can be built in one pass.
        objects.set(id, { body: dict, filters, compressed: payload.slice(), stream: '' });
      } else {
        objects.set(id, { body: dict, stream: latin1(payload) });
      }
    } else objects.set(id, { body: dict, stream: '' });

    const streamEnd = source.indexOf('endstream', dataEnd);
    header.lastIndex = streamEnd >= 0 ? streamEnd + 9 : endObj + 6;
  }
  return objects;
}

function addObjectStreamEntries(objects) {
  for (const [id, object] of [...objects]) {
    if (!/\/Type\s*\/ObjStm\b/.test(object.body) || !object.stream) continue;
    const count = Number((object.body.match(/\/N\s+(\d+)/) || [])[1]);
    const first = Number((object.body.match(/\/First\s+(\d+)/) || [])[1]);
    if (!count || count > 500 || !Number.isFinite(first)) continue;
    const header = object.stream.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < count; i++) {
      const objectId = header[i * 2];
      const offset = header[i * 2 + 1];
      const nextOffset = header[(i + 1) * 2 + 1];
      if (!Number.isFinite(objectId) || !Number.isFinite(offset)) continue;
      const start = first + offset;
      const end = Number.isFinite(nextOffset) ? first + nextOffset : object.stream.length;
      if (!objects.has(objectId) && end >= start) objects.set(objectId, { body: object.stream.slice(start, end), stream: '' });
    }
  }
}

function parseCMap(source) {
  const map = new Map();
  let codeBytes = 2;
  const decodeUnicode = hex => {
    let out = '';
    for (let i = 0; i + 3 < hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
    return out;
  };
  for (const block of source.matchAll(/\d+\s+beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([\da-f]+)>\s*<([\da-f]+)>/gi)) {
      codeBytes = Math.max(codeBytes, pair[1].length / 2);
      map.set(pair[1].toUpperCase(), decodeUnicode(pair[2]));
    }
  }
  for (const block of source.matchAll(/\d+\s+beginbfrange([\s\S]*?)endbfrange/g)) {
    const range = /<([\da-f]+)>\s*<([\da-f]+)>\s*(<([\da-f]+)>|\[([^\]]*)\])/gi;
    for (const row of block[1].matchAll(range)) {
      const startHex = row[1].toUpperCase();
      const endHex = row[2].toUpperCase();
      codeBytes = Math.max(codeBytes, startHex.length / 2);
      const start = parseInt(startHex, 16);
      const end = parseInt(endHex, 16);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end - start > 2048) continue;
      if (row[4]) {
        const base = parseInt(row[4], 16);
        for (let code = start; code <= end; code++) {
          const sourceCode = code.toString(16).padStart(startHex.length, '0').toUpperCase();
          const destination = (base + code - start).toString(16).padStart(row[4].length, '0');
          map.set(sourceCode, decodeUnicode(destination));
        }
      } else {
        const values = [...row[5].matchAll(/<([\da-f]+)>/gi)];
        for (let index = 0; index <= end - start && index < values.length; index++) {
          const sourceCode = (start + index).toString(16).padStart(startHex.length, '0').toUpperCase();
          map.set(sourceCode, decodeUnicode(values[index][1]));
        }
      }
    }
  }
  return { map, codeBytes };
}

function references(source) {
  return [...source.matchAll(/(\d+)\s+\d+\s+R\b/g)].map(match => Number(match[1]));
}

function fontMapForPage(page, objects, cmapByFont) {
  let resources = page.body;
  const resourceRef = page.body.match(/\/Resources\s+(\d+)\s+\d+\s+R/);
  if (resourceRef) resources += ` ${objects.get(Number(resourceRef[1]))?.body || ''}`;
  const fontSection = resources.match(/\/Font\s*<<([\s\S]*?)>>/);
  let fontList = fontSection?.[1] || '';
  const indirectFontRef = resources.match(/\/Font\s+(\d+)\s+\d+\s+R/);
  if (indirectFontRef) fontList += ` ${objects.get(Number(indirectFontRef[1]))?.body || ''}`;
  const result = new Map();
  for (const entry of fontList.matchAll(/\/([\w#.-]+)\s+(\d+)\s+\d+\s+R/g)) {
    const font = objects.get(Number(entry[2]));
    const cmapRef = font?.body.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
    if (cmapRef) result.set(entry[1], cmapByFont.get(Number(cmapRef[1])));
  }
  return result;
}

function decodeLiteral(value) {
  const bytes = [];
  const inner = value.slice(1, -1);
  for (let i = 0; i < inner.length; i++) {
    let code = inner.charCodeAt(i) & 255;
    if (code !== 92) { bytes.push(code); continue; }
    const next = inner[++i];
    if (next === undefined) break;
    const escaped = { n: 10, r: 13, t: 9, b: 8, f: 12, '(': 40, ')': 41, '\\': 92 }[next];
    if (escaped !== undefined) { bytes.push(escaped); continue; }
    if (/[0-7]/.test(next)) {
      let octal = next;
      for (let count = 0; count < 2 && /[0-7]/.test(inner[i + 1] || ''); count++) octal += inner[++i];
      bytes.push(parseInt(octal, 8) & 255);
    } else if (next !== '\n' && next !== '\r') bytes.push(next.charCodeAt(0) & 255);
  }
  return new TextDecoder('windows-1252').decode(new Uint8Array(bytes));
}

function decodeHex(value, cmap) {
  const hex = value.slice(1, -1).replace(/\s/g, '').toUpperCase();
  const width = Math.max(2, cmap?.codeBytes * 2 || 4);
  let out = '';
  for (let i = 0; i < hex.length; i += width) {
    let code = hex.slice(i, i + width);
    if (code.length % 2) code += '0';
    const mapped = cmap?.map.get(code);
    if (mapped !== undefined) out += mapped;
    else if (width === 2) out += new TextDecoder('windows-1252').decode(Uint8Array.of(parseInt(code, 16)));
  }
  return out;
}

function decodeTextToken(token, cmap) {
  if (token.startsWith('<')) return decodeHex(token, cmap);
  if (token.startsWith('(')) return decodeLiteral(token);
  const parts = token.slice(1, -1).match(/<[\da-f\s]*>|\((?:\\.|[^\\)])*\)/gi) || [];
  return parts.map(part => part.startsWith('<') ? decodeHex(part, cmap) : decodeLiteral(part)).join('');
}

function readContent(stream, fonts) {
  let currentCMap = null;
  let text = '';
  const token = /\/([\w#.-]+)\s+[-+]?\d*\.?\d+\s+Tf\b|(<[\da-f\s]*>|\((?:\\.|[^\\)])*\)|\[[\s\S]*?\])\s*T(?:J|j)\b|\bET\b/gi;
  for (const match of stream.matchAll(token)) {
    if (match[1]) currentCMap = fonts.get(match[1]) || null;
    else if (match[2]) text += decodeTextToken(match[2], currentCMap);
    else text += '\n';
    if (text.length > MAX_TOTAL_TEXT) return text.slice(0, MAX_TOTAL_TEXT);
  }
  return text;
}

/** Extract selectable text from a base64 encoded PDF entirely inside the extension. */
export async function extractPdfText(base64) {
  if (typeof base64 !== 'string' || !base64) throw new Error('Choose a PDF resume first.');
  let decoded;
  try { decoded = atob(base64); } catch (_) { throw new Error('This file is not a readable PDF.'); }
  const bytes = Uint8Array.from(decoded, char => char.charCodeAt(0));
  if (bytes.length > MAX_PDF_BYTES) throw new Error('That PDF is over 4 MB.');
  const raw = latin1(bytes);
  if (!raw.startsWith('%PDF-')) throw new Error('This file is not a readable PDF.');
  const objects = parseObjects(raw, bytes);
  let totalInflatedBytes = 0;
  for (const object of objects.values()) {
    if (!object.compressed) continue;
    let data = object.compressed;
    for (const filter of object.filters || []) {
      if (filter === 'ASCII85Decode' || filter === 'A85') data = decodeAscii85(data);
      else if (filter === 'FlateDecode' || filter === 'Fl') {
        data = data && await inflateBounded(data, Math.min(MAX_INFLATED_STREAM_BYTES, MAX_TOTAL_INFLATED_BYTES - totalInflatedBytes));
      }
      else data = null;
      if (!data) break;
    }
    if (data && totalInflatedBytes + data.byteLength <= MAX_TOTAL_INFLATED_BYTES) {
      object.stream = latin1(data);
      totalInflatedBytes += data.byteLength;
    }
    delete object.compressed;
    delete object.filters;
  }
  addObjectStreamEntries(objects);

  const cmapByFont = new Map();
  for (const [id, object] of objects) {
    if (/\/Type\s*\/Font\b/.test(object.body)) {
      const cmapRef = object.body.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
      const cmapText = cmapRef && objects.get(Number(cmapRef[1]))?.stream;
      if (cmapText) cmapByFont.set(Number(cmapRef[1]), parseCMap(cmapText));
    }
  }

  let text = '';
  for (const page of objects.values()) {
    if (!/\/Type\s*\/Page\b/.test(page.body)) continue;
    const fonts = fontMapForPage(page, objects, cmapByFont);
    const contentIds = [];
    const contentArray = page.body.match(/\/Contents\s*\[([\s\S]*?)\]/);
    if (contentArray) contentIds.push(...references(contentArray[1]));
    else {
      const contentRef = page.body.match(/\/Contents\s+(\d+)\s+\d+\s+R/);
      if (contentRef) contentIds.push(Number(contentRef[1]));
    }
    for (const id of contentIds) {
      const content = objects.get(id)?.stream;
      if (content) text += `${readContent(content, fonts)}\n`;
      if (text.length > MAX_TOTAL_TEXT) return text.slice(0, MAX_TOTAL_TEXT);
    }
  }
  return text.replace(/[\t\f\v ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
