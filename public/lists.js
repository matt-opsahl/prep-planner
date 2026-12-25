'use strict';
/* =====================================================================
   My Lists — each person's private Purchase List + Master Checklist.
   The lists live as JSON in a repo folder the person sets in Settings:
     • their own private repo + their own key (only they can read it), or
     • a folder in the shared data repo (hidden in the app only).
   Edits merge per item (newest wins). A GitHub Action in that repo
   rebuilds the PDFs into <folder>/pdf/, and the app keeps them offline.
   ===================================================================== */

const LS_LISTS = 'prep.lists';
const LKINDS = {
  purchase: {file: 'purchase.json', pdf: 'purchase', title: 'Purchase List', icon: '🛒'},
  master: {file: 'master.json', pdf: 'master', title: 'Master Checklist', icon: '📋'},
  goals: {file: 'goals.json', pdf: 'goals', title: '14 & 30 Day', icon: '🗓️', optional: true, tab: 'days'},
  totes: {file: 'totes.json', pdf: 'totes', title: 'Bug-Out Totes', icon: '📦', optional: true, tab: 'totes'},
};
const L_PRI = {E: 'Essential', R: 'Recommended', A: 'Advanced', M: 'Must have', N: 'Nice to have'};
const L_KITS = ['Plans & Skills', 'Documents & Money', 'Home (Bug-In)', 'Bug-Out Bag (72-Hour)', 'Get-Home Bag', 'Every Day Carry (EDC)', 'Vehicle Kit', 'Pets', 'Evacuation', 'Power Outage', 'Digital Disruption', 'Nuclear & Radiological', 'Maintenance'];
let lists = (() => { try { return JSON.parse(localStorage.getItem(LS_LISTS)) } catch (e) { return null } })() || {purchase: null, master: null, pdf: null, pdfSha: {}};
const lui = {q: '', hide: false, open: {}, lastSync: 0, err: '', syncing: false, again: false};
let lTimer = null;

function saveLists() { try { localStorage.setItem(LS_LISTS, JSON.stringify(lists)) } catch (e) { toast('Could not save the list on this device: ' + e.message) } }
function lcfg() { const c = settings.lists; return c && c.repo && c.dir ? c : null }
function ltok() { const c = lcfg(); return (c && c.token) || settings.token || '' }
function lgh(path, opts = {}, accept = 'application/vnd.github+json') {
  const c = lcfg();
  return fetch(`https://api.github.com/repos/${c.repo}/contents/${(c.dir + '/' + path).split('/').filter(Boolean).map(encodeURIComponent).join('/')}`,
    {...opts, cache: 'no-store', signal: AbortSignal.timeout ? AbortSignal.timeout(45000) : undefined, headers: {Authorization: 'Bearer ' + ltok().trim(), Accept: accept, 'X-GitHub-Api-Version': '2022-11-28', ...(opts.headers || {})}});
}
async function lget(path) {
  const r = await lgh(path);
  if (r.status === 404) return {json: null, sha: null};
  if (!r.ok) throw new Error(await errText(r));
  const j = await r.json();
  let text;
  if (j.content && j.encoding === 'base64') text = b64decUtf8(j.content);
  else { const rr = await lgh(path, {}, 'application/vnd.github.raw+json'); if (!rr.ok) throw new Error(await errText(rr)); text = await rr.text() }
  return {json: JSON.parse(text), sha: j.sha};
}

/* ---- merge: per entry, newest updatedAt wins; deletes are tombstones ---- */
function lmerge(a, b) {
  if (!a) return b; if (!b) return a;
  const out = {...b, ...a, deleted: {...(b.deleted || {})}};
  for (const [id, t] of Object.entries(a.deleted || {})) out.deleted[id] = Math.max(out.deleted[id] || 0, t);
  for (const key of ['entries', 'actions']) {
    if (!a[key] && !b[key]) continue;
    const m = new Map();
    for (const src of [b[key] || [], a[key] || []]) for (const x of src) { const cur = m.get(x.id); if (!cur || (x.updatedAt || 0) > (cur.updatedAt || 0)) m.set(x.id, x) }
    out[key] = [...m.values()].filter(x => !(out.deleted[x.id] >= (x.updatedAt || 0))).sort((x, y) => (x.ord || 0) - (y.ord || 0));
  }
  if (a.stores || b.stores) { const s = [...(b.stores || [])]; for (const x of a.stores || []) if (!s.includes(x)) s.push(x); out.stores = s }
  if (b.sources) out.sources = b.sources;
  for (const k of ['cards', 'about', 'note', 'fit', 'colors']) if (b[k]) out[k] = b[k]; // written by the list builder, never edited here: the repo copy wins
  return out;
}
const lcanon = d => JSON.stringify(d);

