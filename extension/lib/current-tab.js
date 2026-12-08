export async function resolveCurrentTabUrl(tabId, knownUrl, scripting) {
  if (knownUrl) return knownUrl;
  if (!Number.isInteger(tabId) || typeof scripting?.executeScript !== 'function') return '';
  try {
    const [page] = await scripting.executeScript({
      target: { tabId },
      func: () => location.href,
    });
    return typeof page?.result === 'string' ? page.result : '';
  } catch {
    return '';
  }
}
