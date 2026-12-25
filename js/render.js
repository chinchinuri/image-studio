// Геометрія та малювання композиції. Жодних звернень до інтерфейсу.
// Одна й та сама функція photoRect() використовується і для малювання, і для
// перерахунку координат, тому маски завжди збігаються зі знімком.

const FORMATS = {
  square:   { name: 'Квадрат', hint: 'Telegram, Facebook', w: 1080, h: 1080 },
  portrait: { name: 'Стрічка 4:5', hint: 'Instagram', w: 1080, h: 1350 },
  story:    { name: 'Історія', hint: 'Stories, Reels', w: 1080, h: 1920 },
  wide:     { name: 'Широкий', hint: 'X, YouTube', w: 1920, h: 1080 },
  web:      { name: 'Сайт', hint: 'cip.gov.ua', w: 1600, h: 1200 },
  original: { name: 'Як у фото', hint: 'Без кадрування' },
  custom:   { name: 'Свій розмір', hint: 'Довільний' }
};

const FONTS = ['e-Ukraine Head', 'e-Ukraine', 'Fixel', 'Montserrat', 'Manrope', 'Commissioner', 'Rubik', 'Roboto Condensed', 'Oswald', 'Unbounded', 'Lora', 'Playfair Display'];

const HAS_FILTER = 'filter' in CanvasRenderingContext2D.prototype;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}

function outputSize(S, photo) {
  if (S.format === 'original') return photo ? { w: photo.width, h: photo.height } : { w: 1080, h: 1080 };
  if (S.format === 'custom') return { w: S.custom.w, h: S.custom.h };
  return FORMATS[S.format];
}

const visKey = S => S.format === 'web' ? 'web' : S.format === 'original' ? 'original' : 'social';

// Прямокутник, який займає фото в координатах макета. s — макетних пікселів на піксель фото.
function photoRect(S, photo, W, H) {
  const pw = photo.width, ph = photo.height;
  if (S.format === 'original') return { x: 0, y: 0, w: W, h: H, s: W / pw };
  const cover = S.fit === 'cover';
  const base = cover ? Math.max(W / pw, H / ph) : Math.min(W / pw, H / ph);
  const s = base * (cover ? Math.max(1, S.zoom / 100) : S.zoom / 100);
  const w = pw * s, h = ph * s;
  let x = (W - w) / 2 + S.px * W, y = (H - h) / 2 + S.py * H;
  if (cover) { x = clamp(x, W - w, 0); y = clamp(y, H - h, 0); }
  else {
    const m = Math.min(W, H) * 0.08;                 // фото не можна загубити за краєм
    x = clamp(x, m - w, W - m); y = clamp(y, m - h, H - m);
  }
  return { x, y, w, h, s };
}

// ---------- Приховування ділянок ----------

function regionBox(r) {
  if (r.shape !== 'brush') return { x: r.x, y: r.y, w: r.w, h: r.h };
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, y] of r.pts) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
  const p = r.bw / 2;
  return { x: a - p, y: b - p, w: c - a + 2 * p, h: d - b + 2 * p };
}

function tracePath(c, r) {
  c.beginPath();
  if (r.shape === 'rect') c.rect(r.x, r.y, r.w, r.h);
  else if (r.shape === 'ellipse') c.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
  else {
    c.moveTo(r.pts[0][0], r.pts[0][1]);
    if (r.pts.length === 1) c.lineTo(r.pts[0][0] + 0.01, r.pts[0][1]);
    for (const p of r.pts) c.lineTo(p[0], p[1]);
  }
}

// Зменшення з усередненням: сітка справді втрачає деталі, а не вибирає окремі пікселі.
function shrink(src, sx, sy, sw, sh, cw, ch) {
  let w = Math.max(cw, Math.min(768, sw)), h = Math.max(ch, Math.min(768, sh));
  let cur = makeCanvas(w, h), c = cur.getContext('2d');
  c.imageSmoothingQuality = 'high';
  c.drawImage(src, sx, sy, sw, sh, 0, 0, cur.width, cur.height);
  while (cur.width > cw || cur.height > ch) {
    const n = makeCanvas(Math.max(cw, Math.ceil(cur.width / 2)), Math.max(ch, Math.ceil(cur.height / 2)));
    c = n.getContext('2d'); c.imageSmoothingQuality = 'high';
    c.drawImage(cur, 0, 0, n.width, n.height);
    cur = n;
  }
  return cur;
}

function smoothUp(grid, w, h) {
  let cur = grid;
  while (cur.width * 2 < w && cur.height * 2 < h) {
    const n = makeCanvas(cur.width * 2, cur.height * 2), c = n.getContext('2d');
    c.imageSmoothingQuality = 'high'; c.drawImage(cur, 0, 0, n.width, n.height);
    cur = n;
  }
  return cur;
}

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;

