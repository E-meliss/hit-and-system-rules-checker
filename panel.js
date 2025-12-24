
const listEl = document.getElementById('list');
const detailEl = document.getElementById('detail');
const qEl = document.getElementById('q');
const clearEl = document.getElementById('clear');

const TARGET_URL_PART = 'https://hit.api.useinsider.com/hit';

const state = {
  hits: [],
  filter: '',
  selectedHit: null
};

const escapeText = (v) => (v == null ? '' : String(v));

const looksLikeBase64 = (str) => {
  if (typeof str !== 'string') return false;
  const s = str.trim();
  if (s.length < 16) return false;
  if (s.length % 4 !== 0) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(s);
};

const safeAtobUtf8 = (b64) => {
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
};

const decodeAndPrettyJson = (b64) => {
  const decoded = safeAtobUtf8(b64);
  try {
    return JSON.stringify(JSON.parse(decoded), null, 2);
  } catch {
    return decoded;
  }
};

const extractBase64Candidates = (raw) => {
  const out = [];
  const text = (raw || '').trim();
  if (!text) return out;

  try {
    const params = new URLSearchParams(text);
    for (const [k, v] of params.entries()) {
      if (looksLikeBase64(v)) out.push({ path: `form.${k}`, b64: v });
    }
  } catch {}

  try {
    const obj = JSON.parse(text);
    const walk = (val, path) => {
      if (typeof val === 'string' && looksLikeBase64(val)) {
        out.push({ path, b64: val });
      } else if (Array.isArray(val)) {
        val.forEach((v, i) => walk(v, `${path}[${i}]`));
      } else if (val && typeof val === 'object') {
        Object.entries(val).forEach(([k, v]) =>
          walk(v, path ? `${path}.${k}` : k)
        );
      }
    };
    walk(obj, '');
  } catch {}

  if (looksLikeBase64(text)) out.push({ path: 'raw', b64: text });

  return out;
};

const showDetail = (hit) => {
  state.selectedHit = hit;
  detailEl.classList.remove('muted');

  const meta = [
    `METHOD: ${hit.method}`,
    `URL: ${hit.url}`,
    `STATUS: ${hit.status ?? '?'}`,
    hit.meta?.eventName ? `EVENT: ${hit.meta.eventName}` : '',
    hit.meta?.userId ? `USER: ${hit.meta.userId}` : '',
    hit.meta?.currentUrl ? `CURRENT_URL: ${hit.meta.currentUrl}` : ''
  ].filter(Boolean).join('\n');

  detailEl.innerHTML = `
    <div style="margin-bottom:8px; display:flex; gap:8px;">
      <button id="copyDecoded">Copy decoded</button>
    </div>
    <pre>${escapeText(meta)}

--- REQUEST BODY (raw) ---
${escapeText(hit.requestBodyRaw)}

--- DECODED ---
${(hit.decoded || []).join('\n\n')}
</pre>
  `;

  document.getElementById('copyDecoded').onclick = () => {
    const text = (hit.decoded || []).join('\n\n');
    navigator.clipboard.writeText(text);
  };
};

const render = () => {
  listEl.innerHTML = '';
  const filtered = state.hits.filter((h) => {
    const f = state.filter.toLowerCase();
    if (!f) return true;
    return (
      h.url.toLowerCase().includes(f) ||
      h.meta?.eventName?.toLowerCase().includes(f) ||
      h.meta?.userId?.toLowerCase().includes(f) ||
      (h.decoded || []).join('\n').toLowerCase().includes(f)
    );
  });

  if (!filtered.length) {
    listEl.innerHTML = `<div class="row muted">No hits</div>`;
    return;
  }

  filtered.forEach((hit) => {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `
      <div><b>${hit.method}</b> <span class="muted">${hit.url}</span></div>
      <div class="muted">
        ${hit.meta?.eventName || ''} ${hit.meta?.userId ? '• ' + hit.meta.userId : ''}
      </div>
      <div class="muted">
        Status: ${hit.status ?? '?'} <span class="pill">decoded: ${hit.decoded?.length || 0}</span>
      </div>
    `;
    row.onclick = () => showDetail(hit);
    listEl.appendChild(row);
  });
};

qEl.oninput = () => {
  state.filter = qEl.value || '';
  render();
};

clearEl.onclick = () => {
  state.hits = [];
  state.selectedHit = null;
  detailEl.textContent = 'Select a hit…';
  detailEl.classList.add('muted');
  render();
};

chrome.devtools.network.onRequestFinished.addListener((req) => {
  const url = req?.request?.url || '';
  if (!url.includes(TARGET_URL_PART)) return;

  const body = req?.request?.postData?.text || '';
  const candidates = extractBase64Candidates(body);

  const decoded = candidates.map((c) => `# ${c.path}\n${decodeAndPrettyJson(c.b64)}`);

  let meta = {};
  try {
    const parsed = JSON.parse(decoded[0].replace(/^#.*\n/, ''));
    meta = {
      eventName: parsed.event,
      userId: parsed.user_id,
      currentUrl: parsed.current_url
    };
  } catch {}

  state.hits.unshift({
    ts: Date.now(),
    method: req.request.method,
    url,
    status: req.response.status,
    requestBodyRaw: body,
    decoded: decoded.length ? decoded : ['(no base64 found)'],
    meta
  });

  render();
});

render();
