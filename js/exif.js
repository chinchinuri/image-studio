// Читає EXIF із JPEG, PNG та WebP, щоб показати, що саме приховано у файлі.
function inspectMetadata(buf) {
  const v = new DataView(buf), n = v.byteLength, res = { gps: null, camera: '', date: '', any: false };
  const str = (o, l) => { let s = ''; for (let i = 0; i < l && o + i < n; i++) { const ch = v.getUint8(o + i); if (!ch) break; s += String.fromCharCode(ch); } return s.trim(); };

  function tiff(o) {
    const le = v.getUint16(o) === 0x4949, u16 = p => v.getUint16(p, le), u32 = p => v.getUint32(p, le);
    if (u16(o + 2) !== 42) return;
    res.any = true;
    const dir = (p, cb) => { if (p + 2 > n) return; for (let i = 0, c = u16(p); i < c; i++) { const e = p + 2 + i * 12; if (e + 12 > n) return; cb(u16(e), u32(e + 4), e + 8); } };
    const text = (cnt, p) => str(cnt > 4 ? o + u32(p) : p, cnt);
    let make = '', model = '', gps = 0, sub = 0;
    dir(o + u32(o + 4), (t, cnt, p) => {
      if (t === 0x10F) make = text(cnt, p); else if (t === 0x110) model = text(cnt, p);
      else if (t === 0x132) res.date = text(cnt, p); else if (t === 0x8825) gps = u32(p); else if (t === 0x8769) sub = u32(p);
    });
    if (sub) dir(o + sub, (t, cnt, p) => { if (t === 0x9003) res.date = text(cnt, p); });
    res.camera = model.startsWith(make) ? model : (make + ' ' + model).trim();
    if (gps) {
      const g = {}, deg = p => { const q = o + u32(p); return [0, 1, 2].reduce((a, i) => a + u32(q + i * 8) / (u32(q + i * 8 + 4) || 1) / 60 ** i, 0); };
      dir(o + gps, (t, cnt, p) => { if (t === 1 || t === 3) g[t] = str(p, 1); if (t === 2 || t === 4) g[t] = deg(p); });
      if (g[2] != null && g[4] != null) res.gps = [(g[1] === 'S' ? -1 : 1) * g[2], (g[3] === 'W' ? -1 : 1) * g[4]];
    }
  }

  try {
    if (v.getUint16(0) === 0xFFD8) {
      for (let o = 2; o + 4 < n && v.getUint8(o) === 0xFF;) {
        const m = v.getUint8(o + 1), len = v.getUint16(o + 2);
        if (m === 0xDA) break;
        if (m === 0xE1 && str(o + 4, 4) === 'Exif') tiff(o + 10);
        else if (m === 0xE1 || m === 0xED) res.any = true;          // XMP, IPTC
        o += 2 + len;
      }
    } else if (v.getUint32(0) === 0x89504E47) {
      for (let o = 8; o + 8 < n;) {
        const len = v.getUint32(o), t = str(o + 4, 4);
        if (t === 'eXIf') tiff(o + 8); else if (/^[tiz]..t$|^iTXt$/.test(t) && t !== 'tRNS') res.any = true;
        o += 12 + len;
      }
    } else if (str(0, 4) === 'RIFF' && str(8, 4) === 'WEBP') {
      for (let o = 12; o + 8 < n;) {
        const len = v.getUint32(o + 4, true), t = str(o, 4);
        if (t === 'EXIF') tiff(o + 8 + (str(o + 8, 4) === 'Exif' ? 6 : 0)); else if (t.startsWith('XMP')) res.any = true;
        o += 8 + len + (len & 1);
      }
    }
  } catch { /* пошкоджений заголовок: показуємо те, що встигли прочитати */ }
  return res;
}
