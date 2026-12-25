'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Math.random().toString(36).slice(2, 10);
const copy = o => JSON.parse(JSON.stringify(o));

// ============================================================ Стан

const defaults = () => ({
  format: 'square', custom: { w: 1200, h: 630 },
  fit: 'blur', bgColor: '#000120', bgBlur: 25, bgDim: 30, zoom: 100, px: 0, py: 0,
  adj: { bright: 100, contrast: 100, sat: 100, sharp: 0 }, vignette: 0,
  shade: { op: 70, color: '#091330' },
  vis: {
    social: { logos: true, text: true, shade: true, banner: false },
    web: { logos: false, text: false, shade: true, banner: true },
    original: { logos: false, text: false, shade: false, banner: false }
  },
  regions: [],
  logos: [{ id: 'brand', asset: 'brand-logo', on: true, size: 9, anchor: 'tr', fx: 1, fy: 0, op: 100 }],
  banner: { asset: 'brand-banner', width: 88, margin: 37 },
  text: {
    align: 'left', y: 100, width: 100,
    title: { text: '', font: 'e-Ukraine Head', weight: 700, size: 56, color: '#FFFFFF', upper: true },
    sub: { text: "Державна служба спеціального зв'язку та захисту інформації України", font: 'e-Ukraine', weight: 400, size: 26, color: '#FFFFFF', upper: false }
  }
});
const maskDefaults = () => ({ shape: 'ellipse', fx: 'blur', str: 70, color: '#000000', stamp: 'OPSEC', pad: 40, brush: 6 });

let S = defaults(), M = maskDefaults();
let sec = 'mask', part = 'title', started = false;
let selRegion = null, selLogo = 'brand';
let fileBase = 'image', metaInfo = null;
let exp = { type: 'image/webp', q: 88 };

const assets = new Map();
const env = { photo: null, photoSmall: null, photoId: '', photoAlpha: false, hideMasks: false, img: id => { const a = assets.get(id); return a && a.img && a.img.naturalWidth ? a.img : null; } };

const curLogo = () => S.logos.find(l => l.id === selLogo) || null;
const curRegion = () => S.regions.find(r => r.id === selRegion) || null;
const vis = () => S.vis[visKey(S)];

// ============================================================ Скасування та повтор

let past = [], future = [], last = '';
function commit() {
  const now = JSON.stringify(S);
  if (now === last) return;
  past.push(last); if (past.length > 100) past.shift();
  last = now; future = [];
  saveDesign(); sync();
}
function resetHistory() { past = []; future = []; last = JSON.stringify(S); saveDesign(); sync(); }
function travel(from, to) {
  if (!from.length) return;
  to.push(last); last = from.pop(); S = JSON.parse(last);
  // Файл логотипа могли видалити назавжди, тоді посилання на нього відкидаємо
  S.logos = S.logos.filter(l => assets.has(l.asset));
  if (!curRegion()) selRegion = null;
  if (!curLogo()) selLogo = S.logos[0]?.id;
  saveDesign(); sync(); draw();
}
const undo = () => travel(past, future), redo = () => travel(future, past);

// ============================================================ Збереження оформлення в браузері

const DKEY = 'image-studio-design';
function saveDesign() {
  const { regions, px, py, zoom, adj, vignette, ...d } = copy(S);
  d.text.title.text = '';
  try { localStorage.setItem(DKEY, JSON.stringify({ design: d, mask: M })); } catch { /* сховище недоступне */ }
}
function idb(mode, fn) {
  return new Promise((ok, bad) => {
    const o = indexedDB.open('image-studio', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('assets', { keyPath: 'id' });
    o.onerror = () => bad(o.error);
    o.onsuccess = () => { const t = o.result.transaction('assets', mode), r = fn(t.objectStore('assets')); t.oncomplete = () => { ok(r.result); o.result.close(); }; t.onerror = () => bad(t.error); };
  });
}

const readURL = blob => new Promise((ok, bad) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = bad; f.readAsDataURL(blob); });
const loadImg = src => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('img')); i.src = src; });

// SVG без width/height не малюється на полотні в частині браузерів: розміри беремо з viewBox
function fixSvg(text) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml'), el = doc.documentElement;
  if (el.nodeName !== 'svg' || doc.querySelector('parsererror')) throw new Error('svg');
  const vb = (el.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
  const num = a => { const v = el.getAttribute(a) || ''; return /%/.test(v) ? 0 : parseFloat(v) || 0; };
  let w = num('width') || vb[2] || 512, h = num('height') || vb[3] || 512;
  if (vb.length < 4) el.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const k = 1200 / Math.max(w, h);                       // достатня роздільність для великих макетів
  el.setAttribute('width', w * k); el.setAttribute('height', h * k);
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(el));
}

async function hydrate(rec) {
  const a = { ...rec };
  if (rec.kind === 'font') {
    a.family = 'user-' + rec.id;
    const face = new FontFace(a.family, await rec.blob.arrayBuffer(), { weight: '100 900' });
    await face.load(); document.fonts.add(face);
  } else {
    a.url = /svg/.test(rec.blob.type) || /\.svg$/i.test(rec.name) ? fixSvg(await rec.blob.text()) : await readURL(rec.blob);
    a.img = await loadImg(a.url);
  }
  assets.set(a.id, a);
  return a;
}
async function addAsset(file, kind) {
  const rec = { id: uid(), kind, name: file.name, blob: file };
  const a = await hydrate(rec);
  try { await idb('readwrite', s => s.put(rec)); } catch { toast('Файл додано, але браузер не дозволив зберегти його до наступного разу.'); }
  return a;
}

async function restore() {
  for (const [id, svg, name] of [['brand-logo', BRAND_LOGO_SVG, "Емблема Держспецзв'язку"], ['brand-banner', BRAND_BANNER_SVG, 'Стандартна плашка']]) {
    const url = fixSvg(svg);
    assets.set(id, { id, name, kind: 'image', url, img: await loadImg(url) });
  }
  try { for (const rec of await idb('readonly', s => s.getAll()) || []) await hydrate(rec).catch(() => {}); } catch { /* приватний режим */ }
  try {
    const o = JSON.parse(localStorage.getItem(DKEY));
    if (o) {
      const deep = (t, s) => { for (const k in s) if (s[k] && typeof s[k] === 'object' && !Array.isArray(s[k]) && t[k]) deep(t[k], s[k]); else t[k] = s[k]; };
      deep(S, o.design); deep(M, o.mask);
    }
  } catch { /* пошкоджений запис: лишаємо стандартне */ }
  S.logos = S.logos.filter(l => assets.has(l.asset));
  if (!assets.has(S.banner.asset)) S.banner.asset = 'brand-banner';
  for (const p of ['title', 'sub']) if (!fontList().some(f => f.family === S.text[p].font)) S.text[p].font = defaults().text[p].font;
  selLogo = S.logos.at(-1)?.id;
}

// ============================================================ Доступ до значень для елементів керування

