// Injected only after the user grants access to the active site's origin.
(() => {
  if (window.__conectereFormAssist) return;
  window.__conectereFormAssist = true;

  const fields = new Map();
  let nextId = 0;
  const visible = el => {
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0;
  };
  const labelFor = el => {
    const root = el.getRootNode();
    const labelled = (el.getAttribute('aria-labelledby') || '').split(/\s+/)
      .map(id => root.getElementById?.(id)?.innerText || document.getElementById(id)?.innerText || '').join(' ');
    const labels = [...(el.labels || [])].map(label => label.innerText || '').join(' ')
      || el.closest('label')?.innerText || '';
    return [labels, labelled, el.getAttribute('aria-label'), el.getAttribute('autocomplete'),
      el.getAttribute('placeholder'), el.getAttribute('name'), el.id, el.getAttribute('data-testid')]
      .filter(Boolean).join(' ').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  };
  const knownProfileField = label => /\b(email|e-mail|phone|mobile|telephone|first name|given name|last name|family name|surname|full name|name|linkedin|github|portfolio|personal website|website url|employer|organization|company|job title|current title|current role|position title|university|college|school|institution|degree|qualification|field of study|major|city|location|current address|country|skills|experience|professional summary|work history|about me)\b/i.test(label);
  const matchValue = (label, profile) => {
    const text = label.toLowerCase();
    if (/\b(password|passcode|social security|ssn|national id|national insurance|passport|government id|tax id|date of birth|birth date|bank|credit card|work authorization|visa status|medical|health)\b/.test(text)) return '';
    if (/\b(reference|referee|emergency contact|next of kin|supervisor|recruiter|hiring manager|previous employer|former employer)\b/.test(text)) return '';
    if (/\b(years? of experience|experience years|total experience)\b/.test(text)) return '';
    if (/\b(email|e-mail)\b/.test(text)) return profile.email;
    if (/\b(phone|mobile|telephone)\b/.test(text)) return profile.phone;
    if (/\b(first|given)\s+name\b/.test(text)) return profile.firstName;
    if (/\b(last|family|sur)\s*name\b/.test(text)) return profile.lastName;
    if (/\blinkedin\b/.test(text)) return profile.linkedin;
    if (/\bgithub\b/.test(text)) return profile.github;
    if (/\bportfolio\b|personal website|website url/.test(text)) return profile.portfolio;
    if (/\b(current employer|current company|employer name|organization)\b/.test(text)) return profile.employer;
    if (/\b(current (?:job )?title|current role|current position)\b/.test(text)) return profile.title;
    if (/\b(university|college|school|institution)\b/.test(text)) return profile.school;
    if (/\b(degree|qualification|field of study|major)\b/.test(text)) return profile.degree;
    if (/\blocation\b/.test(text)) return profile.location;
    if (/\b(skills|technologies|technical skills)\b/.test(text)) return profile.skills;
    if (/\b(work experience|professional experience|experience summary|professional summary|work history|about me)\b/.test(text)) return profile.experience || profile.bio;
    if (/\b(company|school|employer|organization|project|product|job|position|team|contact|user) name\b/.test(text)) return '';
    if (/\b(full|your)\s+name\b|\bname\b/.test(text)) return profile.name;
    return '';
  };
  const candidateFields = () => {
    const found = new Set();
    const visit = root => {
      for (const el of root.querySelectorAll('*')) {
        if (el.matches('input, textarea, select, [role="textbox"], [contenteditable="true"]')) found.add(el);
        if (el.shadowRoot) visit(el.shadowRoot);
      }
    };
    visit(document);
    return [...found]
    .filter(el => el.form || el.closest('[role="form"]') || knownProfileField(labelFor(el)))
    .filter(el => visible(el) && !el.disabled && !el.readOnly && !el.closest('[hidden]'))
    .filter(el => {
      if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return true;
      if (!['INPUT'].includes(el.tagName)) return false;
      return !['hidden', 'password', 'file', 'submit', 'button', 'reset', 'image', 'checkbox', 'radio']
        .includes((el.type || '').toLowerCase());
    });
  };

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'CONECTERE_SCAN_FORM') {
      const { name = '', applicationProfile = {}, links = {} } = message.profile || {};
      const nameParts = name.trim().split(/\s+/);
      const profile = {
        ...applicationProfile,
        name,
        firstName: nameParts[0] || '',
        lastName: nameParts.length > 1 ? nameParts.slice(1).join(' ') : '',
        linkedin: links.linkedin || '',
        github: links.github || '',
        portfolio: links.portfolio || '',
      };
      fields.clear();
      nextId = 0;
      const found = candidateFields().map(el => {
        const id = `field-${++nextId}`;
        fields.set(id, el);
        const label = labelFor(el) || `Unlabelled ${el.tagName.toLowerCase()}`;
        const value = matchValue(label, profile);
        const existingValue = el.isContentEditable ? el.innerText : (el.value || '');
        return { id, label, type: el.tagName.toLowerCase(), value, matched: Boolean(value), empty: !String(existingValue).trim() };
      });
      sendResponse({ ok: true, fields: found });
      return false;
    }

    if (message?.type === 'CONECTERE_FILL_FORM') {
      const results = [];
      for (const { id, value } of message.fields || []) {
        const el = fields.get(id);
        if (!el?.isConnected || el.disabled || el.readOnly || !visible(el)) {
          results.push({ id, filled: false });
          continue;
        }
        if (el.isContentEditable) {
          el.textContent = value;
        } else if (el.tagName === 'SELECT') {
          const option = [...el.options].find(item => item.text.trim().toLowerCase() === value.trim().toLowerCase()
            || item.value.trim().toLowerCase() === value.trim().toLowerCase());
          if (!option) { results.push({ id, filled: false }); continue; }
          el.value = option.value;
        } else {
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
        }
        el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
        results.push({ id, filled: true });
      }
      sendResponse({ ok: true, results });
      return false;
    }
    return false;
  });
})();