function lschedule(ms = 2500) { clearTimeout(lTimer); lTimer = setTimeout(lsync, ms) }
async function lsync() {
  if (!lcfg()) { await lautodetect(); if (!lcfg()) return }
  if (!ltok()) { lui.err = 'No key — add it in Settings → My lists'; return }
  if (!navigator.onLine) return;
  if (lui.syncing) { lui.again = true; return }
  lui.syncing = true;
  const missing = [];
  try {
    for (const [kind, K] of Object.entries(LKINDS)) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const {json: remote, sha} = await lget(K.file);
        if (!remote && !lists[kind]) { if (!K.optional) missing.push(K.file); break }
        const merged = lmerge(lists[kind], remote);
        if (!remote || lcanon(merged) !== lcanon(remote)) {
          const body = {message: `${kind}: edit from ${settings.device || 'device'}`, content: b64encUtf8(JSON.stringify(merged, null, 1))};
          if (sha) body.sha = sha;
          const w = await lgh(K.file, {method: 'PUT', body: JSON.stringify(body)});
          if (w.status === 409 || w.status === 422) continue;
          if (!w.ok) throw new Error(await errText(w));
        }
        // Merge again with what's on the device NOW: edits made while this sync was on the network
        // must not be overwritten by the older copy we just sent.
        const before = lcanon(lists[kind]);
        const fresh = lmerge(lists[kind], merged);
        if (lcanon(fresh) !== lcanon(merged)) lui.again = true;
        const changed = lcanon(fresh) !== before;
        lists[kind] = fresh; saveLists();
        if (changed && ['buy', 'todo', 'days', 'totes'].includes(ui.tab) && !document.querySelector('dialog[open]')) render();
        break;
      }
    }
    if (missing.length === 2) throw new Error(lcfg().token ? `Can't find your lists in ${lcfg().repo}/${lcfg().dir} — check the repo, the folder and that this key can read that repo` : `No key for ${lcfg().repo}. Paste your own key for that repo in Settings → My lists (the shared key can't read it)`);
    await lsyncPdfs();
    lui.err = ''; lui.lastSync = now();
  } catch (e) { lui.err = e.message || String(e); console.warn(e) }
  finally { lui.syncing = false; if (lui.again) { lui.again = false; lschedule(500) }
    if (['buy', 'todo', 'days', 'totes', 'settings'].includes(ui.tab) && !document.querySelector('dialog[open]')) render() }
}
async function lsyncPdfs() {
  const {json: idx} = await lget('pdf/index.json');
  if (!idx) return;
  const was = JSON.stringify(lists.pdf); lists.pdf = idx; saveLists();
  if (was !== JSON.stringify(idx) && ['buy', 'todo', 'days', 'totes', 'home'].includes(ui.tab) && !document.querySelector('dialog[open]')) render();
  for (const [key, f] of Object.entries(idx.files || {})) {
    if (lists.pdfSha[key] === f.sha && localFiles.has('mylist:' + key)) continue;
    const r = await lgh('pdf/' + f.path, {}, 'application/vnd.github.raw+json');
    if (!r.ok) continue;
    await filePut('mylist:' + key, new Blob([await r.arrayBuffer()], {type: 'application/pdf'}));
    localFiles.add('mylist:' + key); lists.pdfSha[key] = f.sha; saveLists();
  }
}
/* the buddy's lists live in the shared repo under lists/<person id>: find them by themselves */
async function lautodetect() {
  if (lcfg() || settings.listsAsked || !settings.token || !me() || !navigator.onLine) return;
  try {
    const r = await gh(`lists/${me()}/purchase.json`);
    if (r.ok) { settings.lists = {repo: settings.repo, token: '', dir: 'lists/' + me(), shared: true}; saveSettings() }
  } catch (e) {}
}