function moveLogoTo(l, x, y) {
  const { w: W, h: H } = outputSize(S, env.photo), b = logoRect(l, env.img(l.asset), W, H);
  l.fx = Math.abs(W - b.w) < 1 ? 0.5 : clamp(x / (W - b.w), 0, 1); l.fy = Math.abs(H - b.h) < 1 ? 0.5 : clamp(y / (H - b.h), 0, 1); l.anchor = null;
}
function freeLogo(l) {
  if (!l.anchor) return;
  const { w: W, h: H } = outputSize(S, env.photo), b = logoRect(l, env.img(l.asset), W, H);
  moveLogoTo(l, b.x, b.y);
}
function logoFrac(l, ax) {
  if (!l.anchor) return (ax === 'x' ? l.fx : l.fy) * 100;
  const t = { ...l }; freeLogo(t); return (ax === 'x' ? t.fx : t.fy) * 100;
}

function getv(p) {
  if (p === 'pxp') return S.px * 100;
  if (p === 'pyp') return S.py * 100;
  const [a, b] = p.split('.');
  if (a === 'mask') { const r = curRegion(); return r && ['fx', 'str', 'color', 'stamp'].includes(b) ? r[b] : M[b]; }
  if (a === 'logo') { const l = curLogo(); if (!l) return 0; return b === 'xp' ? logoFrac(l, 'x') : b === 'yp' ? logoFrac(l, 'y') : l[b]; }
  if (a === 'part') return S.text[part][b];
  return b ? S[a][b] : S[a];
}
function setv(p, v) {
  const [a, b] = p.split('.');
  if (p === 'pxp' || p === 'pyp') S[p === 'pxp' ? 'px' : 'py'] = v / 100;
  else if (a === 'mask') { M[b] = v; const r = curRegion(); if (r && ['fx', 'str', 'color', 'stamp'].includes(b)) r[b] = v; }
  else if (a === 'logo') { const l = curLogo(); if (!l) return; if (b === 'xp') { freeLogo(l); l.fx = v / 100; } else if (b === 'yp') { freeLogo(l); l.fy = v / 100; } else l[b] = v; }
  else if (a === 'part') S.text[part][b] = v;
  else if (b) S[a][b] = v; else S[a] = v;
  if (['fit', 'zoom', 'pxp', 'pyp'].includes(p)) settlePhoto();
}
function settlePhoto() {           // зберігаємо вже обмежене положення, щоб повзунок не «втікав»
  if (!env.photo || S.format === 'original') return;
  if (S.fit === 'cover') S.zoom = Math.max(100, S.zoom);
  const { w: W, h: H } = outputSize(S, env.photo), R = photoRect(S, env.photo, W, H);
  S.px = (R.x - (W - R.w) / 2) / W; S.py = (R.y - (H - R.h) / 2) / H;
}

// ============================================================ Побудова елементів керування

const syncers = [];
function buildSlider(el, get, set, done) {
  const d = el.dataset, id = 'f' + uid(), step = d.step || 1;
  el.classList.add('sl');
  el.innerHTML = `<label for="${id}">${d.label}</label><div class="num"><input type="number" min="${d.min}" max="${d.max}" step="${step}" aria-label="${d.label}, число"><span>${d.unit || ''}</span></div><input type="range" id="${id}" min="${d.min}" max="${d.max}" step="${step}" title="Подвійне клацання повертає стандартне значення">`;
  const [num, rng] = $$('input', el);
  const put = v => { set(clamp(+v || 0, +d.min, +d.max)); show(); };
  const show = () => {
    const v = Math.round(get() * 10) / 10;
    rng.value = v; if (document.activeElement !== num) num.value = v;
    rng.style.setProperty('--p', (rng.value - d.min) / (d.max - d.min) * 100 + '%');
  };
  rng.addEventListener('input', () => put(rng.value));
  rng.addEventListener('change', done);
  rng.addEventListener('dblclick', () => { put(d.def); done(); });
  num.addEventListener('change', () => { put(num.value); num.value = Math.round(get() * 10) / 10; done(); });
  syncers.push(show);
}
$$('[data-sl]').forEach(el => buildSlider(el, () => getv(el.dataset.sl), v => { setv(el.dataset.sl, v); draw(); }, commit));

