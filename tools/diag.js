// Coller dans la console DevTools sur la conversation ouverte, puis :
//   await xdmDiag("un bout de texte d'un message visible à l'écran")
// Le rapport est copié dans le presse-papier (ou téléchargé en .json).
async function xdmDiag(sample, W = window, nested = false) {
  const document = W.document, location = W.location, getComputedStyle = W.getComputedStyle.bind(W), NodeFilter = W.NodeFilter, Node = W.Node, indexedDB = W.indexedDB, performance = W.performance, localStorage = W.localStorage, sessionStorage = W.sessionStorage, scrollY = W.scrollY, window = W;
  const R = { url: location.href, extensionLoaded: !!W.xdm, sample, iframes: [...document.querySelectorAll('iframe')].map((f) => f.src || '(srcdoc)'), shadowHosts: 0 };
  const cut = (v, n = 80) => { let s; try { s = typeof v === 'string' ? v : JSON.stringify(v); } catch { s = String(v); } return s && s.length > n ? s.slice(0, n) + '…' : s; };
  const desc = (e) => !e || !e.tagName ? null : e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.dataset?.testid ? `[data-testid="${e.dataset.testid}"]` : '') + (e.getAttribute('role') ? `[role="${e.getAttribute('role')}"]` : '') + (e.getAttribute('aria-label') ? `[aria-label="${cut(e.getAttribute('aria-label'), 40)}"]` : '');
  // Parent qui traverse les shadow roots (::shadow marque la frontière).
  const up = (e) => e.parentElement || (e.parentNode && e.parentNode.host) || null;
  const pathOf = (e, n = 10) => { const p = []; for (; e && e !== document.body && p.length < n; e = up(e)) p.unshift(desc(e) + (!e.parentElement && e.parentNode?.host ? ' ::shadow' : '')); return p.join(' > '); };
  // Tous les éléments, y compris dans les shadow roots ouverts.
  const all = (root = document) => { const out = []; const go = (r) => { for (const e of r.querySelectorAll('*')) { out.push(e); if (e.shadowRoot) go(e.shadowRoot); } }; go(root); return out; };
  const roots = () => [document, ...all().filter((e) => e.shadowRoot).map((e) => e.shadowRoot)];
  const fiberOf = (e) => { const k = Object.keys(e).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')); return k ? e[k] : null; };
  const compName = (f) => { const t = f.type; if (!t) return null; if (typeof t === 'string') return t; return t.displayName || t.name || t.render?.displayName || t.render?.name || t.type?.displayName || t.type?.name || '(anon)'; };
  const isScrollable = (e) => { const s = getComputedStyle(e); return /(auto|scroll|overlay)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 20; };
  const testScroll = (e) => { const st = e.scrollTop; e.scrollTop = st - 100; let moved = e.scrollTop !== st; if (!moved) { e.scrollTop = st + 100; moved = e.scrollTop !== st; } e.scrollTop = st; return moved; };
  const shape = (o) => { const s = {}; if (!o || typeof o !== 'object') return cut(o); for (const k of Object.keys(o).slice(0, 40)) { const v = o[k]; s[k] = v && typeof v === 'object' ? (Array.isArray(v) ? `Array(${v.length})` : `{${Object.keys(v).slice(0, 12).join(',')}}`) : cut(v, 60); } return s; };
  const SKIP = new Set(['_owner', '_store', 'return', 'child', 'sibling', 'stateNode', 'alternate', '_debugOwner']);

  // Cherche le texte témoin en profondeur, rend le chemin + la forme de l'objet parent.
  function deepFind(root, needle, maxDepth = 10, budget = 300000) {
    const out = [], seen = new WeakSet();
    (function walk(o, path, d, parent) {
      if (out.length >= 8 || --budget < 0) return;
      if (typeof o === 'string') { if (o.includes(needle)) out.push({ path, parentShape: shape(parent) }); return; }
      if (!o || typeof o !== 'object' || d > maxDepth || seen.has(o)) return;
      seen.add(o);
      if (o instanceof Node || o === window) return;
      let keys; try { keys = Object.prototype.toString.call(o) === "[object Map]" ? [...o.keys()] : Object.keys(o); } catch { return; }
      for (const k of keys) {
        if (SKIP.has(k) || String(k).startsWith('__react')) continue;
        let v; try { v = Object.prototype.toString.call(o) === "[object Map]" ? o.get(k) : o[k]; } catch { continue; }
        walk(v, path + (Array.isArray(o) ? `[${k}]` : `.${k}`), d + 1, o);
      }
    })(root, '', 0, null);
    return out;
  }

  // 1. data-testid présents
  const tid = {};
  for (const e of all()) { if (e.dataset?.testid) tid[e.dataset.testid] = (tid[e.dataset.testid] || 0) + 1; if (e.shadowRoot) R.shadowHosts++; }
  R.testids = tid;
  R.shadowHostList = all().filter((e) => e.shadowRoot).map((e) => ({ path: pathOf(e, 8), mode: e.shadowRoot.mode, elements: e.shadowRoot.querySelectorAll('*').length, textLength: (e.shadowRoot.textContent || '').length, hasFiber: !!fiberOf(e) }));
  // Éléments qui ont un shadow root fermé ne sont pas détectables directement : on note les custom elements.
  R.customElements = [...new Set(all().map((e) => e.tagName.toLowerCase()).filter((t) => t.includes('-')))];

  // 2. zones scrollables
  R.scrollables = all().filter(isScrollable).map((e) => { const r = e.getBoundingClientRect(); return { path: pathOf(e, 6), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height), scrollTop: Math.round(e.scrollTop), scrollHeight: e.scrollHeight, overflowY: getComputedStyle(e).overflowY, flexDirection: getComputedStyle(e).flexDirection, canScroll: testScroll(e), containsSample: sample ? (e.innerText || '').includes(sample) : null }; });
  R.documentScroll = { scrollHeight: document.scrollingElement.scrollHeight, clientHeight: document.scrollingElement.clientHeight, scrollY: scrollY };

  // 3. l'élément du message témoin
  let el = null;
  if (sample) {
    for (const root of roots()) {
      const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n; (n = tw.nextNode());) if (n.nodeValue.includes(sample)) { el = n.parentElement; if (el.closest('[data-testid="dm-message-scroller"]')) break; }
      if (el && el.closest('[data-testid="dm-message-scroller"]')) break;
    }
    if (!el) el = all().filter((e) => (e.innerText || '').includes(sample)).sort((a, b) => a.innerText.length - b.innerText.length)[0] || null;
  }
  R.sampleFound = !!el;
  if (el) {
    const anc = [];
    for (let e = el; e && e !== document.body; e = up(e)) {
      anc.push({ el: desc(e) + (!e.parentElement && e.parentNode?.host ? ' ::shadow' : ''), classes: (e.className?.baseVal ?? e.className ?? '').toString().split(/\s+/).length, siblings: (e.parentElement || e.parentNode)?.children?.length, scrollable: isScrollable(e), h: Math.round(e.getBoundingClientRect().height), hasFiber: !!fiberOf(e) });
    }
    R.sampleAncestors = anc;
    R.sampleRowGuess = anc.find((a) => a.siblings > 5)?.el || null;

    // 4. React : composants au-dessus du message, et où se trouve le texte dans props/state
    const fib = [];
    let f = fiberOf(el), lvl = 0;
    for (; f && lvl < 80; f = f.return, lvl++) {
      const name = compName(f);
      const props = f.memoizedProps, state = f.memoizedState;
      const hitsP = props && typeof props === 'object' ? deepFind(props, sample, 8, 50000) : [];
      const hitsS = state && typeof state === 'object' ? deepFind(state, sample, 8, 50000) : [];
      if (hitsP.length || hitsS.length || lvl < 6) fib.push({ lvl, name, propKeys: props && typeof props === 'object' ? Object.keys(props).slice(0, 30) : cut(props), propsHits: hitsP, stateHits: hitsS });
      else fib.push({ lvl, name });
      if (!R.store && (props?.store?.getState || props?.value?.store?.getState)) R.store = { lvl, via: props.store ? 'props.store' : 'props.value.store', _s: props.store || props.value.store };
    }
    R.fiberChain = fib;
  }

  // 5. Store Redux
  if (!R.store) { for (let f = fiberOf(document.querySelector('#react-root > *') || document.body); f; f = f.return) { const p = f.memoizedProps; if (p?.store?.getState || p?.value?.store?.getState) { R.store = { via: 'root', _s: p.store || p.value.store }; break; } } }
  if (R.store) {
    const st = R.store._s.getState(); delete R.store._s;
    R.store.topKeys = Object.keys(st);
    R.store.entitiesKeys = st.entities ? Object.keys(st.entities) : null;
    R.store.dmLikeKeys = [];
    (function walk(o, p, d) { if (!o || typeof o !== 'object' || d > 3) return; for (const k of Object.keys(o)) { if (/dm|direct|conversation|chat|message|inbox/i.test(k)) R.store.dmLikeKeys.push(p + '.' + k); walk(o[k], p + '.' + k, d + 1); } })(st, 'state', 0);
    if (sample) R.store.hits = deepFind(st, sample, 14, 3e6);
  }

  // 6. IndexedDB (la nouvelle messagerie chiffrée d'X peut y stocker les messages)
  R.indexedDB = [];
  try {
    for (const info of await indexedDB.databases()) {
      const dbr = { name: info.name, version: info.version, stores: [] };
      R.indexedDB.push(dbr);
      try {
        const db = await new Promise((ok, ko) => { const r = indexedDB.open(info.name); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); r.onupgradeneeded = () => { r.transaction.abort(); ko(new Error('upgrade')); }; });
        for (const s of db.objectStoreNames) {
          const tx = db.transaction(s, 'readonly'), os = tx.objectStore(s);
          const [count, rows] = await Promise.all([os.count(), os.getAll(null, 500)].map((q) => new Promise((ok) => { q.onsuccess = () => ok(q.result); q.onerror = () => ok(null); })));
          const sr = { store: s, keyPath: os.keyPath, indexes: [...os.indexNames], count, firstShape: rows?.[0] ? shape(rows[0]) : null };
          if (sample && rows) sr.hits = deepFind(rows, sample, 10);
          dbr.stores.push(sr);
        }
        db.close();
      } catch (e) { dbr.error = String(e); }
    }
  } catch (e) { R.indexedDBError = String(e); }

  // 7. Storage
  const stor = (s) => { const o = { keys: Object.keys(s).slice(0, 60) }; if (sample) o.keysWithSample = Object.keys(s).filter((k) => (s.getItem(k) || '').includes(sample)); return o; };
  R.localStorage = stor(localStorage); R.sessionStorage = stor(sessionStorage);

  // 8. Appels réseau liés aux DM
  R.network = [...new Set(performance.getEntriesByType('resource').map((e) => { try { const u = new URL(e.name); return u.host + u.pathname; } catch { return e.name; } }).filter((u) => /i\/api|graphql|\/dm|chat|message|conversation|xchat|juicebox/i.test(u)))].slice(-60);

  // 9. OPFS (fichiers privés du site, ex. base SQLite) et Cache Storage
  try {
    const list = async (dir, p, out) => { for await (const [name, h] of dir.entries()) { if (out.length > 150) { out.push('…'); return out; } if (h.kind === 'file') { const f = await h.getFile(); out.push(p + name + ' (' + f.size + ' o)'); } else await list(h, p + name + '/', out); } return out; };
    R.opfs = await list(await W.navigator.storage.getDirectory(), '/', []);
  } catch (e) { R.opfsError = String(e); }
  try { R.cacheStorage = await W.caches.keys(); } catch (e) { R.cacheStorageError = String(e); }

  // 10. Recommence dans chaque iframe du même site (XChat tourne dans une iframe srcdoc)
  R.frames = [];
  for (const fr of document.querySelectorAll('iframe')) {
    try { fr.contentWindow.document; } catch { R.frames.push({ src: fr.src, error: 'cross-origin' }); continue; }
    const r = fr.getBoundingClientRect();
    R.frames.push({ src: fr.src || '(srcdoc)', path: pathOf(fr, 6), w: Math.round(r.width), h: Math.round(r.height), report: await xdmDiag(sample, fr.contentWindow, true) });
  }
  if (nested) return R;

  console.log('[xdmDiag]', R);
  const json = JSON.stringify(R, null, 1);
  try { copy(json); console.log('[xdmDiag] rapport copié dans le presse-papier (' + json.length + ' caractères)'); }
  catch { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' })); a.download = 'xdm-diag.json'; a.click(); console.log('[xdmDiag] rapport téléchargé : xdm-diag.json'); }
  return R;
}
