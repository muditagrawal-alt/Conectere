(() => {
  if (globalThis.__conectereOpportunityAssistant) return;
  globalThis.__conectereOpportunityAssistant = true;

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== 'CONECTERE_READ_JOB_POSTING') return;
    const scripts = [];
    let total = 0;
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      const value = script.textContent || '';
      if (!value) continue;
      if (total + value.length > 500_000) break;
      scripts.push(value);
      total += value.length;
    }
    sendResponse({
      ok: true,
      url: location.href,
      title: document.title,
      jsonLdScripts: scripts,
    });
  });
})();