$$('[data-color]').forEach(el => {
  const d = el.dataset, sw = d.swatches ? d.swatches.split(',') : [];
  el.classList.add('col');
  el.innerHTML = `<div class="col-head"><span>${d.label}</span><input type="text" maxlength="7" spellcheck="false" aria-label="${d.label}, код"><input type="color" aria-label="${d.label}"></div>` + (sw.length ? `<div class="swatches">${sw.map(c => `<button style="background:${c}" data-c="${c}" aria-label="${c}" title="${c}"></button>`).join('')}</div>` : '');
  const [txt, pick] = $$('input', el);
  const put = v => { setv(d.color, v); draw(); sync(); };
  pick.addEventListener('input', () => put(pick.value)); pick.addEventListener('change', commit);
  txt.addEventListener('change', () => { let v = txt.value.trim(); if (v[0] !== '#') v = '#' + v; if (/^#[0-9a-f]{3}$/i.test(v)) v = '#' + [...v.slice(1)].map(x => x + x).join(''); if (/^#[0-9a-f]{6}$/i.test(v)) { put(v); commit(); } sync(); });
  $$('.swatches button', el).forEach(b => b.addEventListener('click', () => { put(b.dataset.c); commit(); }));
  syncers.push(() => { const v = getv(d.color); pick.value = v.toLowerCase(); if (document.activeElement !== txt) txt.value = v; $$('.swatches button', el).forEach(b => b.classList.toggle('on', b.dataset.c.toLowerCase() === v.toLowerCase())); });
});

$$('[data-seg]').forEach(el => {
  const p = el.dataset.seg;
  $$('button', el).forEach(b => b.addEventListener('click', () => { const v = b.dataset.v; setv(p, p.endsWith('weight') ? +v : v); draw(); commit(); saveDesign(); sync(); }));
  syncers.push(() => $$('button', el).forEach(b => { const on = b.dataset.v === String(getv(p)); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }));
});
$$('[data-vis]').forEach(el => {
  el.addEventListener('change', () => { vis()[el.dataset.vis] = el.checked; draw(); commit(); });
  syncers.push(() => { el.checked = vis()[el.dataset.vis]; });
});
syncers.push(() => $$('[data-on]').forEach(el => { el.hidden = !vis()[el.dataset.on]; }));
syncers.push(() => $$('[data-show]').forEach(el => {
  const [k, v] = el.dataset.show.split(':');
  const cur = k === 'fit' ? S.fit : getv('mask.' + k);
  el.hidden = !v.split(',').includes(cur);
}));

function buildFormats() {
  const box = $('#formats');
  for (const [k, f] of Object.entries(FORMATS)) {
    const b = document.createElement('button');
    const ar = f.w ? f.w / f.h : k === 'custom' ? 1.9 : 1.4, m = 22;
    b.dataset.f = k; b.setAttribute('role', 'radio');
    b.innerHTML = `<span class="shape"><i style="width:${ar > 1 ? m : m * ar}px;height:${ar > 1 ? m / ar : m}px;${k === 'custom' ? 'border-style:dashed' : ''}"></i></span><span><b>${f.name}</b><small>${f.hint}</small></span>`;
    b.addEventListener('click', () => {
      if (k === 'original' && !env.photo) return toast('Цей формат потребує фото.');
      S.format = k; settlePhoto(); if (sec === 'mask') setSec('frame'); draw(); commit();
    });
    box.append(b);
  }
}
buildFormats();
for (const [id, k] of [['#cw', 'w'], ['#ch', 'h']]) {
  $(id).addEventListener('change', e => { S.custom[k] = clamp(Math.round(+e.target.value) || 1080, 100, 6000); settlePhoto(); draw(); commit(); sync(); });
}

const fontList = () => [...FONTS.map(f => ({ family: f, label: f })), ...[...assets.values()].filter(a => a.kind === 'font').map(a => ({ family: a.family, label: a.name.replace(/\.\w+$/, ''), id: a.id }))];
let fontsShown = '';
function syncFonts() {
  const list = fontList(), key = list.map(f => f.family).join();
  if (key !== fontsShown) {
    fontsShown = key;
    $('#fontList').replaceChildren(...list.map(f => {
      const b = document.createElement('button');
      b.setAttribute('role', 'radio'); b.dataset.f = f.family; b.style.fontFamily = `"${f.family}"`; b.textContent = f.label;
      b.addEventListener('click', () => { S.text[part].font = f.family; draw(); commit(); });
      return b;
    }));
  }
  $$('#fontList button').forEach(b => { const on = b.dataset.f === S.text[part].font; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
}

function syncLogos() {
  $('#logoList').replaceChildren(...S.logos.map(l => {
    const a = assets.get(l.asset), li = document.createElement('li');
    li.className = l.id === selLogo ? 'on' : '';
    li.innerHTML = '<button class="pick"><img alt=""><span></span></button><label class="switch"><input type="checkbox" aria-label="Показувати"><i></i></label>';
    $('img', li).src = a.url; $('.pick span', li).textContent = a.name.replace(/\.\w+$/, '');
    $('.pick', li).addEventListener('click', () => { selLogo = l.id; sync(); draw(); });
    const chk = $('input', li); chk.checked = l.on;
    chk.addEventListener('change', () => { l.on = chk.checked; if (l.on) selLogo = l.id; draw(); commit(); });
    if (l.asset !== 'brand-logo') {
      const d = document.createElement('button'); d.className = 'del'; d.textContent = '✕'; d.title = 'Видалити логотип'; d.setAttribute('aria-label', 'Видалити логотип');
      d.addEventListener('click', () => { S.logos = S.logos.filter(x => x.id !== l.id); selLogo = S.logos.at(-1)?.id; commit(); draw(); });
      li.append(d);
    }
    return li;
  }));
  const l = curLogo();
  $('#logoProps').hidden = !l || !l.on;
  if (l) { $('#logoName').textContent = assets.get(l.asset).name.replace(/\.\w+$/, ''); $$('#anchors button').forEach(b => b.classList.toggle('on', b.dataset.a === l.anchor)); }
}
for (const [v, vn] of [['t', 'угорі'], ['m', 'посередині'], ['b', 'внизу']]) for (const [h, hn] of [['l', 'ліворуч'], ['c', 'по центру'], ['r', 'праворуч']]) {
  const b = document.createElement('button'); b.dataset.a = v + h; b.title = `${vn}, ${hn}`; b.setAttribute('aria-label', b.title);
  b.addEventListener('click', () => { const l = curLogo(); if (l) { l.anchor = v + h; draw(); commit(); } });
  $('#anchors').append(b);
}

const plural = (n, a, b, c) => n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c;

function sync() {
  syncers.forEach(f => f());
  syncLogos(); syncFonts();
  $$('#rail button').forEach(b => b.setAttribute('aria-current', b.dataset.sec === sec));
  $$('#panel section').forEach(s => s.classList.toggle('on', s.dataset.sec === sec));
  $$('#formats button').forEach(b => { const on = b.dataset.f === S.format; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
  $('#customSize').classList.toggle('on', S.format === 'custom'); $('#cw').value = S.custom.w; $('#ch').value = S.custom.h;
  const orig = S.format === 'original';
  $('[data-hide-original]').hidden = orig; $('#origNote').hidden = !orig;
  $('#fitSwatch').style.fill = S.bgColor;
  $('.sw.fill').style.setProperty('--fill', getv('mask.color'));
  $('#stampSel').value = getv('mask.stamp');
  const T = S.text; for (const [id, p] of [['#titleText', 'title'], ['#subText', 'sub']]) if (document.activeElement !== $(id)) $(id).value = T[p].text;
  $$('#partSeg button').forEach(b => b.classList.toggle('on', b.dataset.v === part)); $('#upperChk').checked = T[part].upper;
  const n = S.regions.length, r = curRegion();
  $('#maskScope').textContent = r ? '(вибрана ділянка)' : '';
  $('#maskActions').hidden = !r; $('#clearRegionsBtn').hidden = !n;
  $('#regionCount').textContent = n ? `Закрито ${n} ${plural(n, 'ділянку', 'ділянки', 'ділянок')}` : 'Ще нічого не закрито';
  $('#aiBtn').disabled = !env.photo || aiBusy;
  $('#compareBtn').hidden = !n; $('#zoomCtl').hidden = !(sec === 'mask' && env.photo);
  $('#undoBtn').disabled = !past.length; $('#redoBtn').disabled = !future.length;
  $('#saveBtn').disabled = $('#copyBtn').disabled = !started;
  $('#start').hidden = started; $('#status').style.visibility = started ? '' : 'hidden';
  const b = assets.get(S.banner.asset), im = document.createElement('img'); im.src = b.url; im.alt = b.name; $('#bannerPrev').replaceChildren(im);
}

function setSec(s) { if (s === sec) return; sec = s; selRegion = null; $('#panel').scrollTop = 0; $('#view').style.cursor = ''; sync(); draw(); }
$$('#rail button').forEach(b => b.addEventListener('click', () => setSec(b.dataset.sec)));

$('#stampSel').addEventListener('change', e => { setv('mask.stamp', e.target.value); draw(); commit(); saveDesign(); });
for (const [id, p] of [['#titleText', 'title'], ['#subText', 'sub']]) {
  $(id).addEventListener('input', e => { S.text[p].text = e.target.value; draw(); });
  $(id).addEventListener('change', commit);
  $(id).addEventListener('focus', () => { part = p; sync(); });
}
$$('#partSeg button').forEach(b => b.addEventListener('click', () => { part = b.dataset.v; sync(); }));
$('#upperChk').addEventListener('change', e => { S.text[part].upper = e.target.checked; draw(); commit(); });
$('#resetPosBtn').addEventListener('click', () => { S.zoom = 100; S.px = S.py = 0; draw(); commit(); });
$('#undoBtn').addEventListener('click', undo); $('#redoBtn').addEventListener('click', redo);
$('#resetDesignBtn').addEventListener('click', () => {
  const d = defaults(); d.regions = S.regions; d.text.title.text = S.text.title.text; if (S.format === 'original') d.format = 'original';
  S = d; selLogo = 'brand'; commit(); draw(); toast('Стандартне оформлення повернуто. Скасувати: Ctrl+Z.');
});

// ============================================================ Файли

const onFile = (id, fn) => $(id).addEventListener('change', async e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) await fn(f); });
onFile('#file', f => loadPhoto(f[0])); onFile('#changeFile', f => loadPhoto(f[0]));
onFile('#logoFile', f => addLogo(f[0]));
onFile('#fontFile', async f => {
  try { const a = await addAsset(f[0], 'font'); S.text[part].font = a.family; draw(); commit(); toast(`Шрифт «${a.name.replace(/\.\w+$/, '')}» додано.`); }
  catch { toast('Не вдалося відкрити шрифт. Підходять файли TTF, OTF, WOFF і WOFF2.'); }
});
onFile('#bannerFile', async f => {
  try { S.banner.asset = (await addAsset(f[0], 'image')).id; draw(); commit(); } catch { toast('Не вдалося відкрити файл. Підходять SVG, PNG, WebP і JPEG.'); }
});
$('#bannerStd').addEventListener('click', () => { S.banner.asset = 'brand-banner'; draw(); commit(); });
$$('label.file,.batch-drop').forEach(l => l.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === l) $('input', l).click(); }));

async function addLogo(file) {
  try {
    const a = await addAsset(file, 'image');
    const busy = new Set(S.logos.filter(l => l.on).map(l => l.anchor));
    const l = { id: uid(), asset: a.id, on: true, size: 12, anchor: ['tl', 'tr', 'bl', 'br'].find(x => !busy.has(x)) || 'mc', fx: 0, fy: 0, op: 100 };
    S.logos.push(l); selLogo = l.id; vis().logos = true; draw(); commit();
  } catch { toast('Не вдалося відкрити логотип. Підходять SVG, PNG, WebP і JPEG.'); }
}

async function loadPhoto(file) {
  if (!file) return;
  let img;
  const url = URL.createObjectURL(file);
  try { img = await loadImg(url); } catch { toast('Браузер не відкриває цей файл. Збережіть фото як JPEG або PNG і спробуйте ще раз.'); return; } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  metaInfo = inspectMetadata(await file.arrayBuffer());
  const nw = img.naturalWidth, nh = img.naturalHeight, k = Math.min(1, Math.sqrt(48e6 / (nw * nh)));
  const p = makeCanvas(nw * k, nh * k), c = p.getContext('2d'); c.imageSmoothingQuality = 'high'; c.drawImage(img, 0, 0, p.width, p.height);
  const q = Math.min(1, 2000 / Math.max(p.width, p.height));
  let small = p;
  if (q < 1) { small = makeCanvas(p.width * q, p.height * q); const sc = small.getContext('2d'); sc.imageSmoothingQuality = 'high'; sc.drawImage(p, 0, 0, small.width, small.height); }
  let alpha = false;
  if (!/jpe?g/.test(file.type)) { const d = shrink(small, 0, 0, small.width, small.height, 64, 64).getContext('2d').getImageData(0, 0, 64, 64).data; for (let i = 3; i < d.length; i += 4) if (d[i] < 250) { alpha = true; break; } }
  Object.assign(env, { photo: p, photoSmall: small, photoAlpha: alpha, photoId: uid() });
  patchCache.clear();
  fileBase = (file.name || 'image').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, '_') || 'image';
  $('#fileName').value = fileBase;
  S.regions = []; S.zoom = 100; S.px = S.py = 0; S.adj = defaults().adj; S.vignette = 0;
  selRegion = null; started = true; mv = { z: 1, x: 0, y: 0 }; sec = 'mask';
  showMeta(); resetHistory(); draw();
}
function showMeta() {
  const el = $('#meta'), m = metaInfo; el.className = '';
  const size = env.photo ? `${env.photo.width} × ${env.photo.height} px. ` : '';
  if (!m || !env.photo) { el.textContent = ''; return; }
  if (m.gps) { el.className = 'warn'; el.textContent = `У файлі є координати зйомки (${m.gps.map(x => x.toFixed(4)).join(', ')})${m.camera ? ', ' + m.camera : ''}. У збереженому файлі їх не буде.`; }
  else if (m.camera || m.date || m.any) el.textContent = size + `Є метадані${m.camera ? ': ' + m.camera : ''}${m.date ? ', ' + m.date.slice(0, 10).replace(/:/g, '.') : ''}. У збереженому файлі їх не буде.`;
  else el.textContent = size + 'Метаданих камери не знайдено.';
}
$('#noPhotoBtn').addEventListener('click', () => { started = true; if (S.format === 'original') S.format = 'square'; sec = 'text'; resetHistory(); draw(); $('#titleText').focus(); });

const stage = $('#stage');
stage.addEventListener('dragover', e => { e.preventDefault(); stage.classList.add('drag'); });
stage.addEventListener('dragleave', () => stage.classList.remove('drag'));
stage.addEventListener('drop', e => { e.preventDefault(); stage.classList.remove('drag'); loadPhoto(e.dataTransfer.files[0]); });
window.addEventListener('dragover', e => e.preventDefault()); window.addEventListener('drop', e => e.preventDefault());
window.addEventListener('paste', e => {
  if ($('#view-studio').hidden) return;
  const it = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
  if (it) { e.preventDefault(); const f = it.getAsFile(); loadPhoto(new File([f], 'screenshot.png', { type: f.type })); }
});

let toastT;
function toast(msg, ms = 5000) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); }

