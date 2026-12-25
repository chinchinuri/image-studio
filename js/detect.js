// Пошук облич: YuNet (MIT) через ONNX Runtime Web. Усі файли лежать у vendor/, мережа не потрібна.
const FaceFinder = (() => {
  const N = 640;
  let session = null;

  function loadScript(src) {
    return new Promise((ok, bad) => {
      const s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = () => bad(new Error('Не вдалося завантажити ' + src));
      document.head.appendChild(s);
    });
  }

  async function init() {
    if (session) return session;
    if (!window.ort) await loadScript('vendor/ort/ort.wasm.min.js');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = new URL('vendor/ort/', document.baseURI).href;
    session = await ort.InferenceSession.create('vendor/yunet/face_detection_yunet_2023mar.onnx', { executionProviders: ['wasm'] });
    return session;
  }

  // Один прохід моделі по прямокутнику джерела. Повертає рамки в пікселях джерела.
  async function pass(src, sx, sy, sw, sh, threshold) {
    const k = N / Math.max(sw, sh);
    const cv = document.createElement('canvas');
    cv.width = cv.height = N;
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.imageSmoothingQuality = 'high';
    c.fillStyle = '#000';
    c.fillRect(0, 0, N, N);
    c.drawImage(src, sx, sy, sw, sh, 0, 0, sw * k, sh * k);
    const px = c.getImageData(0, 0, N, N).data;
    const inp = new Float32Array(3 * N * N);
    for (let i = 0, n = N * N; i < n; i++) {            // порядок каналів BGR
      inp[i] = px[i * 4 + 2]; inp[n + i] = px[i * 4 + 1]; inp[2 * n + i] = px[i * 4];
    }
    const out = await session.run({ input: new ort.Tensor('float32', inp, [1, 3, N, N]) });
    const res = [];
    for (const st of [8, 16, 32]) {
      const g = N / st, cls = out['cls_' + st].data, obj = out['obj_' + st].data, bb = out['bbox_' + st].data;
      for (let i = 0; i < g * g; i++) {
        const score = Math.sqrt(Math.min(1, Math.max(0, cls[i])) * Math.min(1, Math.max(0, obj[i])));
        if (score < threshold) continue;
        const cx = (i % g + bb[i * 4]) * st, cy = (Math.floor(i / g) + bb[i * 4 + 1]) * st;
        const w = Math.exp(bb[i * 4 + 2]) * st, h = Math.exp(bb[i * 4 + 3]) * st;
        res.push({ x: sx + (cx - w / 2) / k, y: sy + (cy - h / 2) / k, w: w / k, h: h / k, score });
      }
    }
    return merge(res);
  }

  // Прибирає повтори: лишається рамка з найвищою оцінкою, а половинки облич
  // на межі фрагментів розширюють її.
  function merge(list, grow) {
    const keep = [];
    for (const b of list.sort((p, q) => q.score - p.score)) {
      const hit = keep.find(a => {
        const iw = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const ih = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (iw <= 0 || ih <= 0) return false;
        const inter = iw * ih;
        return inter / (a.w * a.h + b.w * b.h - inter) > 0.3 || inter / Math.min(a.w * a.h, b.w * b.h) > 0.6;
      });
      if (!hit) keep.push({ ...b });
      else if (grow && b.score > 0.7 && b.w * b.h < 4 * hit.w * hit.h) {
        const x2 = Math.max(hit.x + hit.w, b.x + b.w), y2 = Math.max(hit.y + hit.h, b.y + b.h);
        hit.x = Math.min(hit.x, b.x); hit.y = Math.min(hit.y, b.y);
        hit.w = x2 - hit.x; hit.h = y2 - hit.y;
      }
    }
    return keep;
  }

  async function detect(src, threshold = 0.55) {
    await init();
    const W = src.width, H = src.height, big = Math.max(W, H);
    const all = await pass(src, 0, 0, W, H, threshold);
    // Великі знімки додатково проходимо фрагментами, щоб не пропустити дрібні обличчя.
    const n = big > 2600 ? 3 : big > 1000 ? 2 : 1;
    if (n > 1) {
      const tw = W / (n - (n - 1) * 0.25), th = H / (n - (n - 1) * 0.25);
      for (let r = 0; r < n; r++) for (let q = 0; q < n; q++) {
        all.push(...await pass(src, q * tw * 0.75, r * th * 0.75, tw, th, threshold));
        await new Promise(f => setTimeout(f));
      }
    }
    return merge(all, true);
  }

  return { detect };
})();
