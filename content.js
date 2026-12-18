// DM Exporter for X (XChat) - runs in the page's own JS world (MAIN) so it can
// read React's internal fiber tree.
//
// Where things are (found with diag.js, Dec 2026):
//   - XChat renders inside an open shadow root, host [data-testid="xchatEmbedRoute"]
//   - scroll area      : [data-testid="dm-message-scroller"] (role="log")
//   - one message      : [data-testid="message-<uuid>"]
//   - its text         : [data-testid="message-text-<uuid>"]
//   - its data (React) : an object { id: "<uuid>", sender: { userId… }, messageText,
//                        sequenceNumber, … } in the props of the fibers above the row.
//                        XChat is Kotlin compiled to JS: some field names are minified.
(() => {
  if (window.__xdmx) return;

  const S = (window.__xdmx = { msgs: new Map(), running: false, debugShape: null, loaders: new Set(), textKey: null });
  const VERSION = '1.1.0'; // keep in step with manifest.json
  const FR = /^fr\b/i.test(navigator.language || '');
  const T = FR
    ? { noList: 'Zone des messages introuvable : ouvre une conversation.', loading: (n, k) => `Remontée... ${n} messages${k ? ` (vérif ${k}/4)` : ''}`, done: (n, r) => `Terminé : ${n} messages (${r} avec données React). Exporte.`, me: 'Moi', media: 'média', ready: 'Prêt.', run: 'Remonter + extraire', oldest: 'Plus ancien', collapse: 'Réduire', expand: 'Ouvrir DM Exporter' }
    : { noList: 'Message list not found: open a conversation.', loading: (n, k) => `Loading history... ${n} messages${k ? ` (check ${k}/4)` : ''}`, done: (n, r) => `Done: ${n} messages (${r} with React data). Export.`, me: 'Me', media: 'media', ready: 'Ready.', run: 'Scroll up + extract', oldest: 'Oldest', collapse: 'Collapse', expand: 'Open DM Exporter' };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const MSG_RE = /^message-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
  const SKIP = new Set(['_owner', '_store', 'return', 'child', 'sibling', 'stateNode', 'alternate', '_debugOwner', 'ref', 'children']);

  // ------------------------------------------------------------- the page
  let cachedRoot = null;
  function chatRoot() {
    if (cachedRoot && cachedRoot.host?.isConnected && cachedRoot.querySelector('[data-testid="dm-message-scroller"]')) return cachedRoot;
    cachedRoot = null;
    const find = (root) => {
      if (root.querySelector('[data-testid="dm-message-scroller"]')) return root;
      for (const e of root.querySelectorAll('*')) if (e.shadowRoot) { const r = find(e.shadowRoot); if (r) return r; }
      return null;
    };
    return (cachedRoot = find(document));
  }

  const convId = () => {
    const m = location.pathname.match(/\/(?:i\/chat|messages)\/([^/?#]+)/);
    return m && !['compose', 'requests', 'settings'].includes(m[1]) ? decodeURIComponent(m[1]) : null;
  };
  const myId = () => document.cookie.match(/(?:^|;\s*)twid=u(?:%3D|=)(\d+)/)?.[1] ?? null;

  function fiberOf(el) {
    for (const k of Object.keys(el)) if (k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')) return el[k];
    return null;
  }

  // ------------------------------------------------- reading one message
  function findById(o, uuid, d, seen) {
    if (!o || typeof o !== 'object' || d > 6 || seen.has(o) || o instanceof Node) return null;
    seen.add(o);
    let keys;
    try {
      const id = o.id;
      if (id === uuid || (id && typeof id === 'object' && Object.values(id).includes(uuid))) return o;
      keys = Object.keys(o);
    } catch {
      return null;
    }
    for (const k of keys) {
      if (SKIP.has(k) || k.startsWith('__react')) continue;
      let v;
      try { v = o[k]; } catch { continue; }
      const r = findById(v, uuid, d + 1, seen);
      if (r) return r;
    }
    return null;
  }

  function messageObject(el, uuid) {
    const seen = new Set();
    let f = fiberOf(el);
    for (let i = 0; f && i < 25; i++, f = f.return) {
      const o = findById(f.memoizedProps, uuid, 0, seen);
      if (o) return o;
    }
    return null;
  }

  // First string (or number) found in a value, looking one level into objects.
  // Exact id as a string: numeric string, number, bigint, Kotlin Long (an
  // object holding two ints, low then high), or such a value wrapped in an
  // object (XChat's UserId, SequenceNumber...). Keys containing "id" first.
  function idOf(v, d = 0) {
    if (v == null || d > 4) return null;
    if (typeof v === 'string') return /^\d+$/.test(v) ? v : null;
    if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? String(v) : null;
    if (typeof v === 'bigint') return v.toString();
    if (typeof v !== 'object' || v instanceof Node) return null;
    let keys;
    try { keys = Object.keys(v); } catch { return null; }
    const vals = keys.map((k) => v[k]);
    const ints = vals.filter((x) => typeof x === 'number' && Number.isInteger(x));
    if (ints.length === 2 && vals.length <= 3) {
      const [lo, hi] = ints;
      const n = (BigInt(hi) << 32n) + BigInt(lo >>> 0);
      return n >= 0n ? n.toString() : null;
    }
    keys.sort((a, b) => /id|value|num/i.test(b) - /id|value|num/i.test(a));
    for (const k of keys) {
      let x;
      try { x = v[k]; } catch { continue; }
      const r = idOf(x, d + 1);
      if (r) return r;
    }
    return null;
  }

  function str(v) {
    if (v == null) return null;
    if (typeof v === 'string') return v || null;
    if (typeof v === 'number' || typeof v === 'bigint') return String(v);
    if (typeof v === 'object') {
      for (const x of Object.values(v)) {
        if (typeof x === 'string' && x) return x;
        if (typeof x === 'number' || typeof x === 'bigint') return String(x);
      }
    }
    return null;
  }

  // number | bigint | numeric string | Kotlin Long (an object holding two ints)
  function longs(v, d = 0) {
    if (v == null || d > 2) return [];
    if (typeof v === 'number') return [v];
    if (typeof v === 'bigint') return [Number(v)];
    if (typeof v === 'string') {
      if (/^\d+$/.test(v)) return [Number(v)];
      const t = Date.parse(v);
      return Number.isNaN(t) || !/\d{4}/.test(v) ? [] : [t];
    }
    if (typeof v !== 'object') return [];
    const vals = Object.values(v);
    const ints = vals.filter((x) => typeof x === 'number' && Number.isInteger(x));
    if (ints.length === 2 && vals.length <= 3) {
      const [a, b] = ints;
      return [b * 4294967296 + (a >>> 0), a * 4294967296 + (b >>> 0)];
    }
    return vals.flatMap((x) => longs(x, d + 1));
  }

  const asMs = (n) => (n > 1.2e12 && n < 2.2e12 ? n : n > 1.2e9 && n < 2.2e9 ? n * 1000 : n > 1.2e15 && n < 2.2e15 ? n / 1000 : null);

  function timeOf(o) {
    // Fields named like a date first, then any value that reads as one.
    const keys = Object.keys(o);
    const named = keys.filter((k) => /time|stamp|date|sent|created|At$/i.test(k));
    for (const group of [named, keys]) {
      for (const k of group) {
        if (/sequence|seq|id$/i.test(k)) continue;
        let v;
        try { v = o[k]; } catch { continue; }
        for (const n of longs(v)) {
          const ms = asMs(n);
          if (ms) return ms;
        }
      }
    }
    return null;
  }

  function shape(o, d = 0) {
    if (o == null || typeof o !== 'object') return typeof o === 'string' ? o.slice(0, 40) : o;
    if (d > 2) return Array.isArray(o) ? `Array(${o.length})` : `{${Object.keys(o).slice(0, 10).join(',')}}`;
    const out = {};
    for (const k of Object.keys(o).slice(0, 40)) {
      try { out[k] = shape(o[k], d + 1); } catch {}
    }
    return out;
  }

  // Fields of one message object (the React data of a message).
  // First own field of o that is an object with the given key.
  function ownObjectWith(o, key) {
    for (const k of Object.keys(o)) {
      let v;
      try { v = o[k]; } catch { continue; }
      if (v && typeof v === 'object' && !Array.isArray(v) && key in v) return v;
    }
    return null;
  }

  // Merge without letting an empty value overwrite one already found.
  function merge(prev, next) {
    const out = { ...(prev || {}) };
    for (const k of Object.keys(next)) {
      const v = next[k];
      if (k === 'hasMedia') out[k] = !!(out[k] || v);
      else if (v != null && v !== '' && !(k === 'found' && !v)) out[k] = v;
      else if (!(k in out)) out[k] = v;
    }
    return out;
  }

  function fromObject(o) {
    const rec = {};
    if (!S.debugShape) S.debugShape = { ...shape(o), sender: shape(o.sender ?? ownObjectWith(o, 'userId'), -2) };
    // Readable objects have `sender`; minified ones (ih3_1...) hold an object with a `userId` key.
    const s = o.sender ?? ownObjectWith(o, 'userId');
    rec.senderId = idOf(s?.userId) ?? idOf(s) ?? null;
    if (s && typeof s === 'object') {
      for (const k of Object.keys(s)) if (/name|screen|handle/i.test(k) && typeof s[k] === 'string') rec.senderName = rec.senderName || s[k];
    }
    let text = o.messageText ?? o.text;
    if (text == null) for (const k of Object.keys(o)) if (/text/i.test(k) && typeof o[k] === 'string') { text = o[k]; break; }
    if (text == null && S.textKey && typeof o[S.textKey] === 'string') text = o[S.textKey];
    rec.text = typeof text === 'string' ? text : str(text);
    // Exact when XChat keeps it as a Long or a string; a plain JS number this large is already rounded.
    const sq = o.sequenceNumber ?? ownObjectWith(o, 'num');
    rec.seq = idOf(sq?.num) ?? idOf(sq) ?? (longs(sq?.num ?? sq)[0] ?? null);
    rec.time = timeOf(o);
    rec.isSent = typeof o.isSent === 'boolean' ? o.isSent : null;
    rec.hasMedia = rec.hasMedia || !!(o.attachments?.length || o.attachment || o.attachmentCategory);
    rec.found = true;
    return rec;
  }

  function readMessage(root, el, id) {
    const textEl = el.querySelector(`[data-testid="message-text-${id}"]`) || root.querySelector(`[data-testid="message-text-${id}"]`);
    const rec = { id, domText: textEl ? textEl.innerText.trim() : null };
    rec.hasMedia = !!el.querySelector('img:not([src^="data:"]), video, audio');
    // Layout fallback: your own messages sit on the right of the list.
    const sc = root.querySelector('[data-testid="dm-message-scroller"]')?.getBoundingClientRect();
    const r = (textEl || el).getBoundingClientRect();
    if (sc && r.width > 0 && r.width < sc.width * 0.9) rec.mine = (r.left + r.right) / 2 > (sc.left + sc.right) / 2;
    const o = messageObject(el, id);
    if (o) {
      // Learn which (minified) field holds the text, from a message whose text is on screen.
      if (!S.textKey && rec.domText && o.messageText == null) {
        S.textKey = Object.keys(o).find((k) => o[k] === rec.domText) || null;
      }
      Object.assign(rec, merge(fromObject(o), { hasMedia: rec.hasMedia }));
    }
    return rec;
  }

  // Rendered rows (only what is on screen: the list is virtualized).
  function collectDom(root) {
    for (const el of root.querySelectorAll('[data-testid^="message-"]')) {
      const m = MSG_RE.exec(el.dataset.testid);
      if (!m) continue;
      const prev = S.msgs.get(m[1]);
      if (prev?.found && prev.domText != null) continue;
      S.msgs.set(m[1], merge(prev, readMessage(root, el, m[1])));
    }
  }

  // ------------------------------------------- the list's own React data
  const compName = (f) => {
    const t = f.type;
    if (!t) return null;
    if (typeof t === 'string') return t;
    return t.displayName || t.name || t.render?.name || t.type?.name || '(anon)';
  };

  // Message objects: have messageText, or sender + sequenceNumber.
  // Conversation-list previews (includeNameForSender...) are left out.
  function findMsgs(o, out, seen, d) {
    if (!o || typeof o !== 'object' || d > 8 || seen.has(o) || o instanceof Node) return;
    seen.add(o);
    let keys;
    try { keys = Object.keys(o); } catch { return; }
    if ((keys.includes('messageText') || (keys.includes('sender') && keys.includes('sequenceNumber'))) && !keys.includes('includeNameForSender') && !keys.includes('previewLatestSeqNum')) {
      out.push(o);
      return;
    }
    for (const k of keys) {
      if (k === '_owner' || k === '_store' || k.startsWith('__react')) continue;
      let v;
      try { v = o[k]; } catch { continue; }
      if (v && typeof v === 'object') findMsgs(v, out, seen, d + 1);
    }
  }

  // Walks up from the scroll area; every array prop of those components is
  // searched for message objects (the list's "items" holds every loaded one).
  function collectList(c) {
    const found = [], seen = new Set();
    let f = fiberOf(c);
    for (let i = 0; f && i < 40; i++, f = f.return) {
      const p = f.memoizedProps;
      if (!p || typeof p !== 'object') continue;
      for (const k of Object.keys(p)) if (Array.isArray(p[k]) && p[k].length) findMsgs(p[k], found, seen, 0);
    }
    let added = 0;
    for (const o of found) {
      let id = typeof o.id === 'string' ? o.id : str(o.id);
      if (!id) continue;
      const prev = S.msgs.get(id);
      if (!prev) added++;
      const rec = fromObject(o);
      S.msgs.set(id, merge(prev, { id, ...rec, hasMedia: prev?.hasMedia || rec.hasMedia }));
    }
    return { found: found.length, added };
  }

  // What the components above the scroll area look like: for the export,
  // so the next fix is precise.
  function probe(c) {
    const out = [];
    let f = c && fiberOf(c);
    for (let i = 0; f && i < 40; i++, f = f.return) {
      const p = f.memoizedProps;
      if (!p || typeof p !== 'object' || typeof f.type === 'string') continue;
      const keys = Object.keys(p);
      out.push({
        lvl: i,
        name: compName(f),
        keys: keys.slice(0, 30),
        arrays: keys.filter((k) => Array.isArray(p[k])).map((k) => `${k}[${p[k].length}]`),
        functions: keys.filter((k) => typeof p[k] === 'function'),
      });
    }
    return out;
  }

  // Functions of the list that load more (onNearEnd, onLoadOlder...).
  const LOADER = /near|older|loadmore|fetchmore|loadprev|fetchprev|pagin|history|backfill/i;
  // Never anything that acts on the conversation.
  const NOT_LOADER = /scroll|click|press|key|focus|blur|mouse|touch|drag|context|render|getitem|measure|ref|change|select|dismiss|visib|ready|layout|call|send|delete|remove|block|report|leave|mute|react|reply|edit|forward|pin|read|seen|typing|upload|record/i;
  function callLoaders(c) {
    const called = [];
    let f = fiberOf(c);
    for (let i = 0; f && i < 40; i++, f = f.return) {
      const p = f.memoizedProps;
      if (!p || typeof p !== 'object' || typeof f.type === 'string') continue;
      for (const k of Object.keys(p)) {
        if (typeof p[k] !== 'function' || !LOADER.test(k) || NOT_LOADER.test(k)) continue;
        try { p[k](); called.push(k); } catch {}
      }
    }
    return called;
  }

  // ------------------------------------------------------------- the run
  async function run() {
    if (S.running) return;
    const root = chatRoot();
    const c = root?.querySelector('[data-testid="dm-message-scroller"]');
    if (!c) return status(T.noList);
    S.running = true;
    S.msgs.clear();
    S.debugShape = null;
    S.textKey = null;
    S.loaders = new Set();
    setBusy(true);
    try {
      // Phase 1: ask for older messages until none come anymore. Gentle
      // scrolling (no jump every tick, which made the list flicker) plus
      // a call to the list's own loading functions.
      let stable = 0, last = -1;
      while (S.running && stable < 4) {
        if (c.scrollTop > 0) c.scrollTop = 0;
        else {
          c.scrollTop = 150; // a fresh scroll event re-arms "load older"
          await sleep(150);
          c.scrollTop = 0;
        }
        c.dispatchEvent(new WheelEvent('wheel', { deltaY: -1500, bubbles: true }));
        for (const k of callLoaders(c)) S.loaders.add(k);
        await sleep(1300);
        collectList(c);
        collectDom(root);
        const n = S.msgs.size;
        stable = n === last ? stable + 1 : 0;
        last = n;
        status(T.loading(n, stable));
      }
      collectList(c);
      // Back to the latest message with XChat's own button.
      root.querySelector('[data-testid="dm-scroll-to-bottom-button"]')?.click();
      const all = messages();
      status(T.done(all.length, all.filter((m) => m.found).length));
    } finally {
      S.running = false;
      setBusy(false);
    }
  }

  // --------------------------------------------------------------- export
  // Missing values sort last. Ids are exact strings or integers: compare as BigInt.
  const big = (v) => (typeof v === 'string' ? BigInt(v) : Number.isInteger(v) ? BigInt(v) : BigInt(Math.round(v || 0)));
  const cmp = (x, y) => (x == null ? (y == null ? 0 : 1) : y == null ? -1 : big(x) < big(y) ? -1 : big(x) > big(y) ? 1 : 0);

  function messages() {
    return [...S.msgs.values()].sort(
      (a, b) => cmp(a.seq, b.seq) || cmp(a.time, b.time),
    );
  }

  function otherName() {
    const root = chatRoot();
    return root?.querySelector('[data-testid="dm-conversation-username"]')?.innerText.trim().replace(/\s+/g, ' ') || null;
  }

  // Your id: from the twid cookie, else learned from a message of yours seen on screen.
  function meId() {
    const c = myId();
    if (c) return c;
    for (const m of S.msgs.values()) if (m.mine === true && m.senderId) return m.senderId;
    return null;
  }

  function who(m) {
    const me = meId();
    const group = (convId() || '').startsWith('g');
    if (m.senderId && me) {
      if (m.senderId === me) return T.me;
      return m.senderName || (group ? m.senderId : otherName() || m.senderId);
    }
    if (typeof m.mine === 'boolean') return m.mine ? T.me : m.senderName || (group ? '?' : otherName() || '?');
    return m.senderName || m.senderId || '?';
  }

  const textOf = (m) => m.text ?? m.domText ?? '';
  const iso = (ms) => (ms ? new Date(ms).toISOString() : '');
  const local = (ms) => (ms ? new Date(ms).toLocaleString('fr-FR') : '');

  function download(name, content, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  const fileBase = () => `x-dm-${(convId() || 'conversation').replace(/[^\w-]/g, '_')}-${new Date().toISOString().slice(0, 10)}`;

  function exportJson() {
    const data = {
      conversationId: convId(),
      me: meId(),
      other: otherName(),
      exportedAt: new Date().toISOString(),
      messages: messages().map((m) => ({
        id: m.id,
        seq: m.seq ?? null,
        time: iso(m.time),
        senderId: m.senderId ?? null,
        sender: who(m),
        text: textOf(m),
        hasMedia: m.hasMedia,
      })),
      _debugMessageShape: S.debugShape,
      _debugLoadersCalled: [...(S.loaders || [])],
      _debugListComponents: probe(chatRoot()?.querySelector('[data-testid="dm-message-scroller"]')),
    };
    download(fileBase() + '.json', JSON.stringify(data, null, 2), 'application/json');
  }

  function exportTxt() {
    const lines = messages().map((m) => {
      const t = local(m.time);
      const media = m.hasMedia ? ` [${T.media}]` : '';
      return `${t ? `[${t}] ` : ''}${who(m)}: ${textOf(m)}${media}`;
    });
    download(fileBase() + '.txt', lines.join('\n'), 'text/plain');
  }

  function exportCsv() {
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = messages().map((m) => [m.id, m.seq, iso(m.time), m.senderId, who(m), textOf(m), m.hasMedia ? (FR ? 'oui' : 'yes') : ''].map(q).join(','));
    download(fileBase() + '.csv', '﻿' + ['id,seq,time,sender_id,sender,text,media', ...rows].join('\n'), 'text/csv');
  }

  // ------------------------------------------------------------------ UI
  let statusEl, oldestEl, iconEl;
  const buttons = [];
  const status = (t) => {
    if (statusEl) statusEl.textContent = t;
    if (iconEl) iconEl.title = t;
    showOldest();
  };

  // Date of the oldest message collected: tells at a glance whether the
  // history really went back to the start.
  function showOldest() {
    if (!oldestEl) return;
    const first = S.msgs.size ? messages()[0] : null;
    if (!first) return (oldestEl.textContent = '');
    const words = textOf(first).replace(/\s+/g, ' ').slice(0, 40);
    oldestEl.textContent = `${T.oldest} : ${local(first.time) || '?'}${words ? ` · "${words}${textOf(first).length > 40 ? '…' : ''}"` : ''}`;
  }

  // Small square button that stands for the collapsed panel.
  function makeIcon() {
    const b = document.createElement('button');
    b.id = 'xdmx-icon';
    b.title = T.expand;
    b.setAttribute('aria-label', T.expand);
    Object.assign(b.style, {
      position: 'fixed', left: '12px', bottom: '12px', zIndex: 2147483647, width: '40px', height: '40px', padding: '0',
      background: '#111', border: '1px solid #333', borderRadius: '8px', cursor: 'pointer', display: 'none',
      alignItems: 'center', justifyContent: 'center',
    });
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 128 128');
    svg.setAttribute('width', '32');
    svg.setAttribute('height', '32');
    const add = (tag, attrs) => {
      const e = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      svg.appendChild(e);
    };
    add('rect', { x: 18, y: 22, width: 62, height: 22, rx: 11, fill: '#3a3f44' });
    add('rect', { x: 58, y: 52, width: 52, height: 22, rx: 11, fill: '#f5f5f0' });
    add('rect', { x: 58, y: 80, width: 12, height: 16, fill: '#1d9bf0' });
    add('path', { d: 'M48 96 L80 96 L64 114 Z', fill: '#1d9bf0' });
    b.appendChild(svg);
    return b;
  }
  const setBusy = (b) => buttons.forEach((btn) => (btn.disabled = b && btn.dataset.role !== 'stop'));

  function button(label, onClick, role = '') {
    const b = document.createElement('button');
    b.textContent = label;
    b.dataset.role = role;
    Object.assign(b.style, {
      font: '600 12px system-ui, sans-serif',
      padding: '6px 8px',
      border: '1px solid #3a3a3a',
      borderRadius: '4px',
      background: role === 'run' ? '#f5f5f0' : '#1c1c1c',
      color: role === 'run' ? '#111' : '#eee',
      cursor: 'pointer',
    });
    b.addEventListener('click', onClick);
    buttons.push(b);
    return b;
  }

  function mountPanel() {
    if (document.getElementById('xdmx-panel')) return;
    const p = document.createElement('div');
    p.id = 'xdmx-panel';
    Object.assign(p.style, {
      position: 'fixed', left: '12px', bottom: '12px', zIndex: 2147483647, width: '270px', padding: '10px',
      background: '#111', color: '#eee', border: '1px solid #333', borderRadius: '6px', font: '12px system-ui, sans-serif', display: 'none',
    });
    const head = document.createElement('div');
    Object.assign(head.style, { display: 'flex', alignItems: 'center', justifyContent: 'space-between' });
    const title = document.createElement('div');
    title.textContent = `DM Exporter for X v${VERSION}`;
    title.style.font = '700 13px system-ui, sans-serif';
    const collapse = document.createElement('button');
    collapse.textContent = '–';
    collapse.title = T.collapse;
    collapse.setAttribute('aria-label', T.collapse);
    Object.assign(collapse.style, {
      font: '700 16px system-ui, sans-serif', lineHeight: '16px', width: '24px', height: '24px', padding: '0',
      border: '1px solid #3a3a3a', borderRadius: '4px', background: '#1c1c1c', color: '#eee', cursor: 'pointer',
    });
    head.append(title, collapse);
    statusEl = document.createElement('div');
    statusEl.style.margin = '6px 0 4px';
    statusEl.textContent = T.ready;
    oldestEl = document.createElement('div');
    Object.assign(oldestEl.style, { color: '#9aa0a6', marginBottom: '4px', overflowWrap: 'anywhere' });
    const row1 = document.createElement('div');
    const row2 = document.createElement('div');
    for (const r of [row1, row2]) Object.assign(r.style, { display: 'flex', gap: '6px', marginTop: '6px' });
    row1.append(button(T.run, run, 'run'), button('Stop', () => (S.running = false), 'stop'));
    row2.append(button('JSON', exportJson), button('TXT', exportTxt), button('CSV', exportCsv));
    p.append(head, statusEl, oldestEl, row1, row2);
    iconEl = makeIcon();
    // Collapsed state lives in memory only: the extension stores nothing.
    let collapsed = false;
    const render = () => {
      const on = !!convId();
      p.style.display = on && !collapsed ? 'block' : 'none';
      iconEl.style.display = on && collapsed ? 'flex' : 'none';
      if (on && !collapsed && !S.running) showOldest();
    };
    collapse.addEventListener('click', () => { collapsed = true; render(); });
    iconEl.addEventListener('click', () => { collapsed = false; render(); });
    document.body.append(p, iconEl);
    render();
    setInterval(render, 1000);
  }

  if (document.body) mountPanel();
  else document.addEventListener('DOMContentLoaded', mountPanel);

  // Console: xdm.run(), xdm.messages(), xdm.exportJson(), xdm.state.debugShape
  window.xdm = { _test: { fromObject, merge, idOf }, probe: () => probe(chatRoot()?.querySelector('[data-testid="dm-message-scroller"]')), run, stop: () => (S.running = false), messages, exportJson, exportTxt, exportCsv, state: S };
})();