// ============================================================ Сцена

const view = $('#view'), comp = document.createElement('canvas');
let V = { k: 1, x: 0, y: 0 };                 // екранні px = логічні * k + зсув
let mv = { z: 1, x: 0, y: 0 };                // огляд фото в режимі приховування
let geo = null, guides = [], act = null, hover = null, queued = false;

function draw() { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; render(); }); } }

const fontSeen = new Set();
function needFonts() {
  const jobs = ['title', 'sub'].map(p => [`${S.text[p].weight} 40px "${S.text[p].font}"`, S.text[p].text + S.text[p].text.toLocaleUpperCase('uk')]);
  return Promise.all(jobs.map(([f, t]) => { const k = f + t; if (fontSeen.has(k) || !t) return 0; fontSeen.add(k); return document.fonts.load(f, t).then(() => 1, () => 0); })).then(r => { if (r.some(Boolean)) draw(); });
}

function render() {
  const dpr = Math.min(2, window.devicePixelRatio || 1), sw = stage.clientWidth, sh = stage.clientHeight;
  if (!sw || !sh) return;
  if (view.width !== Math.round(sw * dpr) || view.height !== Math.round(sh * dpr)) { view.width = Math.round(sw * dpr); view.height = Math.round(sh * dpr); }
  const c = view.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, view.width, view.height);
  if (!started) return;
  const masking = sec === 'mask' && env.photo, pad = Math.min(28, sw * 0.04);
  const { w: W, h: H } = masking ? { w: env.photo.width, h: env.photo.height } : outputSize(S, env.photo);
  const fit = Math.min((sw - 2 * pad) / W, (sh - 2 * pad) / H);
  if (masking) {
    const k = fit * mv.z, lx = Math.max(0, (W * k - sw) / 2 + 40), ly = Math.max(0, (H * k - sh) / 2 + 40);
    mv.x = mv.z === 1 ? 0 : clamp(mv.x, -lx, lx); mv.y = mv.z === 1 ? 0 : clamp(mv.y, -ly, ly);
    V = { k, x: (sw - W * k) / 2 + mv.x, y: (sh - H * k) / 2 + mv.y };
  } else V = { k: fit, x: Math.round((sw - W * fit) / 2), y: Math.round((sh - H * fit) / 2) };

  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.save(); c.shadowColor = 'rgba(0,1,32,.35)'; c.shadowBlur = 22 * dpr; c.shadowOffsetY = 5 * dpr; c.fillStyle = '#fff'; c.fillRect(V.x, V.y, W * V.k, H * V.k); c.restore();

  if (masking) {
    const src = W * V.k * dpr > env.photoSmall.width * 1.15 ? env.photo : env.photoSmall;
    drawPhoto(c, src, env.photo, env.photoId, env.hideMasks ? [] : S.regions, { x: V.x, y: V.y, w: W * V.k, h: H * V.k });
    if (!env.hideMasks) maskOverlay(c);
  } else {
    needFonts();
    geo = compose(comp, S, env, V.k * dpr, true);
    c.drawImage(comp, V.x, V.y, W * V.k, H * V.k);
    layoutOverlay(c, W, H);
  }
}