/* ---- editing ---- */
function lfind(kind, id) { const d = lists[kind]; return (d.entries || []).find(x => x.id === id) || (d.actions || []).find(x => x.id === id) }
function ltouch(x) { x.updatedAt = now(); saveLists(); lschedule() }
/* ---- counts: "have 3 of 36" ---- */
// How many of this to buy, read from "How many" (e.g. "36 cans", "24 lb (12 × 2 lb packs)", "Home: 2 boxes · Bug-Out Bag: 2–3").
// null = not a countable amount ("Several", "1 per person"), so the item is a plain checkbox.
function lneed(x) {
  if (x.need > 0) return +x.need;
  const q = String(x.qty || ''); if (!q || /\bper\b/i.test(q)) return null;
  const parts = q.split(' · ');
  const UNIT = /^\s*(ft|feet|foot|lbs?|pounds?|oz|ounces?|gal|gallons?|l|liters?|ml|qt|quarts?|mah|days?|weeks?|months?|hrs?|hours?|in|inch(es)?|cal|kg|g|m|yards?)\b/i;
  let total = 0, any = false;
  for (let part of parts) {
    part = part.replace(/^[^:]{2,30}:\s*/, '').replace(/^'/, '');
    const packs = part.match(/\((\d+)\s*[×x]/) || part.match(/\(about (\d+) (?:packs?|cans?|bags?|boxes)/i); // "(12 × 2 lb packs)" → 12 packs
    const m = packs || part.match(/^(\d[\d,]*)\+?(?:\s*[–-]\s*(\d+))?/);
    if (!m) continue;
    const rest = part.slice(m.index + m[0].length);
    if (!packs && UNIT.test(rest) && !/^\s*[×x]/.test(rest)) { // a measure ("25 ft", "10 lb"), not a count
      if (parts.length === 1) return null;
      total += 1; any = true; continue;
    }
    total += parseInt((m[2] || m[1]).replace(/,/g, ''), 10); any = true;
  }
  return any && total > 1 ? total : null;
}
function lhave(x) { const n = lneed(x); if (!n) return null; return x.done ? n : Math.min(n, Math.max(0, +x.have || 0)) }
function lcount(kind, id) {
  const x = lfind(kind, id); if (!x) return; const n = lneed(x); let v = lhave(x);
  const f = $('#dlgForm');
  const draw = () => {
    f.innerHTML = `<h3>${esc(x.item || x.action)}</h3><p class="mute small">Need ${n}${x.qty ? ' · ' + esc(x.qty) : ''}</p>
    <div class="row" style="justify-content:center;gap:14px;margin:14px 0">
      <button class="btn" type="button" style="font-size:24px;width:56px" onclick="window._lc(-1)">−</button>
      <input id="lcv" type="number" inputmode="numeric" min="0" max="${n}" value="${v}" style="width:90px;text-align:center;font-size:24px;font-weight:700" oninput="window._lc(0,this.value)">
      <button class="btn" type="button" style="font-size:24px;width:56px" onclick="window._lc(1)">+</button></div>
    <p class="mute small" style="text-align:center">of ${n} ${v >= n ? '— all bought ✓' : ''}</p>
    <div class="row" style="justify-content:space-between;margin-top:6px"><div class="row"><button class="btn sm" type="button" onclick="window._lc('none')">None</button><button class="btn sm" type="button" onclick="window._lc('all')">All ${n}</button></div>
    <div class="row"><button class="btn" value="cancel">Cancel</button><button class="btn pri" value="ok" id="dlgOk">Save</button></div></div>`;
  };
  window._lc = (d, typed) => {
    if (d === 'all') v = n; else if (d === 'none') v = 0; else if (typed !== undefined) { v = Math.max(0, Math.min(n, parseInt(typed, 10) || 0)); return } else v = Math.max(0, Math.min(n, v + d));
    draw();
  };
  draw();
  f.onsubmit = e => {
    if (e.submitter?.value !== 'ok') { render(); return }
    const cur = lfind(kind, id); if (!cur) return;
    cur.have = v; cur.done = v >= n; ltouch(cur); render();
  };
  $('#dlg').showModal();
}
function ltoggle(kind, id, el) {
  const x = lfind(kind, id); if (!x) return;
  if (lneed(x)) { el.checked = x.done; lcount(kind, id); return } // counted items: ask how many you have
  x.done = !x.done; ltouch(x);
  const row = el.closest('.li'); if (row) row.classList.toggle('done', x.done);
  if (lui.hide && x.done && row) row.style.display = 'none';
  const pr = document.getElementById('lProg'); if (pr) pr.innerHTML = lprogress(kind);
}
function lnextOrd(d, after) {
  const all = [...(d.entries || []), ...(d.actions || [])].map(x => x.ord || 0);
  if (after == null) return Math.max(0, ...all) + 1;
  const bigger = all.filter(o => o > after).sort((a, b) => a - b)[0];
  return bigger == null ? after + 1 : (after + bigger) / 2;
}
function ledit(kind, id, preset = {}) {
  const d = lists[kind]; const isNew = !id; const isAct = preset._act || (id && (d.actions || []).some(x => x.id === id));
  const x = id ? lfind(kind, id) : {...preset};
  const pri = [['', '—'], ['E', 'Essential'], ['R', 'Recommended'], ['A', 'Advanced']];
  if (kind === 'totes') pri.splice(1, 3, ['M', 'Must have'], ['N', 'Nice to have']);
  let fields;
  if (kind === 'purchase') {
    const stores = [...new Set([...(d.stores || []), ...d.entries.map(e => e.store)])];
    fields = [{k: 'title', label: 'Item'}, {k: 'qty', label: 'How many'}, {k: 'store', label: 'Store', type: 'select', options: stores, def: stores[0]},
      {k: 'aisle', label: 'Aisle / section (optional)', ph: 'e.g. Canned Meat'}, {k: 'kit', label: 'For which kit (none = home stockpile)', type: 'tags', ph: 'Type a kit…', options: lkitTags(d)},
      {k: 'pri', label: 'Priority', type: 'select', options: pri},
      {k: 'have', label: 'How many you have so far', type: 'number'},
      {k: 'need', label: 'How many needed in total (blank = read it from "How many")', type: 'number', ph: String(lneed({...x, need: 0}) || '')}];
  } else if (isAct) {
    fields = [{k: 'when', label: 'When'}, {k: 'action', label: 'Action'}, {k: 'notes', label: 'Notes'}];
  } else {
    const kits = [...new Set([...(kind === 'goals' ? ['14 Days', '30 Days'] : kind === 'totes' ? [] : L_KITS), ...d.entries.map(e => e.kit)])];
    fields = [{k: 'title', label: 'Item'}, {k: 'qty', label: 'Qty / spec'}, {k: 'kit', label: 'Section', type: 'select', options: kits, def: kits[0]},
      {k: 'cat', label: 'Category'}, {k: 'pri', label: 'Priority', type: 'select', options: pri}, {k: 'src', label: 'Source codes (optional)'}];
    if (LKINDS[kind].optional) fields = [...fields.slice(0, kind === 'totes' ? 5 : 4), {k: 'have', label: 'How many you have so far', type: 'number'}, {k: 'need', label: 'How many needed in total (blank = read it from "Qty")', type: 'number', ph: String(lneed({...x, need: 0}) || '')}];
  }
  if (kind === 'totes') fields.push({k: 'exp', label: 'Best by (oldest one in the tote)', type: 'date'});
  // 'item' clashes with form.elements.item(), so the name field is called 'title' in the dialog
  form(isNew ? 'Add item' : 'Edit item', fields, {...x, title: x.item, ...(x.done && lneed(x) ? {have: lneed(x)} : {})}, v => {
    if ('title' in v) { v.item = v.title; delete v.title }
    if ('need' in v) { v.need = v.need === '' ? 0 : Math.max(0, parseInt(v.need, 10) || 0) }
    if ('have' in v) { v.have = Math.max(0, parseInt(v.have, 10) || 0); const nn = lneed({...x, ...v}); if (nn) v.done = v.have >= nn }
    if (!(v.item || v.action)) { toast('Give it a name'); return false }
    const also = kind === 'purchase' ? lalsoRead($('#dlgForm')) : []; let saved;
    const cur = lists[kind]; // a sync may have swapped in a new copy while the dialog was open
    if (isNew) {
      const n = {id: (kind === 'purchase' ? 'p' : kind === 'goals' ? 'g' : kind === 'totes' ? 't' : isAct ? 'a' : 'm') + uid(), ord: lnextOrd(cur, preset._after), done: false, ...v};
      delete n._act; delete n._after;
      (isAct ? (cur.actions ??= []) : cur.entries).push(n); ltouch(n); saved = n;
    } else {
      const tx = lfind(kind, id);
      if (!tx) { toast('That item was deleted on another device'); render(); return }
      const old = tx.item; Object.assign(tx, v); ltouch(tx); saved = tx;
      if (kind === 'purchase' && old !== tx.item) for (const o of llinked(tx.id)) if (o.e.item === old) { o.e.item = tx.item; ltouch(o.e) }
    }
    if (also.length) { lalsoSave(saved, also); toast('Also added to ' + also.map(a => a.kit).join(', ')) }
    render();
  });
  if (kind === 'purchase') document.getElementById('dlgOk').parentElement.insertAdjacentHTML('beforebegin', lalsoHtml(id, x));
  if (kind === 'totes' && !isNew) document.getElementById('dlgOk').parentElement.insertAdjacentHTML('beforebegin', luseHtml(x));
  if (!isNew) {
    const ok = document.getElementById('dlgOk');
    ok.insertAdjacentHTML('beforebegin', `<button class="btn danger" type="button" onclick="ldelete('${kind}','${id}')" style="margin-right:auto">Delete</button>`);
  }
}
/* ---- links from the Buy list to 14/30 Day and Totes ----
   A goal or tote entry can carry buy:[purchase ids]. Each list keeps its own amount and its own checkmark;
   the linked entry only SHOWS whether it has been bought. */
function lbought(x) {
  if (!x.buy || !x.buy.length || !lists.purchase || x.done) return '';
  const b = x.buy.map(id => lfind('purchase', id)).filter(Boolean); if (!b.length) return '';
  const n = b.filter(p => p.done).length;
  if (n === b.length) return '<span class="chip ok">🛒 Bought</span>';
  if (b.length === 1) { const h = lhave(b[0]); return h > 0 ? `<span class="chip warn">🛒 ${h} of ${lneed(b[0])} bought</span>` : '' }
  const some = b.filter(p => p.done || lhave(p) > 0).length;
  return some ? `<span class="chip warn">🛒 ${n ? `${n} of ${b.length} bought` : 'partly bought'}</span>` : '';
}
function llinked(id) { return ['goals', 'totes'].flatMap(k => (lists[k]?.entries || []).filter(e => (e.buy || []).includes(id)).map(e => ({kind: k, e}))) }
function lplaces(kind) { return [...new Set((lists[kind]?.entries || []).map(e => e.kit))].filter(k => k !== 'Load Order') }
function lalsoHtml(id, x) {
  if (!lists.goals && !lists.totes) return '';
  const on = id ? llinked(id) : [];
  const has = k => on.some(o => o.e.kit === k);
  const row = (k, name) => has(k) ? '' : `<div class="row alrow"><label class="row"><input type="checkbox" name="${name}">${esc(k)}</label><input name="${name}_q" type="text" placeholder="How many" aria-label="How many for ${esc(k)}" oninput="if(this.value)this.form.elements['${name}'].checked=true"></div>`;
  const cats = [...new Set((lists.goals?.entries || []).map(e => e.cat))];
  const guess = /^Grocery/.test(x.store || '') || !x.store ? 'Food' : /^Pharm/.test(x.store) ? 'Medical' : /^Elec/.test(x.store) ? 'Light & Power' : /^(Outdoor|Hardware)/.test(x.store) ? 'Heat & Cooking' : 'Hygiene & Sanitation';
  let h = `<fieldset class="also"><legend>Also add to</legend>`;
  if (on.length) h += `<p class="small mute" style="margin:0 0 8px">Already in: ${on.map(o => `<b>${esc(o.e.kit)}</b>${o.e.qty ? ` (${esc(o.e.qty)})` : ''}`).join(', ')}</p>`;
  if (lists.goals && !(has('14 Days') && has('30 Days'))) h += row('14 Days', 'al14') + row('30 Days', 'al30') + `<label class="f"><span>Section in 14/30 Day</span><select name="alcat">${cats.map(c => `<option ${c === guess ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>`;
  if (lists.totes) h += `<label class="f"><span>Tote</span><select name="altote"><option value="">None</option>${lplaces('totes').filter(k => !has(k)).map(k => `<option>${esc(k)}</option>`).join('')}</select></label>
    <div class="row alrow"><select name="alpri" aria-label="Must have or nice to have"><option value="M">Must have</option><option value="N">Nice to have</option></select><input name="altote_q" type="text" placeholder="How many" aria-label="How many in the tote"></div>`;
  return h + `<p class="tiny mute" style="margin:6px 0 0">Leave "How many" blank to use the same amount as above.</p></fieldset>`;
}
function lalsoRead(f) {
  const v = n => f.elements[n]?.value?.trim() || ''; const out = [];
  if (f.elements.al14?.checked) out.push({kind: 'goals', kit: '14 Days', cat: v('alcat'), qty: v('al14_q')});
  if (f.elements.al30?.checked) out.push({kind: 'goals', kit: '30 Days', cat: v('alcat'), qty: v('al30_q')});
  if (v('altote')) out.push({kind: 'totes', kit: v('altote'), qty: v('altote_q'), pri: v('alpri')});
  return out;
}
function lalsoSave(p, picks) {
  for (const k of picks) {
    const d = lists[k.kind]; if (!d) continue;
    const inKit = d.entries.filter(e => e.kit === k.kit);
    const same = inKit.find(e => e.item.trim().toLowerCase() === p.item.trim().toLowerCase());
    if (same) { same.buy = [...new Set([...(same.buy || []), p.id])]; if (k.qty) same.qty = k.qty; ltouch(same); continue }
    const cats = [...new Set(inKit.map(e => e.cat))]; const cat = k.kind === 'goals' ? k.cat : cats.includes('') ? '' : cats[cats.length - 1] || '';
    const near = inKit.filter(e => e.cat === cat); const after = Math.max(0, ...(near.length ? near : inKit).map(e => e.ord || 0));
    const n = {id: (k.kind === 'goals' ? 'g' : 't') + uid(), ord: lnextOrd(d, after), kit: k.kit, cat, item: p.item, qty: k.qty || p.qty || '', pri: k.pri || '', buy: [p.id], done: false};
    d.entries.push(n); d.entries.sort((a, b) => (a.ord || 0) - (b.ord || 0)); ltouch(n);
  }
}
/* ---- totes: best-by dates and using things up ---- */
function ldays(x) { return x.exp ? Math.ceil((new Date(x.exp + 'T12:00') - new Date()) / 864e5) : null }
function lsoon(x) { const d = ldays(x); return d != null && d <= 90 }
function lexpChip(x) {
  const d = ldays(x); if (d == null) return '';
  const s = new Date(x.exp + 'T12:00').toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'});
  return `<span class="chip ${d < 0 ? 'bad' : d <= 90 ? 'warn' : ''}">${d < 0 ? 'Past best-by' : 'Best by'} ${esc(s)}</span>`;
}
function luseHtml(x) {
  const b = (x.buy || []).map(id => lfind('purchase', id)).filter(Boolean);
  return `<fieldset class="also"><legend>Used some?</legend>
    <label class="row alrow"><span>How many used</span><input name="us_n" type="number" inputmode="numeric" min="1" value="1"></label>
    ${b.length ? `<label class="f"><span>Put back on Buy</span><select name="us_p">${b.map(p => `<option value="${p.id}">${esc(p.item)}</option>`).join('')}<option value="">Nothing, I have enough</option></select></label>
    <label class="row alrow"><span>How many to rebuy</span><input name="us_b" type="number" inputmode="numeric" min="1" value="1"></label>` : ''}
    <button class="btn" type="button" style="width:100%" onclick="luse('${x.id}')">Used it</button>
    <p class="tiny mute" style="margin:6px 0 0">Unchecks it here until you refill the tote.</p></fieldset>`;
}
function luse(id) {
  const x = lfind('totes', id); if (!x) return; const f = $('#dlgForm').elements;
  const num = n => Math.max(1, parseInt(f[n]?.value, 10) || 1);
  if (lneed(x)) x.have = Math.max(0, lhave(x) - num('us_n'));
  x.done = false; ltouch(x);
  const p = f.us_p?.value && lfind('purchase', f.us_p.value);
  if (p) {
    if (lneed(p)) { const h = lhave(p); if (h > 0) p.have = Math.max(0, h - num('us_b')) }
    p.done = false; ltouch(p);
  }
  closeDlg(); render(); toast(p ? `Refill the tote. ${p.item} is on your Buy list` : 'Unchecked until you refill it');
}
function lkitTags(d) {
  const seen = new Set(['Home', 'Bug-Out Bag', 'Get-Home Bag', 'EDC', 'Vehicle', 'Pets']);
  for (const e of d.entries || []) for (const k of String(e.kit || '').split(' + ')) if (k.trim()) seen.add(k.trim());
  return [...seen];
}
function ldelete(kind, id) {
  const x = lfind(kind, id); if (!x || !confirm(`Delete "${x.item || x.action}"?`)) return;
  const d = lists[kind]; const t = now();
  (d.deleted ??= {})[id] = t; d.entries = d.entries.filter(e => e.id !== id); if (d.actions) d.actions = d.actions.filter(e => e.id !== id);
  saveLists(); lschedule(); closeDlg(); render();
}
function luncheckAll(kind) {
  if (!confirm('Uncheck everything on this list? (Start a new shopping trip)')) return;
  const d = lists[kind]; for (const x of [...d.entries, ...(d.actions || [])]) if (x.done || x.have) { x.done = false; x.have = 0; x.updatedAt = now() }
  saveLists(); lschedule(500); render();
}

/* ---- views ---- */
function lprogress(kind) {
  const d = lists[kind]; const all = [...d.entries, ...(kind === 'master' ? d.actions || [] : [])];
  const done = all.filter(x => x.done).length;
  const part = all.filter(x => !x.done && lhave(x) > 0).length;
  return `<div class="spread small"><b>${done} of ${all.length} ${kind === 'purchase' ? 'bought' : 'done'}${part ? ` · ${part} partly` : ''}</b><span class="mute">${all.length ? Math.round(done / all.length * 100) : 0}%</span></div><div class="bar" style="margin-top:6px"><i style="width:${all.length ? done / all.length * 100 : 0}%"></i></div>`;
}
function lmatch(x) { const q = lui.q.trim().toLowerCase(); if (!q) return true; const h = [x.item, x.action, x.qty, x.kit, x.store, x.aisle, x.cat, x.when, x.notes].join(' ').toLowerCase(); return q.split(/\s+/).every(w => h.includes(w)) }
function lrow(kind, x) {
  const name = x.item || x.action; const meta = [x.qty, x.notes].filter(Boolean).join(' · ');
  const n = lneed(x), h = lhave(x); const part = n && h > 0 && h < n;
  const cnt = n ? `<span class="chip ${x.done ? 'ok' : part ? 'warn' : ''}" style="font-weight:700">${h}/${n}</span>` : '';
  const chips = [x.kit && kind === 'purchase' ? String(x.kit).split(' + ').map(k => `<span class="chip">#${esc(k.trim())}</span>`).join('') : '', x.pri ? `<span class="chip lp${x.pri}">${L_PRI[x.pri]}</span>` : '', lbought(x), lexpChip(x)].join('');
  const hidden = lui.hide && x.done ? ' style="display:none"' : '';
  return `<div class="li ${x.done ? 'done' : ''} ${part ? 'part' : ''}"${hidden}><label class="lbox"><input type="checkbox" ${x.done ? 'checked' : ''} onchange="ltoggle('${kind}','${x.id}',this)"><span></span></label>
  <div class="lt" onclick="ledit('${kind}','${x.id}')"><b>${esc(name)}</b>${meta || chips || cnt ? `<div class="ls">${cnt}${meta ? `<span>${esc(meta)}</span>` : ''}${chips}</div>` : ''}</div></div>`;
}
function lgroup(kind, key, title, sub, rows, addPreset) {
  const open = lui.q ? true : lui.open[key] ?? false;
  const done = rows.filter(r => r.done).length;
  return `<details class="lg" ${open ? 'open' : ''} ontoggle="lui.open['${esc(key)}']=this.open"><summary><span class="lgt">${esc(title)}</span><span class="chip">${done}/${rows.length}</span></summary>
  ${sub || ''}<div class="list">${rows.map(r => lrow(kind, r)).join('') || '<div class="empty small">Nothing here.</div>'}</div>
  <button class="btn sm ghost" style="margin:6px 0 4px" onclick='ledit("${kind}",null,${JSON.stringify(addPreset).replace(/'/g, '&#39;')})'>+ Add item</button></details>`;
}
function lheader(kind) {
  const K = LKINDS[kind]; const f = lists.pdf?.files?.[K.pdf];
  return `<div class="spread"><h1>${K.icon} ${K.title}</h1><div class="row">
   ${f ? `<button class="btn sm" onclick="lopenPdf('${K.pdf}')">PDF</button>` : ''}
   <button class="btn sm" onclick="luncheckAll('${kind}')">Uncheck all</button></div></div>
  <button class="btn pri" style="width:100%;margin:0 0 10px" onclick="ledit('${kind}',null,{})">+ Add item</button>
  <div class="card" id="lProg">${lprogress(kind)}</div>
  <div class="row" style="margin:0 0 10px"><div class="search" style="flex:1;margin:0"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="lq" type="search" placeholder="Search this list…" value="${esc(lui.q)}" oninput="lui.q=this.value;clearTimeout(window._lqt);window._lqt=setTimeout(()=>{render();const e=document.getElementById('lq');e.focus();e.setSelectionRange(e.value.length,e.value.length)},200)"></div>
   <label class="row small"><span class="mute">Hide checked</span><span class="switch"><input type="checkbox" ${lui.hide ? 'checked' : ''} onchange="lui.hide=this.checked;render()"><span></span></span></label></div>
  ${lui.err ? `<p class="chip bad" style="white-space:normal">Sync problem: ${esc(lui.err)}</p>` : ''}
  ${f ? `<p class="tiny mute">PDF rebuilt ${ago(f.builtAt)} · edits here update it within a few minutes</p>` : ''}`;
}
function viewBuy() {
  if (!lcfg()) return lsetupCard();
  const d = lists.purchase; if (!d) return lempty('🛒 Purchase List');
  const stores = [...new Set([...(d.stores || []), ...d.entries.map(e => e.store)])];
  let html = lheader('purchase');
  for (const s of stores) {
    const rows = d.entries.filter(x => x.store === s && lmatch(x)); if (lui.q && !rows.length) continue;
    const aisles = [...new Set(rows.map(r => r.aisle || ''))];
    if (aisles.length > 1 || aisles[0]) {
      const body = aisles.map(a => { const rs = rows.filter(r => (r.aisle || '') === a); return `${a ? `<div class="la">${esc(a)}</div>` : ''}<div class="list" style="margin-bottom:8px">${rs.map(r => lrow('purchase', r)).join('')}</div>` }).join('');
      const done = rows.filter(r => r.done).length; const open = lui.q ? true : lui.open['s:' + s] ?? false;
      html += `<details class="lg" ${open ? 'open' : ''} ontoggle="lui.open['s:${esc(s)}']=this.open"><summary><span class="lgt">${esc(s)}</span><span class="chip">${done}/${rows.length}</span></summary>${body}
      <button class="btn sm ghost" style="margin:0 0 4px" onclick='ledit("purchase",null,${JSON.stringify({store: s}).replace(/'/g, '&#39;')})'>+ Add item</button></details>`;
    } else html += lgroup('purchase', 's:' + s, s, '', rows, {store: s});
  }
  html += `<button class="btn" style="margin-top:8px" onclick="ledit('purchase',null,{})">+ Add item</button>`;
  return html;
}
function viewTodo() {
  if (!lcfg()) return lsetupCard();
  const d = lists.master; if (!d) return lempty('📋 Master Checklist');
  let html = lheader('master');
  const acts = (d.actions || []).filter(lmatch);
  if (!lui.q || acts.length) html += lgroup('master', 'act', '⚡ Action Items — when it happens', '', acts, {_act: true});
  const kits = [...new Set([...L_KITS.filter(k => d.entries.some(e => e.kit === k)), ...d.entries.map(e => e.kit)])];
  for (const k of kits) {
    const rows = d.entries.filter(x => x.kit === k && lmatch(x)); if (lui.q && !rows.length) continue;
    const cats = [...new Set(rows.map(r => r.cat))];
    const body = cats.map(c => { const rs = rows.filter(r => r.cat === c); return `<div class="la">${esc(c)}</div><div class="list" style="margin-bottom:8px">${rs.map(r => lrow('master', r)).join('')}</div>` }).join('');
    const done = rows.filter(r => r.done).length; const open = lui.q ? true : lui.open['k:' + k] ?? false;
    html += `<details class="lg" ${open ? 'open' : ''} ontoggle="lui.open['k:${esc(k)}']=this.open"><summary><span class="lgt">${esc(k)}</span><span class="chip">${done}/${rows.length}</span></summary>${body}
    <button class="btn sm ghost" style="margin:0 0 4px" onclick='ledit("master",null,${JSON.stringify({kit: k, cat: cats[cats.length - 1] || ''}).replace(/'/g, '&#39;')})'>+ Add item</button></details>`;
  }
  return html;
}
function viewDays() { return lviewPlan('goals') }
function viewTotes() { return lviewPlan('totes') }
function lviewPlan(kind) {
  if (!lcfg()) return lsetupCard();
  const d = lists[kind]; if (!d) return lempty(LKINDS[kind].icon + ' ' + LKINDS[kind].title);
  let html = lheader(kind) + (d.note ? `<p class="small mute">${esc(d.note)}${d.about ? ' ' + esc(d.about) : ''}</p>` : '');
  if (kind === 'totes') html += `<div class="row small" style="margin:0 0 10px;gap:16px"><label class="row small"><span class="mute">Must-haves only</span><span class="switch"><input type="checkbox" ${lui.must ? 'checked' : ''} onchange="lui.must=this.checked;render()"><span></span></span></label><label class="row small"><span class="mute">Use soon (${d.entries.filter(lsoon).length})</span><span class="switch"><input type="checkbox" ${lui.soon ? 'checked' : ''} onchange="lui.soon=this.checked;render()"><span></span></span></label></div>`;
  if (kind === 'totes' && lui.soon && !d.entries.some(lsoon)) html += '<div class="empty small">Nothing is due in the next 90 days. Add a best-by date to an item to track it here.</div>';
  for (const k of [...new Set(d.entries.map(e => e.kit))]) {
    const rows = d.entries.filter(x => x.kit === k && lmatch(x) && !(kind === 'totes' && lui.must && x.pri === 'N') && !(kind === 'totes' && lui.soon && !lsoon(x))); if (!rows.length) continue;
    const cats = [...new Set(rows.map(r => r.cat))];
    const body = cats.map(c => `${c ? `<div class="la">${esc(c)}</div>` : ''}<div class="list" style="margin-bottom:8px">${rows.filter(r => r.cat === c).map(r => lrow(kind, r)).join('')}</div>`).join('');
    const done = rows.filter(r => r.done).length; const open = lui.q || (kind === 'totes' && lui.soon) ? true : lui.open['d:' + k] ?? false; const fit = d.cards?.[k]?.fit || d.fit?.[k];
    html += `<details class="lg" ${open ? 'open' : ''} ontoggle="lui.open['d:${esc(k)}']=this.open"><summary><span class="lgt">${esc(k)}</span><span class="chip">${done}/${rows.length}</span></summary>${fit ? `<p class="tiny mute" style="margin:0 0 8px">${esc(fit)}</p>` : ''}${body}
    <button class="btn sm ghost" style="margin:0 0 4px" onclick='ledit("${kind}",null,${JSON.stringify({kit: k, cat: ''}).replace(/'/g, '&#39;')})'>+ Add item</button></details>`;
  }
  return html;
}
async function lopenPdf(key) {
  let blob = await fileGet('mylist:' + key).catch(() => null);
  if (!blob) {
    if (!navigator.onLine) { toast('Not saved on this device yet'); return }
    toast('Downloading…'); try { await lsyncPdfs() } catch (e) { toast(e.message); return }
    blob = await fileGet('mylist:' + key).catch(() => null); if (!blob) { toast('The PDF is not built yet — try again in a few minutes'); return }
  }
  const f = lists.pdf?.files?.[key] || {}; const url = URL.createObjectURL(blob);
  const name = (f.title || 'list') + '.pdf';
  const actions = `<a class="btn sm" href="${url}" download="${esc(name)}">Save</a> <a class="btn sm" href="${url}" target="_blank" rel="noopener">Open in new tab</a>`;
  if (/iPhone|iPad|Android/i.test(navigator.userAgent)) viewPdf(f.title || 'List', blob, actions);
  else openReader(f.title || 'List', `<iframe src="${url}"></iframe>`, actions);
}
function lmyTile() {
  if (!lcfg()) return '';
  const f = lists.pdf?.files || {};
  return `<div class="tile" onclick="go('home','My Lists')"><div class="ic">🔒</div><b>My Lists</b><div class="tiny mute">Your purchase list and master checklist — only you see these</div><div class="meta">${Object.keys(f).length} PDFs · ${['purchase', 'master'].every(k => localFiles.has('mylist:' + k)) ? '✓ all offline' : 'syncing'}</div></div>`;
}
function viewMyLists() {
  const f = lists.pdf?.files || {};
  const r = (key, tab) => { const x = f[key]; const K = Object.values(LKINDS).find(k => k.pdf === key);
    return `<div class="it"><div class="doc ${localFiles.has('mylist:' + key) ? '' : 'off'}">PDF</div><div class="t" onclick="lopenPdf('${key}')"><b>${K.title}</b><div class="s">${x ? `${fmtBytes(x.size)} · ${x.items} items · rebuilt ${ago(x.builtAt)}` : 'not built yet'}${localFiles.has('mylist:' + key) ? ' · ✓ on this device' : ''}</div></div><button class="btn sm" onclick="go('${tab}')">Edit list</button></div>` };
  return `<div class="back" onclick="go('home')">‹ All collections</div><h1>🔒 My Lists</h1><p class="mute small">Only you see these. Edit them in the app and the PDFs rebuild themselves.</p>
  <div class="list">${r('purchase', 'buy')}${r('master', 'todo')}${lists.goals ? r('goals', 'days') : ''}${lists.totes ? r('totes', 'totes') : ''}</div>`;
}
function lempty(title) {
  const c = lcfg();
  const msg = !navigator.onLine ? 'Not on this device yet. Connect to the internet once.'
    : lui.err ? `Couldn't load the list: <b>${esc(lui.err)}</b><br><span class="tiny">Check Settings → My lists: repo <b>${esc(c.repo)}</b>, folder <b>${esc(c.dir)}</b>, and that the key has <b>Contents: Read and write</b> on that repo.</span>`
    : lui.syncing ? 'Loading your list…' : 'Not loaded yet.';
  return `<h1>${title}</h1><div class="card" style="text-align:center"><p>${msg}</p><div class="row" style="justify-content:center"><button class="btn pri" onclick="lretry()">Try again</button><button class="btn" onclick="go('settings')">Settings</button></div></div>`;
}
async function lretry() { lui.err = ''; lui.syncing = false; render(); toast('Loading your list…'); await lsync(); render(); if (lui.err) toast('Lists: ' + lui.err) }
function lsetupCard() {
  return `<h1>My Lists</h1><div class="card"><p>Your purchase list and master checklist aren't set up on this device yet.</p><button class="btn pri" onclick="go('settings')">Set up in Settings</button></div>`;
}
function lsettingsCard() {
  const c = settings.lists || {};
  return `<div class="card"><h3>🔒 My lists</h3><p class="small mute">Where your purchase list and master checklist are kept. Use a private repo with your own key so nobody else can read them. ${c.shared ? '<b>Now: a folder in the shared repo (hidden in the app only).</b>' : c.repo ? '<b>Now: your private repo.</b>' : ''}</p>
  <label class="f"><span>Private lists repo</span><input id="lRepo" value="${esc(c.repo || '')}" placeholder="e.g. matt-opsahl/prep-lists-matt"></label>
  <label class="f"><span>Folder in that repo</span><input id="lDir" value="${esc(c.dir || 'lists')}"></label>
  <label class="f"><span>Your own key for that repo (blank = use the shared key)</span><input id="lTok" type="password" value="${esc(c.token || '')}" autocomplete="off"></label>
  <div class="row"><button class="btn pri" onclick="lsaveCfg()">Save &amp; sync lists</button>${c.repo ? `<button class="btn ghost" onclick="if(confirm('Stop using these lists on this device?')){settings.lists=null;settings.listsAsked=true;saveSettings();render()}">Disconnect</button>` : ''}
  <span class="small ${lui.err ? '' : 'mute'}" style="${lui.err ? 'color:var(--bad)' : ''}">${lui.err ? esc(lui.err) : lui.lastSync ? 'Lists synced ' + ago(lui.lastSync) : ''}</span></div></div>`;
}
async function lsaveCfg() {
  const repo = $('#lRepo').value.trim(), dir = $('#lDir').value.trim().replace(/^\/+|\/+$/g, ''), token = $('#lTok').value.trim();
  if (!repo || !dir) { toast('Fill in the repo and folder'); return }
  settings.lists = {repo, dir, token, shared: repo === settings.repo}; settings.listsAsked = true; saveSettings();
  lists = {purchase: null, master: null, pdf: null, pdfSha: {}}; saveLists();
  toast('Syncing your lists…'); await lsync(); render(); toast(lui.err ? 'Lists: ' + lui.err : 'Lists synced');
}