function fitLabel(c, text, w, h, maxH, weight = 700) {
  let size = h * maxH;
  c.font = `${weight} ${size}px Commissioner, sans-serif`;
  const tw = c.measureText(text).width;
  if (tw > w * 0.8) size *= w * 0.8 / tw;
  c.font = `${weight} ${size}px Commissioner, sans-serif`;
  c.textAlign = 'center'; c.textBaseline = 'middle';
}

const patchCache = new Map();

// Готовий непрозорий шматок зображення для ділянки r у координатах фото.
function regionPatch(photo, r, photoId) {
  const key = photoId + JSON.stringify(r);
  const cached = patchCache.get(key);
  if (cached) return cached;

  const full = regionBox(r);
  const x = Math.max(0, Math.floor(full.x)), y = Math.max(0, Math.floor(full.y));
  const w = Math.min(photo.width, Math.ceil(full.x + full.w)) - x, h = Math.min(photo.height, Math.ceil(full.y + full.h)) - y;
  if (w < 1 || h < 1) return null;

  const k = Math.min(1600 / Math.max(w, h), Math.max(1, 400 / Math.max(w, h)));
  const out = makeCanvas(w * k, h * k), c = out.getContext('2d');
  const OW = out.width, OH = out.height;

  const long = Math.max(full.w, full.h);
  const cell = long / lerp(14, 3, (r.str - 1) / 99);
  const cw = Math.max(1, Math.round(w / cell)), ch = Math.max(1, Math.round(h / cell));

  const soften = () => { c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'; c.drawImage(smoothUp(shrink(photo, x, y, w, h, cw, ch), OW, OH), 0, 0, OW, OH); };
  const cx = (full.x + full.w / 2 - x) * k, cy = (full.y + full.h / 2 - y) * k, fw = full.w * k, fh = full.h * k;

  if (r.fx === 'blur') soften();
  else if (r.fx === 'pixelate' || r.fx === 'noise') {
    const g = shrink(photo, x, y, w, h, cw, ch), gc = g.getContext('2d');
    const d = gc.getImageData(0, 0, g.width, g.height);
    // Випадковий зсув кожної клітинки не дає відновити вміст за відомою сіткою.
    const amp = r.fx === 'noise' ? 70 : 26;
    for (let i = 0; i < d.data.length; i += 4) for (let q = 0; q < 3; q++) d.data[i + q] += (Math.random() - 0.5) * amp;
    gc.putImageData(d, 0, 0);
    c.imageSmoothingEnabled = false;
    c.drawImage(g, 0, 0, OW, OH);
    if (r.fx === 'noise') {
      const id = c.getImageData(0, 0, OW, OH), p = id.data;
      for (let i = 0; i < p.length; i += 4) { const n = (Math.random() - 0.5) * 150; p[i] += n; p[i + 1] += n; p[i + 2] += n; }
      c.putImageData(id, 0, 0);
    }
  } else if (r.fx === 'fill' || r.fx === 'tape') {
    c.fillStyle = r.fx === 'tape' ? '#000' : r.color;
    c.fillRect(0, 0, OW, OH);
    if (r.fx === 'tape' && r.shape !== 'brush') {
      c.fillStyle = '#fff'; fitLabel(c, 'ЦЕНЗУРА', fw, fh, 0.4); c.fillText('ЦЕНЗУРА', cx, cy);
    }
  } else if (r.fx === 'stamp') {
    if (EMOJI.test(r.stamp)) {
      soften();
      c.font = `${Math.min(fw, fh) * 0.86}px sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillStyle = '#ffd861'; c.fillText(r.stamp, cx, cy + Math.min(fw, fh) * 0.05);
    } else {
      c.fillStyle = '#000120'; c.fillRect(0, 0, OW, OH);
      c.fillStyle = '#ffd861'; fitLabel(c, r.stamp, fw, fh, 0.42); c.fillText(r.stamp, cx, cy);
    }
  }

  // Обрізка за формою ділянки
  c.globalCompositeOperation = 'destination-in';
  c.setTransform(k, 0, 0, k, -x * k, -y * k);
  tracePath(c, r);
  if (r.shape === 'brush') { c.lineWidth = r.bw; c.lineCap = c.lineJoin = 'round'; c.stroke(); } else c.fill();

  const res = { cv: out, x, y, w, h };
  patchCache.set(key, res);
  if (patchCache.size > 160) patchCache.delete(patchCache.keys().next().value);
  return res;
}

// Фото разом із закритими ділянками. src — повний знімок або його зменшена копія.
function drawPhoto(c, src, photo, photoId, regions, R) {
  c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
  c.drawImage(src, R.x, R.y, R.w, R.h);
  for (const r of regions) {
    const p = regionPatch(photo, r, photoId);
    if (!p) continue;
    const sx = R.w / photo.width, sy = R.h / photo.height;
    c.drawImage(p.cv, R.x + p.x * sx, R.y + p.y * sy, p.w * sx, p.h * sy);
  }
}

// ---------- Логотипи, плашка, текст ----------

function logoRect(l, img, W, H) {
  const side = Math.min(W, H) * l.size / 100, ar = img.naturalWidth / img.naturalHeight || 1;
  const w = side * Math.sqrt(ar), h = side / Math.sqrt(ar);
  if (l.anchor) {
    const m = W * 0.04, [v, g] = l.anchor;
    return { w, h, x: g === 'l' ? m : g === 'r' ? W - w - m : (W - w) / 2, y: v === 't' ? m : v === 'b' ? H - h - m : (H - h) / 2 };
  }
  return { w, h, x: (W - w) * l.fx, y: (H - h) * l.fy };
}

function bannerRect(S, img, W, H) {
  const w = W * S.banner.width / 100, h = w * (img.naturalHeight / img.naturalWidth || 97 / 1162);
  return { x: (W - w) / 2, y: H - h - H * S.banner.margin / 1000, w, h };
}

function wrap(c, text, max) {
  const out = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/ +/).filter(Boolean)) {
      const t = line ? line + ' ' + word : word;
      if (line && c.measureText(t).width > max) { out.push(line); line = word; } else line = t;
    }
    out.push(line);
  }
  return out;
}

const fontSpec = (f, size) => `${f.weight} ${size}px "${f.font}", "Commissioner", sans-serif`;

function textLayout(c, S, W, H) {
  const T = S.text, u = Math.min(W, H) / 1080, max = W * 0.91 * T.width / 100;
  const blocks = [];
  for (const [part, lh] of [['title', 1.2], ['sub', 1.4]]) {
    let str = T[part].text.trim();
    if (!str) continue;
    if (T[part].upper) str = str.toLocaleUpperCase('uk');
    let size = T[part].size * u;
    c.font = fontSpec(T[part], size);
    const widest = Math.max(...str.split(/\s+/).map(w => c.measureText(w).width));
    if (widest > max) { size *= max / widest * 0.995; c.font = fontSpec(T[part], size); }   // довге слово не вилазить за край
    blocks.push({ part, size, lh: size * lh, lines: wrap(c, str, max) });
  }
  if (!blocks.length) return null;
  const gap = blocks.length > 1 ? 14 * u : 0;
  const h = blocks.reduce((a, b) => a + b.lh * b.lines.length, 0) + gap;
  const m = H * 0.05, mx = W * 0.045;
  const x = T.align === 'left' ? mx : T.align === 'right' ? W - mx - max : (W - max) / 2;
  return { blocks, gap, x, y: m + (H - 2 * m - h) * T.y / 100, w: max, h };
}

function drawText(c, S, L) {
  let y = L.y;
  const al = S.text.align, x = al === 'left' ? L.x : al === 'right' ? L.x + L.w : L.x + L.w / 2;
  c.textAlign = al; c.textBaseline = 'alphabetic';
  L.blocks.forEach((b, i) => {
    c.font = fontSpec(S.text[b.part], b.size); c.fillStyle = S.text[b.part].color;
    for (const line of b.lines) { c.fillText(line, x, y + (b.lh - b.size) / 2 + b.size * 0.82); y += b.lh; }
    if (i === 0) y += L.gap;
  });
}

// ---------- Корекція ----------

function pixelPass(c, w, h, adj, sharp) {
  const id = c.getImageData(0, 0, w, h), d = id.data;
  if (adj) {
    const b = adj.bright / 100, k = adj.contrast / 100, s = adj.sat / 100;
    for (let i = 0; i < d.length; i += 4) {
      const R = (d[i] * b - 127.5) * k + 127.5, G = (d[i + 1] * b - 127.5) * k + 127.5, B = (d[i + 2] * b - 127.5) * k + 127.5;
      const l = 0.213 * R + 0.715 * G + 0.072 * B;
      d[i] = l + (R - l) * s; d[i + 1] = l + (G - l) * s; d[i + 2] = l + (B - l) * s;
    }
  }
  if (sharp > 0) {
    const a = sharp / 100 * 0.4, f = new Uint8ClampedArray(d), row = w * 4;
    for (let y = 1; y < h - 1; y++) for (let i = y * row + 4, e = (y + 1) * row - 4; i < e; i++) {
      if ((i & 3) === 3) continue;
      d[i] = f[i] * (1 + 4 * a) - (f[i - row] + f[i + row] + f[i - 4] + f[i + 4]) * a;
    }
  }
  c.putImageData(id, 0, 0);
}

const rgba = (hex, a) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;

/* Малює макет на полотні cv. env: { photo, photoSmall, photoId, img(assetId) }, k — масштаб виводу. */
function compose(cv, S, env, k, preview) {
  const { w: W, h: H } = outputSize(S, env.photo), regions = env.hideMasks ? [] : S.regions;
  const pw = Math.max(1, Math.round(W * k)), ph = Math.max(1, Math.round(H * k));
  if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
  const c = cv.getContext('2d', { willReadFrequently: false });
  const base = () => c.setTransform(pw / W, 0, 0, ph / H, 0, 0);
  c.setTransform(1, 0, 0, 1, 0, 0);
  const vis = S.vis[visKey(S)], A = S.adj;
  const plain = A.bright === 100 && A.contrast === 100 && A.sat === 100;
  const color = plain ? '' : `brightness(${A.bright}%) contrast(${A.contrast}%) saturate(${A.sat}%)`;

  c.fillStyle = S.bgColor; c.fillRect(0, 0, pw, ph);

  if (env.photo) {
    const src = preview ? env.photoSmall : env.photo;
    const R = photoRect(S, env.photo, W, H);
    const blurFit = S.format !== 'original' && S.fit === 'blur';
    if (blurFit) {
      const q = 480 / Math.max(W, H), b = makeCanvas(W * q, H * q), bc = b.getContext('2d');
      const s = Math.max(W / env.photo.width, H / env.photo.height) * 1.1;
      const bw = env.photo.width * s * q, bh = env.photo.height * s * q;
      drawPhoto(bc, env.photoSmall, env.photo, env.photoId, regions, { x: (b.width - bw) / 2, y: (b.height - bh) / 2, w: bw, h: bh });
      c.save(); base();
      c.imageSmoothingQuality = 'high';
      const rad = S.bgBlur * Math.min(W, H) / 1080, o = rad * 2;
      if (HAS_FILTER) { c.filter = `${color} blur(${rad * k}px)`.trim(); c.drawImage(b, -o, -o, W + 2 * o, H + 2 * o); }
      else c.drawImage(rad > 1 ? smoothUp(shrink(b, 0, 0, b.width, b.height, Math.ceil(W / rad / 1.5), Math.ceil(H / rad / 1.5)), W, H) : b, 0, 0, W, H);
      c.filter = 'none';
      c.fillStyle = `rgba(0,0,0,${S.bgDim / 100})`; c.fillRect(0, 0, W, H);
      c.shadowColor = 'rgba(0,0,0,.6)'; c.shadowBlur = 30 * k * Math.min(W, H) / 1080; c.shadowOffsetY = 8 * k;
      c.fillStyle = '#000'; if (!env.photoAlpha) c.fillRect(R.x + 1, R.y + 1, R.w - 2, R.h - 2);
      c.restore();
    }
    c.save(); base();
    if (color && HAS_FILTER) c.filter = color;
    drawPhoto(c, src, env.photo, env.photoId, regions, R);
    c.restore();
    if ((color && !HAS_FILTER) || A.sharp > 0) pixelPass(c, pw, ph, color && !HAS_FILTER ? A : null, A.sharp);
  }

  c.save(); base();
  if (S.vignette > 0) {
    const o = Math.hypot(W / 2, H / 2), g = c.createRadialGradient(W / 2, H / 2, o * 0.45, W / 2, H / 2, o);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${S.vignette / 100})`);
    c.fillStyle = g; c.fillRect(0, 0, W, H);
  }
  if (vis.shade && S.shade.op > 0) {
    const a = S.shade.op / 100, g = c.createLinearGradient(0, H * 0.42, 0, H);
    g.addColorStop(0, rgba(S.shade.color, 0)); g.addColorStop(0.55, rgba(S.shade.color, a * 0.45)); g.addColorStop(1, rgba(S.shade.color, a));
    c.fillStyle = g; c.fillRect(0, 0, W, H);
  }
  c.imageSmoothingQuality = 'high';
  const geo = { W, H, logos: [], text: null, banner: null };
  if (vis.banner) {
    const im = env.img(S.banner.asset);
    if (im) { const b = geo.banner = bannerRect(S, im, W, H); c.drawImage(im, b.x, b.y, b.w, b.h); }
  }
  if (vis.text) { const L = textLayout(c, S, W, H); if (L) { drawText(c, S, L); geo.text = L; } }
  if (vis.logos) for (const l of S.logos) {
    const im = l.on && env.img(l.asset);
    if (!im) continue;
    const b = logoRect(l, im, W, H);
    c.globalAlpha = l.op / 100; c.drawImage(im, b.x, b.y, b.w, b.h); c.globalAlpha = 1;
    geo.logos.push({ id: l.id, ...b });
  }
  c.restore();
  return geo;
}