function strokeBoth(c, path, dash) {
  c.save(); c.setLineDash([]); c.lineWidth = 3; c.strokeStyle = 'rgba(0,1,32,.75)'; path(); c.stroke();
  c.lineWidth = 1.5; c.strokeStyle = dash ? '#fff' : '#ffd861'; if (dash) c.setLineDash([5, 4]); path(); c.stroke(); c.restore();
}
function handle(c, x, y) { c.beginPath(); c.arc(x, y, 6, 0, 7); c.fillStyle = '#ffd861'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = '#000120'; c.stroke(); }
const toScreen = b => ({ x: V.x + b.x * V.k, y: V.y + b.y * V.k, w: b.w * V.k, h: b.h * V.k });
const corners = b => [[b.x, b.y, 0], [b.x + b.w, b.y, 1], [b.x + b.w, b.y + b.h, 2], [b.x, b.y + b.h, 3]];

function outline(c, r, dash) {
  if (r.shape === 'brush' && act?.type !== 'draw') { const b = toScreen(regionBox(r)); return strokeBoth(c, () => { c.beginPath(); c.rect(b.x, b.y, b.w, b.h); }, dash); }
  const pts = r.shape === 'brush' ? { ...r, pts: r.pts.map(p => [V.x + p[0] * V.k, V.y + p[1] * V.k]) } : { ...r, ...toScreen(r) };
  if (r.shape === 'brush') { c.save(); tracePath(c, pts); c.lineWidth = r.bw * V.k; c.lineCap = c.lineJoin = 'round'; c.strokeStyle = 'rgba(255,216,97,.55)'; c.stroke(); c.restore(); }
  else strokeBoth(c, () => tracePath(c, pts), dash);
}
function maskOverlay(c) {
  for (const r of S.regions) if (r.id !== selRegion && r.id === hover) outline(c, r, true);
  const r = curRegion();
  if (r) { outline(c, r, false); if (r.shape !== 'brush') corners(toScreen(r)).forEach(p => handle(c, p[0], p[1])); }
  if (act?.type === 'draw' && act.r) outline(c, act.r, true);
}
function layoutOverlay(c, W, H) {
  const box = (b, dash) => { const s = toScreen(b); strokeBoth(c, () => { c.beginPath(); c.rect(s.x, s.y, s.w, s.h); }, dash); return s; };
  if (sec === 'logos') { const b = geo.logos.find(l => l.id === selLogo); if (b) { const s = box(b); handle(c, s.x + s.w, s.y + s.h); } }
  if (sec === 'text' && geo.text && (act?.type === 'text' || hover === 'text')) box(geo.text, true);
  if (sec === 'frame' && act?.type === 'photo' && S.fit !== 'cover') box(photoRect(S, env.photo, W, H), true);
  if (hover && hover !== selLogo) { const b = geo.logos.find(l => l.id === hover); if (b) box(b, true); }
  c.save(); c.strokeStyle = '#ffd861'; c.lineWidth = 1;
  for (const [ax, v] of guides) { c.beginPath(); if (ax === 'x') { c.moveTo(V.x + v * V.k, V.y); c.lineTo(V.x + v * V.k, V.y + H * V.k); } else { c.moveTo(V.x, V.y + v * V.k); c.lineTo(V.x + W * V.k, V.y + v * V.k); } c.stroke(); }
  c.restore();
}

// ============================================================ Миша, дотик, клавіатура

const pointers = new Map();
let pinch = null;
const at = e => { const r = view.getBoundingClientRect(); return { sx: e.clientX - r.left, sy: e.clientY - r.top, x: (e.clientX - r.left - V.x) / V.k, y: (e.clientY - r.top - V.y) / V.k }; };
const inside = (b, p, m = 0) => p.x >= b.x - m && p.x <= b.x + b.w + m && p.y >= b.y - m && p.y <= b.y + b.h + m;

function hitRegion(p) {
  for (let i = S.regions.length - 1; i >= 0; i--) {
    const r = S.regions[i];
    if (!inside(regionBox(r), p, 2 / V.k)) continue;
    if (r.shape === 'ellipse') { const a = (p.x - r.x - r.w / 2) / (r.w / 2), b = (p.y - r.y - r.h / 2) / (r.h / 2); if (a * a + b * b > 1.1) continue; }
    if (r.shape === 'brush' && !r.pts.some(q => Math.hypot(q[0] - p.x, q[1] - p.y) < r.bw / 2 + 4 / V.k)) continue;
    return r;
  }
}
function hitHandle(p) {
  const r = curRegion(); if (!r || r.shape === 'brush') return -1;
  return corners(toScreen(r)).findIndex(q => Math.hypot(q[0] - p.sx, q[1] - p.sy) < 14);
}
function hitLayout(p) {
  if (!geo) return null;
  const b = geo.logos.find(l => l.id === selLogo);
  if (sec === 'logos' && b) { const s = toScreen(b); if (Math.hypot(s.x + s.w - p.sx, s.y + s.h - p.sy) < 14) return { type: 'logosize', id: selLogo }; }
  for (const l of [...geo.logos].reverse()) if (inside(l, p, 4 / V.k)) return { type: 'logo', id: l.id };
  if (geo.text && inside(geo.text, p, 4 / V.k)) return { type: 'text' };
  if (env.photo && S.format !== 'original' && inside(photoRect(S, env.photo, geo.W, geo.H), p)) return { type: 'photo' };
  return null;
}

view.addEventListener('pointerdown', e => {
  if (!e.altKey) $('#toast').classList.remove('on');
  if (!started) return;
  pointers.set(e.pointerId, e); view.setPointerCapture(e.pointerId); view.focus({ preventScroll: true });
  if (pointers.size === 2) { act = null; const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) }; draw(); return; }
  if (pointers.size > 2) return;
  const p = at(e), masking = sec === 'mask' && env.photo;
  if (masking) {
    if (e.button === 1 || e.shiftKey) { e.preventDefault(); act = { type: 'pan', sx: p.sx, sy: p.sy, x: mv.x, y: mv.y }; return; }
    if (e.button !== 0) return;
    const h = hitHandle(p), r = curRegion();
    if (h >= 0) { const q = corners(r)[(h + 2) % 4]; act = { type: 'resize', ax: q[0], ay: q[1] }; }
    else {
      const t = M.shape === 'brush' && !(r && hitRegion(p) === r) ? null : hitRegion(p);
      if (t && !e.altKey) { selRegion = t.id; act = { type: 'move', p, o: copy(t) }; sync(); }
      else { selRegion = null; act = { type: 'draw', p, r: null }; if (M.shape === 'brush') act.r = newRegion({ shape: 'brush', pts: [[p.x, p.y]], bw: Math.min(env.photo.width, env.photo.height) * M.brush / 100 }); sync(); }
    }
    draw(); return;
  }
  if (e.button !== 0) return;
  const h = hitLayout(p); if (!h) return;
  if (h.type === 'logo' || h.type === 'logosize') {
    selLogo = h.id; if (sec !== 'logos') setSec('logos'); else sync();
    act = { ...h, p, b: geo.logos.find(l => l.id === h.id), size: curLogo().size };
  } else if (h.type === 'text') { if (sec !== 'text') setSec('text'); act = { ...h, p, y: S.text.y }; }
  else act = { ...h, p, px: S.px, py: S.py };
  draw();
});

const newRegion = g => { const { fx, str, color, stamp } = M; return { id: uid(), ...g, fx, str, color, stamp }; };

view.addEventListener('pointermove', e => {
  if (!started) return;
  if (pinch && pointers.has(e.pointerId)) {
    pointers.set(e.pointerId, e);
    const [a, b] = [...pointers.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    zoomAt(at({ clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 }), d / pinch.d); pinch.d = d; return;
  }
  const p = at(e);
  if (!act) return hoverAt(p);
  if (act.type === 'pan') { mv.x = act.x + p.sx - act.sx; mv.y = act.y + p.sy - act.sy; }
  else if (act.type === 'draw') {
    if (M.shape === 'brush') { for (const q of e.getCoalescedEvents?.() || [e]) { const t = at(q), l = act.r.pts.at(-1); if (Math.hypot(t.x - l[0], t.y - l[1]) > act.r.bw * 0.08) act.r.pts.push([t.x, t.y]); } }
    else act.r = newRegion({ shape: M.shape, x: Math.min(p.x, act.p.x), y: Math.min(p.y, act.p.y), w: Math.abs(p.x - act.p.x), h: Math.abs(p.y - act.p.y) });
  } else if (act.type === 'move') {
    const r = curRegion(), dx = p.x - act.p.x, dy = p.y - act.p.y;
    if (r.shape === 'brush') r.pts = act.o.pts.map(q => [q[0] + dx, q[1] + dy]); else { r.x = act.o.x + dx; r.y = act.o.y + dy; }
  } else if (act.type === 'resize') {
    const r = curRegion(), m = 6 / V.k;
    r.x = Math.min(p.x, act.ax); r.y = Math.min(p.y, act.ay); r.w = Math.max(m, Math.abs(p.x - act.ax)); r.h = Math.max(m, Math.abs(p.y - act.ay));
  } else if (act.type === 'photo') {
    if (sec !== 'frame' && Math.hypot(p.sx - act.p.sx, p.sy - act.p.sy) < 4) return;
    if (sec !== 'frame') setSec('frame');
    S.px = act.px + (p.x - act.p.x) / geo.W; S.py = act.py + (p.y - act.p.y) / geo.H; settlePhoto(); syncValues();
  } else if (act.type === 'text') {
    const m = geo.H * 0.05, free = geo.H - 2 * m - geo.text.h;
    if (free > 1) S.text.y = clamp(act.y + (p.y - act.p.y) / free * 100, 0, 100); syncValues();
  } else if (act.type === 'logo') {
    const b = act.b; let x = b.x + p.x - act.p.x, y = b.y + p.y - act.p.y;
    guides = [];
    if (!e.altKey) {
      const t = 5 / V.k, m = geo.W * 0.04;
      for (const [ax, v, g] of [['x', (geo.W - b.w) / 2, geo.W / 2], ['x', m, m], ['x', geo.W - b.w - m, geo.W - m]]) if (Math.abs(x - v) < t) { x = v; guides.push([ax, g]); break; }
      for (const [ax, v, g] of [['y', (geo.H - b.h) / 2, geo.H / 2], ['y', m, m], ['y', geo.H - b.h - m, geo.H - m]]) if (Math.abs(y - v) < t) { y = v; guides.push([ax, g]); break; }
    }
    if (Math.hypot(p.sx - act.p.sx, p.sy - act.p.sy) > 2) { moveLogoTo(curLogo(), x, y); syncValues(); }
  } else if (act.type === 'logosize') {
    const b = act.b, cx = b.x + b.w / 2, cy = b.y + b.h / 2, l = curLogo();
    l.size = clamp(act.size * Math.hypot(p.x - cx, p.y - cy) / Math.hypot(b.w / 2, b.h / 2), 3, 70);
    const n = logoRect(l, env.img(l.asset), geo.W, geo.H); moveLogoTo(l, cx - n.w / 2, cy - n.h / 2); syncValues();
  }
  draw();
});
const syncValues = () => { syncers.forEach(f => f()); if (sec === 'logos') $$('#anchors button').forEach(b => b.classList.toggle('on', b.dataset.a === curLogo()?.anchor)); };

function hoverAt(p) {
  let cur = '', h = null;
  if (sec === 'mask' && env.photo) {
    const k = hitHandle(p), r = hitRegion(p); h = r?.id || null;
    cur = k >= 0 ? (k % 2 ? 'nesw-resize' : 'nwse-resize') : r && M.shape !== 'brush' ? 'move' : 'crosshair';
  } else { const t = hitLayout(p); h = t?.type === 'text' ? 'text' : t?.id || null; cur = !t ? '' : t.type === 'logosize' ? 'nwse-resize' : t.type === 'text' ? 'ns-resize' : t.type === 'logo' ? 'move' : 'grab'; }
  view.style.cursor = cur;
  if (h !== hover) { hover = h; draw(); }
}
function endPointer(e) {
  pointers.delete(e.pointerId);
  if (pinch) { if (pointers.size < 2) pinch = null; commit(); return; }
  if (!act) return;
  if (act.type === 'draw' && act.r && e.type !== 'pointercancel') {
    const r = act.r;
    if (r.shape === 'brush' || (r.w * V.k > 5 && r.h * V.k > 5)) { if (r.shape === 'brush') r.pts = r.pts.map(q => q.map(v => Math.round(v * 10) / 10)); S.regions.push(r); selRegion = r.shape === 'brush' ? null : r.id; }
  }
  act = null; guides = []; commit(); sync(); draw();
}
view.addEventListener('pointerup', endPointer); view.addEventListener('pointercancel', endPointer);
view.addEventListener('pointerleave', () => { if (hover) { hover = null; draw(); } });

function zoomAt(p, f) {
  if (sec === 'mask' && env.photo) {
    const z = clamp(mv.z * f, 1, 12), g = z / mv.z, sw = stage.clientWidth, sh = stage.clientHeight;
    mv.x = p.sx - sw / 2 - (p.sx - sw / 2 - mv.x) * g; mv.y = p.sy - sh / 2 - (p.sy - sh / 2 - mv.y) * g; mv.z = z;
  } else if (sec === 'frame' && env.photo && S.format !== 'original') {
    const z = clamp(S.zoom * f, S.fit === 'cover' ? 100 : 20, 400), g = z / S.zoom, { W, H } = geo, R = photoRect(S, env.photo, W, H);
    const cx = p.x - (p.x - R.x - R.w / 2) * g, cy = p.y - (p.y - R.y - R.h / 2) * g;
    S.zoom = z; S.px = cx / W - 0.5; S.py = cy / H - 0.5; settlePhoto(); syncValues();
  } else if (sec === 'logos' && curLogo()?.on) {
    const l = curLogo(), b = geo.logos.find(x => x.id === l.id); if (!b) return;
    l.size = clamp(l.size * f, 3, 70);
    if (!l.anchor) { const n = logoRect(l, env.img(l.asset), geo.W, geo.H); moveLogoTo(l, b.x + (b.w - n.w) / 2, b.y + (b.h - n.h) / 2); }
    syncValues();
  } else return;
  draw();
}
let wheelT;
view.addEventListener('wheel', e => { if (!started) return; e.preventDefault(); zoomAt(at(e), Math.exp(-clamp(e.deltaY * (e.deltaMode ? 20 : 1), -120, 120) * 0.0016)); clearTimeout(wheelT); wheelT = setTimeout(commit, 350); }, { passive: false });
const midZoom = f => zoomAt({ sx: stage.clientWidth / 2, sy: stage.clientHeight / 2 }, f);
$('#zIn').addEventListener('click', () => midZoom(1.4)); $('#zOut').addEventListener('click', () => midZoom(1 / 1.4));
$('#zFit').addEventListener('click', () => { mv = { z: 1, x: 0, y: 0 }; draw(); });

const compare = on => { if (env.hideMasks !== on) { env.hideMasks = on; draw(); } };
const cmp = $('#compareBtn');
cmp.addEventListener('pointerdown', e => { cmp.setPointerCapture(e.pointerId); compare(true); });
for (const t of ['pointerup', 'pointercancel', 'blur']) cmp.addEventListener(t, () => compare(false));
window.addEventListener('blur', () => compare(false));

window.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closePop(); if (selRegion) { selRegion = null; sync(); draw(); } }
  if ($('#view-studio').hidden || !started) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'range' && e.target.type !== 'checkbox';
  if ((e.ctrlKey || e.metaKey) && !typing) {
    if (e.code === 'KeyZ') { e.preventDefault(); e.shiftKey ? redo() : undo(); } else if (e.code === 'KeyY') { e.preventDefault(); redo(); }
    return;
  }
  if (e.target !== view && e.target !== document.body) { if (e.target === cmp && e.code === 'Space') { e.preventDefault(); compare(true); } return; }
  if (e.code === 'Space') { e.preventDefault(); compare(true); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selRegion) { e.preventDefault(); delRegion(); return; }
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!dir) return;
  const n = e.shiftKey ? 10 : 1, r = curRegion();
  if (sec === 'mask' && r) { const s = n / V.k; if (r.shape === 'brush') r.pts = r.pts.map(q => [q[0] + dir[0] * s, q[1] + dir[1] * s]); else { r.x += dir[0] * s; r.y += dir[1] * s; } }
  else if (sec === 'logos' && curLogo()?.on) { const l = curLogo(), b = logoRect(l, env.img(l.asset), geo.W, geo.H); moveLogoTo(l, b.x + dir[0] * n, b.y + dir[1] * n); }
  else if (sec === 'frame' && env.photo && S.format !== 'original') { S.px += dir[0] * n / geo.W; S.py += dir[1] * n / geo.H; settlePhoto(); }
  else return;
  e.preventDefault(); syncValues(); draw(); clearTimeout(wheelT); wheelT = setTimeout(commit, 350);
});
window.addEventListener('keyup', e => { if (e.code === 'Space') compare(false); });

// ============================================================ Приховування

function delRegion() { S.regions = S.regions.filter(r => r.id !== selRegion); selRegion = null; commit(); draw(); }
$('#delRegionBtn').addEventListener('click', delRegion);
$('#clearRegionsBtn').addEventListener('click', () => { S.regions = []; selRegion = null; commit(); draw(); toast('Усі ділянки прибрано. Скасувати: Ctrl+Z.'); });
$('#fxAllBtn').addEventListener('click', () => { const r = curRegion(); if (!r) return; const { fx, str, color, stamp } = r; S.regions.forEach(x => Object.assign(x, { fx, str, color, stamp })); commit(); draw(); });

let aiBusy = false;
$('#aiBtn').addEventListener('click', async () => {
  const btn = $('#aiBtn'), label = btn.textContent, id = env.photoId, W = env.photo.width, H = env.photo.height;
  aiBusy = true; btn.disabled = true; btn.textContent = 'Шукаю обличчя…';
  await new Promise(r => setTimeout(r, 30));
  try {
    const faces = await FaceFinder.detect(env.photo);
    if (id !== env.photoId) return;
    const pad = M.pad / 100; let n = 0;
    for (const f of faces) {
      const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
      if (S.regions.some(r => r.shape !== 'brush' && inside(r, { x: cx, y: cy }))) continue;
      // Рамка моделі: від чола до підборіддя. Додаємо волосся, вуха, головний убір.
      const sd = f.w * (0.08 + 0.32 * pad), tp = f.h * (0.12 + 0.55 * pad), bt = f.h * (0.04 + 0.22 * pad);
      const x = Math.max(-f.w * 0.1, f.x - sd), y = Math.max(-f.h * 0.1, f.y - tp);
      S.regions.push(newRegion({ shape: 'ellipse', x, y, w: Math.min(W + f.w * 0.1, f.x + f.w + sd) - x, h: Math.min(H + f.h * 0.1, f.y + f.h + bt) - y })); n++;
    }
    selRegion = null; commit(); draw();
    toast(!faces.length ? 'Облич не знайдено. Якщо вони є на фото, обведіть їх власноруч.' : !n ? 'Нових облич не знайдено, усі вже закриті.' : `Закрито ${n} ${plural(n, 'обличчя', 'обличчя', 'облич')}. Перегляньте все фото: у профіль або в масці обличчя можна пропустити.`, 7000);
  } catch (err) {
    console.error(err);
    toast(location.protocol === 'file:' ? 'Пошук облич працює лише на сайті або через локальний сервер. Поки обведіть обличчя власноруч.' : 'Не вдалося запустити пошук облич. Оновіть сторінку або обведіть обличчя власноруч.', 8000);
  } finally { aiBusy = false; btn.textContent = label; sync(); }
});

// ============================================================ Збереження

async function exportBlob(type, q) {
  await Promise.all(['title', 'sub'].map(p => document.fonts.load(`${S.text[p].weight} 40px "${S.text[p].font}"`, (S.text[p].text + S.text[p].text.toLocaleUpperCase('uk')) || 'а').catch(() => {})));
  const out = document.createElement('canvas'), hid = env.hideMasks; env.hideMasks = false;
  compose(out, S, env, 1, false); env.hideMasks = hid;
  return new Promise((ok, bad) => out.toBlob(b => b ? ok(b) : bad(new Error('Файл завеликий для цього браузера')), type, q));
}
function saveAs(blob, name) { const a = document.createElement('a'); a.download = name; a.href = URL.createObjectURL(blob); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }

const pop = $('#savePop'), saveBtn = $('#saveBtn');
function closePop() { pop.hidden = true; saveBtn.setAttribute('aria-expanded', false); }
saveBtn.addEventListener('click', () => { pop.hidden = !pop.hidden; saveBtn.setAttribute('aria-expanded', !pop.hidden); popSync(); });
document.addEventListener('pointerdown', e => { if (!pop.hidden && !e.target.closest('.save-wrap')) closePop(); });
const qEl = $('#qualityRow'); Object.assign(qEl.dataset, { label: 'Якість', min: 50, max: 100, def: 88, unit: '%' });
buildSlider(qEl, () => exp.q, v => { exp.q = v; }, () => {});
$$('#expFormat button').forEach(b => b.addEventListener('click', () => { exp.type = b.dataset.v; popSync(); }));
function popSync() {
  $$('#expFormat button').forEach(b => b.classList.toggle('on', b.dataset.v === exp.type)); qEl.hidden = exp.type === 'image/png';
  const { w, h } = outputSize(S, env.photo), n = S.regions.length;
  $('#saveInfo').textContent = `${w} × ${h} px, без метаданих. ` + (env.photo ? n ? `Закрито ${n} ${plural(n, 'ділянку', 'ділянки', 'ділянок')}.` : 'Жодної ділянки не закрито.' : '');
}
$('#downloadBtn').addEventListener('click', async () => {
  try {
    const b = await exportBlob(exp.type, exp.q / 100), ext = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' }[b.type] || 'png';
    const nm = ($('#fileName').value.trim() || 'image').replace(/[\\/:*?"<>|]+/g, '_');
    saveAs(b, `${nm}_${S.format}.${ext}`); closePop(); toast(`Збережено: ${nm}_${S.format}.${ext}, ${Math.max(1, Math.round(b.size / 1024))} КБ`);
  } catch (e) { toast('Не вдалося зберегти: ' + e.message); }
});
$('#copyBtn').addEventListener('click', async () => {
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': exportBlob('image/png') })]); toast('Зображення скопійовано.'); }
  catch { toast('Браузер не дозволив копіювання. Збережіть файл.'); }
});

// ============================================================ Пакетне очищення

let batch = [];
const addBatch = f => { batch.push(...[...f].filter(x => x.type.startsWith('image/'))); showBatch(); };
onFile('#batchFile', addBatch);
const bd = $('#batchDrop');
bd.addEventListener('dragover', () => bd.classList.add('over')); bd.addEventListener('dragleave', () => bd.classList.remove('over'));
bd.addEventListener('drop', e => { e.preventDefault(); bd.classList.remove('over'); addBatch(e.dataTransfer.files); });
function showBatch() {
  $('#batchList').replaceChildren(...batch.map((f, i) => {
    const li = document.createElement('li'), s = document.createElement('span'), b = document.createElement('button');
    s.textContent = `${f.name}, ${Math.round(f.size / 1024)} КБ`; b.textContent = '✕'; b.setAttribute('aria-label', 'Прибрати зі списку');
    b.addEventListener('click', () => { batch.splice(i, 1); showBatch(); }); li.append(s, b); return li;
  }));
  $('#batchCount').textContent = batch.length ? `${batch.length} фото` : ''; $('#batchBtn').disabled = !batch.length;
}
$('#batchBtn').addEventListener('click', async () => {
  const btn = $('#batchBtn'), label = btn.textContent, zip = new JSZip(), max = +$('#batchSize').value, type = $('#batchFormat').value, bad = [], used = new Set();
  btn.disabled = true;
  for (const [i, f] of batch.entries()) {
    btn.textContent = `Очищення ${i + 1} з ${batch.length}`;
    const url = URL.createObjectURL(f);
    try {
      const im = await loadImg(url), k = max ? Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)) : 1, cv = makeCanvas(im.naturalWidth * k, im.naturalHeight * k), c = cv.getContext('2d');
      if (type === 'image/jpeg') { c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); }
      c.imageSmoothingQuality = 'high'; c.drawImage(im, 0, 0, cv.width, cv.height);
      const b = await new Promise((ok, no) => cv.toBlob(x => x ? ok(x) : no(), type, 0.88)), ext = { 'image/webp': 'webp', 'image/jpeg': 'jpg' }[b.type] || 'png', base = f.name.replace(/\.[^.]+$/, '');
      let name = `${base}.${ext}`; for (let n = 2; used.has(name); n++) name = `${base}_${n}.${ext}`;
      used.add(name); zip.file(name, b);
    } catch { bad.push(f.name); } finally { URL.revokeObjectURL(url); }
  }
  if (used.size) saveAs(await zip.generateAsync({ type: 'blob' }), `clean_${new Date().toISOString().slice(0, 10)}.zip`);
  btn.textContent = label; batch = batch.filter(f => bad.includes(f.name)); showBatch();
  if (bad.length) $('#batchCount').textContent = `Не вдалося відкрити: ${bad.join(', ')}`;
});

// ============================================================ Запуск

$$('.tabs button').forEach(b => b.addEventListener('click', () => {
  $$('.tabs button').forEach(x => x.setAttribute('aria-selected', x === b));
  for (const t of ['studio', 'batch', 'memo']) $('#view-' + t).hidden = t !== b.dataset.tab;
  $$('.top-actions>*').forEach(x => { if (x.id !== 'themeBtn') x.hidden = b.dataset.tab !== 'studio'; });
  draw();
}));
const setTheme = t => { document.documentElement.dataset.theme = t; };
let theme; try { theme = localStorage.getItem('image-studio-theme'); } catch { /* немає доступу */ }
setTheme(theme || (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light'));
$('#themeBtn').addEventListener('click', () => { const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; setTheme(t); try { localStorage.setItem('image-studio-theme', t); } catch { /* немає доступу */ } });
$('#brandMark').innerHTML = BRAND_LOGO_SVG;
new ResizeObserver(draw).observe(stage);
document.fonts.load('700 40px Commissioner', 'ЦЕНЗУРА ДСП OPSEC').then(() => { patchCache.clear(); draw(); });
restore().then(() => { resetHistory(); draw(); document.documentElement.dataset.ready = '1'; });
