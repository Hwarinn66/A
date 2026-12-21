/* detector.js: mendeteksi ujung pipa pada foto. Murni JavaScript, tanpa library.
 *
 * Alur:
 *   foto -> regangkan kontras -> abu-abu -> blur -> tepi (Sobel, juga versi yang dikoreksi cahaya)
 *   -> pemungutan suara lingkaran (Hough gradien)
 *   -> cocokkan jari-jari tiap pusat -> saring dengan mask warna
 *   -> buang lingkaran berwarna lain atau yang menyendiri -> isi celah pipa yang masuk ke dalam
 *
 * PipaDetector.detect(imageData, opsi) mengembalikan { circles: [{x, y, r, fill}], radius } atau { error }.
 * fill = true untuk pipa yang ditemukan dari celah (masuk ke dalam).
 */
(function (global) {
  'use strict';

  const TAU = Math.PI * 2;

  /* ---------- konversi warna ---------- */

  function toGray(data, n) {
    const g = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      g[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
    return g;
  }

  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d > 0) {
      if (mx === r) h = ((g - b) / d) % 6;
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return { h, s: mx === 0 ? 0 : d / mx, v: mx };
  }

  function toHSV(data, n) {
    const H = new Float32Array(n), S = new Float32Array(n), V = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const c = rgbToHsv(data[p], data[p + 1], data[p + 2]);
      H[i] = c.h; S[i] = c.s; V[i] = c.v;
    }
    return { H, S, V };
  }

  /* Ambang Otsu: nilai yang paling memisahkan dua kelompok dalam histogram. */
  function otsu(hist) {
    let tot = 0, sum = 0;
    for (let i = 0; i < hist.length; i++) { tot += hist[i]; sum += i * hist[i]; }
    let wB = 0, sB = 0, best = -1, thr = 0;
    for (let i = 0; i < hist.length; i++) {
      wB += hist[i]; if (!wB) continue;
      const wF = tot - wB; if (!wF) break;
      sB += i * hist[i];
      const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; thr = i; }
    }
    return (thr + 0.5) / hist.length;
  }
  function percentile(arr, n, q) {
    const h = new Uint32Array(256);
    for (let i = 0; i < n; i++) h[Math.min(255, (arr[i] * 255) | 0)]++;
    let c = 0; const lim = q * n;
    for (let b = 0; b < 256; b++) { c += h[b]; if (c >= lim) return b / 255; }
    return 1;
  }

  /* Mask warna otomatis yang menyesuaikan foto: batas kecerahan relatif terhadap bagian
     paling terang, batas saturasi dari Otsu (pelindung berwarna vs. baja, langit, beton).
     Dengan begitu foto mendung, berkabut, atau dari kamera yang warnanya pucat tetap terbaca. */
  /* Perluas mask ke piksel yang lebih pucat tetapi ronanya sama dan menyambung dengan bagian
     yang warnanya jelas. Pelindung yang tersinari langit (baris atas tumpukan), berembun,
     atau di bagian terang foto tampak pucat; tanpa ini hanya pelindung yang jenuh yang terbaca.
     Setiap piksel baru membawa rona piksel asal pertumbuhannya, jadi warna tidak bisa
     "merambat" pelan-pelan ke rona lain. */
  function growMask(mask, H, S, V, w, h, weakS, vlo, hueTol) {
    const n = w * h, ref = new Float32Array(n), q = new Int32Array(n);
    let qh = 0, qt = 0;
    for (let i = 0; i < n; i++) if (mask[i]) { ref[i] = H[i]; q[qt++] = i; }
    while (qh < qt) {
      const p = q[qh++], x = p % w, rh = ref[p];
      for (let k = 0; k < 4; k++) {
        let j;
        if (k === 0) { if (x === 0) continue; j = p - 1; }
        else if (k === 1) { if (x === w - 1) continue; j = p + 1; }
        else if (k === 2) { if (p < w) continue; j = p - w; }
        else { j = p + w; if (j >= n) continue; }
        if (mask[j] || S[j] < weakS || V[j] < vlo) continue;
        let d = Math.abs(H[j] - rh) % 360; if (d > 180) d = 360 - d;
        if (d > hueTol) continue;
        mask[j] = 1; ref[j] = rh; q[qt++] = j;
      }
    }
    return mask;
  }

  function maskAuto(hsv, n) {
    const vlo = Math.max(0.035, 0.12 * percentile(hsv.V, n, 0.95));
    const hs = new Float64Array(128);
    for (let i = 0; i < n; i++) if (hsv.V[i] >= vlo) hs[Math.min(127, (hsv.S[i] * 128) | 0)]++;
    const sThr = Math.min(0.40, Math.max(0.06, 0.75 * otsu(hs)));
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i++) m[i] = hsv.S[i] >= sThr && hsv.V[i] >= vlo ? 1 : 0;
    if (hsv.w) growMask(m, hsv.H, hsv.S, hsv.V, hsv.w, n / hsv.w, Math.max(0.1, 0.45 * sThr), Math.max(vlo, 0.12), 12);
    return m;
  }

  function maskSamples(hsv, n, samples, tolH) {
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const h = hsv.H[i], s = hsv.S[i], v = hsv.V[i];
      for (let k = 0; k < samples.length; k++) {
        const sm = samples[k];
        let dh = Math.abs(h - sm.h); if (dh > 180) dh = 360 - dh;
        if (dh <= tolH && s >= Math.max(0.12, sm.s * 0.5) && v >= sm.v * 0.4) { m[i] = 1; break; }
      }
    }
    return m;
  }

  /* ---------- warna pelindung bawaan ---------- */

  /* Enam warna pelindung di gudang. h = rona (derajat), tol = lebar rona, smin = saturasi minimum
     pada foto normal, code = rona pengganti untuk penanda kelompok warna (harus saling berjauhan).
     Angka diukur dari foto tumpukan pelindung asli. */
  const PRESETS = {
    oranye: { nama: 'Oranye', rgb: [230, 112, 34], h: 19, tol: 15, smin: 0.32, code: 20 },
    kuning: { nama: 'Kuning', rgb: [196, 162, 52], h: 45, tol: 12, smin: 0.30, code: 50 },
    hijau: { nama: 'Hijau', rgb: [96, 167, 92], h: 119, tol: 30, smin: 0.14, code: 120 },
    biru: { nama: 'Biru', rgb: [110, 128, 160], h: 219, tol: 18, smin: 0.11, code: 215 },
    ungu: { nama: 'Ungu', rgb: [128, 92, 168], h: 262, tol: 20, smin: 0.11, code: 265 },
    gelap: { nama: 'Hitam/\u200Bcoklat', rgb: [86, 66, 58], dark: true, code: 330 }
  };
  const PRESET_IDS = Object.keys(PRESETS);

  function hdist(a, b) { let d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }

  // rona, saturasi, kecerahan tanpa membuat objek (dipakai di loop besar)
  function hsv3(r, g, b, out) {
    const mx = r > g ? (r > b ? r : b) : (g > b ? g : b), mn = r < g ? (r < b ? r : b) : (g < b ? g : b), d = mx - mn;
    let h = 0;
    if (d > 0) {
      if (mx === r) { h = (g - b) / d; if (h < 0) h += 6; }
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
    }
    out[0] = h; out[1] = mx > 0 ? d / mx : 0; out[2] = mx / 255;
  }

  /* Seberapa cocok satu piksel dengan satu warna (0..1). Batas dibuat landai supaya
     pencarian koreksi cahaya punya arah yang jelas. */
  function memberChroma(p, h, s, v, vlo, tolK, sK) {
    if (v < vlo) return 0;
    const d = hdist(h, p.h), t = p.tol * tolK;
    const mh = d <= t ? 1 : d >= t * 1.8 ? 0 : (t * 1.8 - d) / (t * 0.8);
    if (!mh) return 0;
    const sm = p.smin * sK;
    const ms = s >= sm ? 1 : s <= sm * 0.5 ? 0 : (s - sm * 0.5) / (sm * 0.5);
    return mh * ms;
  }
  function memberDark(h, s, v, vlo, vhi, smax) {
    if (v < vlo || v > vhi || s > (smax || 0.5)) return 0;
    if (s < 0.14) return 1;                                   // hitam/abu: rona tidak berarti
    const d = hdist(h, 22);
    return d <= 35 ? 1 : d >= 60 ? 0 : (60 - d) / 25;        // coklat: rona hangat
  }

  /* Ambil contoh piksel dari area hitung (paling banyak ~9000) untuk kalibrasi. */
  function samplePixels(data, w, h, roi) {
    const x0 = roi ? Math.max(0, roi.x | 0) : 0, y0 = roi ? Math.max(0, roi.y | 0) : 0;
    const x1 = roi ? Math.min(w, (roi.x + roi.w) | 0) : w, y1 = roi ? Math.min(h, (roi.y + roi.h) | 0) : h;
    const step = Math.max(1, Math.round(Math.sqrt((x1 - x0) * (y1 - y0) / 9000)));
    const out = [];
    for (let y = y0 + (step >> 1); y < y1; y += step) {
      for (let x = x0 + (step >> 1); x < x1; x += step) {
        const p = (y * w + x) * 4;
        out.push(data[p], data[p + 1], data[p + 2]);
      }
    }
    return Float32Array.from(out);
  }

  /* Koreksi warna cahaya (sore, lampu kuning, lampu putih kebiruan) yang dipandu oleh warna
     pelindung yang dipilih: cari pengali kanal merah dan biru yang membuat paling banyak piksel
     jenuh cocok dengan warna pilihan. Koreksi hanya dipakai bila hasilnya jauh lebih baik daripada
     foto apa adanya, supaya foto bercahaya normal tidak diubah dan kertas/beton tidak "diwarnai". */
  function guidedWhiteBalance(sp, sel, vlo, vhi) {
    const nS = sp.length / 3, hv = [0, 0, 0];
    const chroma = sel.filter((k) => !PRESETS[k].dark).map((k) => PRESETS[k]);
    const dark = sel.indexOf('gelap') >= 0;
    const PEN = 0.1, GAIN = 0.08, RATIO = 1.3;
    const evalWb = (lr, lb) => {
      const gr = Math.exp(lr), gb = Math.exp(lb), norm = 1 / (0.299 * gr + 0.587 + 0.114 * gb);
      // porsi "massa warna" (saturasi kuadrat) yang cocok dengan warna pilihan. Benda yang
      // jenuh (pelindung) paling menentukan; kertas atau beton yang dipaksa berwarna tetap pucat
      // sehingga hampir tidak menambah nilai.
      let cw = 0, ct = 0, dk = 0;
      for (let i = 0; i < sp.length; i += 3) {
        hsv3(sp[i] * gr * norm, sp[i + 1] * norm, sp[i + 2] * gb * norm, hv);
        if (hv[2] < vlo) continue;
        const w2 = hv[1] * hv[1];
        ct += w2;
        let m = 0;
        for (let k = 0; k < chroma.length; k++) { const q = memberChroma(chroma[k], hv[0], hv[1], hv[2], vlo, 1, 1); if (q > m) m = q; }
        cw += m * w2;
        if (dark && m < 0.5) dk += memberDark(hv[0], hv[1], hv[2], vlo, vhi);
      }
      const sum = (chroma.length && ct ? cw / ct : 0) + (dark ? 0.5 * dk / nS : 0);
      return { gr, gb, lr, lb, sum, score: sum - PEN * (lr * lr + lb * lb) };
    };
    const id = evalWb(0, 0);
    let best = id;
    for (let lr = -0.7; lr <= 0.701; lr += 0.1) {
      for (let lb = -0.7; lb <= 0.701; lb += 0.1) {
        if (Math.abs(lr) < 0.05 && Math.abs(lb) < 0.05) continue;
        const r = evalWb(lr, lb);
        if (r.score > best.score) best = r;
      }
    }
    // koreksi kecil yang hanya menambah sedikit kecocokan tidak dipakai
    if (best !== id && !(best.sum >= id.sum * RATIO && best.sum >= id.sum + GAIN)) best = id;
    return best;
  }

  /* Cari puncak rona pelindung di sekitar rona bawaannya (setelah koreksi cahaya), supaya
     pergeseran kecil karena kamera, embun, atau warna terlalu jenuh tetap tertangkap. */
  function calibrateChroma(p, Hs, Ss, Vs, vlo, lo, hi) {
    const bins = new Float32Array(360);
    let cnt = 0;
    for (let i = 0; i < Hs.length; i++) {
      if (Vs[i] < vlo || Ss[i] < p.smin * 0.45) continue;
      const d = hdist(Hs[i], p.h);
      const signed = ((Hs[i] - p.h + 540) % 360) - 180;
      if (signed < -lo || signed > hi || d > 60) continue;
      bins[Math.round(Hs[i]) % 360] += Math.min(1, Ss[i] / p.smin);
      cnt++;
    }
    if (cnt < Hs.length * 0.004) return { h: p.h, tol: p.tol, smin: p.smin, found: false };
    // ratakan histogram (jendela 9 derajat) lalu ambil puncak
    let bestH = p.h, bestV = -1;
    for (let c = 0; c < 360; c++) {
      let v = 0;
      for (let k = -4; k <= 4; k++) v += bins[(c + k + 360) % 360];
      const signed = ((c - p.h + 540) % 360) - 180;
      if (signed < -lo || signed > hi) continue;
      if (v > bestV) { bestV = v; bestH = c; }
    }
    // sebaran rona di sekitar puncak -> lebar toleransi
    let sw = 0, s2 = 0;
    const Sm = [];
    for (let i = 0; i < Hs.length; i++) {
      if (Vs[i] < vlo || Ss[i] < p.smin * 0.45) continue;
      const d = hdist(Hs[i], bestH);
      if (d > p.tol * 1.6) continue;
      sw++; s2 += d * d; Sm.push(Ss[i]);
    }
    const sd = sw ? Math.sqrt(s2 / sw) : p.tol / 2;
    const tol = Math.max(p.tol * 0.7, Math.min(p.tol * 1.5, 2.2 * sd + 4));
    Sm.sort((a, b) => a - b);
    const medS = Sm.length ? Sm[Sm.length >> 1] : p.smin * 2;
    // foto pucat/berembun: ambang saturasi ikut turun, tapi tidak sampai menangkap abu-abu
    let smin = Math.max(0.06, Math.min(p.smin, 0.5 * medS));
    // kelompok yang hampir abu-abu (mis. kertas putih kebiruan untuk warna biru) bukan pelindung
    if (medS < 0.17) smin = Math.max(smin, Math.min(0.3, medS * 1.5));
    // dua kelompok saturasi yang jelas terpisah (mis. pelindung jenuh dan kertas/beton yang
    // kena cahaya kekuningan): ambil kelompok yang jenuh saja
    if (Sm.length > 200) {
      const hist = new Float64Array(64);
      for (const v of Sm) hist[Math.min(63, (v * 64) | 0)]++;
      const t = otsu(hist);
      let n0 = 0, s0 = 0, n1 = 0, s1 = 0;
      for (const v of Sm) { if (v < t) { n0++; s0 += v; } else { n1++; s1 += v; } }
      if (n0 > Sm.length * 0.08 && n1 > Sm.length * 0.08) {
        const m0 = s0 / n0, m1 = s1 / n1;
        let gap = 0;                                    // lembah di antara kedua kelompok
        const tb = Math.min(62, Math.max(1, (t * 64) | 0));
        const peak0 = Math.max(...hist.slice(0, tb)), peak1 = Math.max(...hist.slice(tb));
        const valley = Math.min(hist[tb - 1], hist[tb], hist[tb + 1]);
        gap = valley / Math.min(peak0, peak1);
        if (m0 < 0.7 * m1 && gap < 0.25) smin = Math.max(smin, t);
      }
    }
    return { h: bestH, tol, smin, found: true };
  }

  /* Batas untuk pelindung hitam/coklat gelap. Warnanya hampir abu-abu, jadi yang menentukan
     adalah kecerahan relatif: pelindung lebih gelap dari latar terang (kayu, kertas, dinding).
     Batas atas dicari dari lembah histogram kecerahan; saturasi maksimum ikut naik bila foto
     terlalu jenuh atau kontras. */
  function calibrateDark(Hs, Ss, Vs, vlo) {
    const vals = [], sv = [];
    for (let i = 0; i < Hs.length; i++) {
      if (Vs[i] < vlo) continue;
      if (Ss[i] < 0.18 || (hdist(Hs[i], 22) < 50 && Ss[i] < 0.7)) { vals.push(Vs[i]); sv.push(Ss[i]); }
    }
    let vhi = 0.97;
    if (vals.length > 200) {
      const hist = new Float64Array(64);
      for (const v of vals) hist[Math.min(63, (v * 64) | 0)]++;
      const t = otsu(hist), tb = Math.min(62, Math.max(1, (t * 64) | 0));
      const peak0 = Math.max(...hist.slice(0, tb)), peak1 = Math.max(...hist.slice(tb));
      const valley = Math.min(hist[tb - 1], hist[tb], hist[tb + 1]);
      if (valley / Math.min(peak0, peak1) < 0.45 && t > 0.6) vhi = Math.min(0.97, t + 0.04);
    }
    // batas bawah: celah dan lubang pipa jauh lebih gelap dari pelindung coklat. Bila kecerahan
    // terbelah dua dengan jelas, kelompok yang paling gelap tidak dihitung sebagai pelindung.
    let vloD = vlo;
    if (vals.length > 200) {
      const hist = new Float64Array(64);
      let k = 0;
      for (const v of vals) if (v <= vhi) { hist[Math.min(63, (v * 64) | 0)]++; k++; }
      if (k > 200) {
        const t = otsu(hist), tb = Math.min(62, Math.max(1, (t * 64) | 0));
        const peak0 = Math.max(...hist.slice(0, tb)), peak1 = Math.max(...hist.slice(tb));
        const valley = Math.min(hist[tb - 1], hist[tb], hist[tb + 1]);
        if (valley / Math.min(peak0, peak1) < 0.5 && t < 0.5) vloD = Math.max(vlo, t * 0.85);
      }
    }
    const sIn = [];
    for (let i = 0; i < vals.length; i++) if (vals[i] <= vhi && vals[i] >= vloD) sIn.push(sv[i]);
    sIn.sort((a, b) => a - b);
    const medS = sIn.length ? sIn[sIn.length >> 1] : 0.2;
    return { vlo: vloD, vhi, smax: Math.max(0.38, Math.min(0.65, 1.7 * medS)) };
  }

  /* Periksa apakah warna yang dipilih memang ada di foto. Setiap warna berwarna (bukan
     hitam/coklat) dinilai dari porsi piksel yang cocok dengan rona dan saturasi bawaannya.
     Bila warna lain jauh lebih banyak daripada warna pilihan, warna itu disarankan. */
  function presetCheck(data, w, h, sel, roi, wb) {
    const sp = samplePixels(data, w, h, roi), hv = [0, 0, 0], nS = sp.length / 3;
    const ids = PRESET_IDS.filter((k) => !PRESETS[k].dark), frac = {};
    ids.forEach((k) => { frac[k] = 0; });
    for (let i = 0; i < sp.length; i += 3) {
      hsv3(sp[i], sp[i + 1], sp[i + 2], hv);
      if (hv[2] < 0.12) continue;
      let best = null, bm = 0.5;
      for (const k of ids) { const m = memberChroma(PRESETS[k], hv[0], hv[1], hv[2], 0.12, 1, 1.8); if (m > bm) { bm = m; best = k; } }
      if (best) frac[best]++;
    }
    for (const k of ids) frac[k] /= nS;
    let top = null;
    for (const k of ids) if (!top || frac[k] > frac[top]) top = k;
    const selC = sel.filter((k) => !PRESETS[k].dark);
    const mine = selC.reduce((m, k) => Math.max(m, frac[k]), 0);
    // hanya hitam/coklat yang dipilih: sarankan warna lain bila foto jelas berwarna
    // Hanya untuk kasus yang jelas: cahaya normal (tidak perlu koreksi), warna lain banyak sekali,
    // dan warna pilihan hampir tidak ada. Di bawah cahaya sore, ungu/biru/coklat memang tampak
    // oranye, jadi saran tidak diberikan bila koreksi cahaya dipakai.
    const lr = wb ? wb.lr || 0 : 0, lb = wb ? wb.lb || 0 : 0;
    // koreksi yang tidak mungkin berasal dari cahaya nyata (sangat kehijauan/keunguan, atau
    // membuang biru banyak sekali) berarti warna pilihan dipaksakan pada pelindung warna lain
    const implausible = lb < -0.35 || lr > 0.35 || (lr < -0.35 && lb < 0.2);
    const lightOk = (Math.abs(lr) < 0.05 && Math.abs(lb) < 0.05) || implausible;
    const onlyDark = !selC.length;
    const need = onlyDark ? 0.5 : 0.12;
    const suggest = lightOk && top && sel.indexOf(top) < 0 && frac[top] > need && frac[top] > 4 * mine ? top : null;
    return { frac, suggest };
  }

  /* Mask untuk warna pelindung bawaan yang dipilih.
     Mengembalikan { mask, code } dengan code = rona pengganti per piksel (penanda warna). */
  function maskPresets(data, w, h, sel, roi) {
    const n = w * h;
    sel = sel.filter((k) => PRESETS[k]);
    const sp = samplePixels(data, w, h, roi);
    const nS = sp.length / 3;
    const hv = [0, 0, 0];
    // batas gelap relatif terhadap bagian terang foto (foto gelap tetap terbaca)
    const Vsmp = new Float32Array(nS);
    for (let i = 0; i < nS; i++) Vsmp[i] = Math.max(sp[3 * i], sp[3 * i + 1], sp[3 * i + 2]) / 255;
    const v95 = percentile(Vsmp, nS, 0.95);
    const vlo = Math.max(0.035, 0.12 * v95);
    const vhiDark = Math.min(0.92, Math.max(0.62, 0.9 * v95));

    const wb = guidedWhiteBalance(sp, sel, vlo, vhiDark);
    const norm = 1 / (0.299 * wb.gr + 0.587 + 0.114 * wb.gb);
    const kr = wb.gr * norm, kg = norm, kb = wb.gb * norm;

    // kalibrasi per warna pada contoh piksel yang sudah dikoreksi
    const Hs = new Float32Array(nS), Ss = new Float32Array(nS), Vs = new Float32Array(nS);
    for (let i = 0; i < nS; i++) {
      hsv3(sp[3 * i] * kr, sp[3 * i + 1] * kg, sp[3 * i + 2] * kb, hv);
      Hs[i] = hv[0]; Ss[i] = hv[1]; Vs[i] = hv[2];
    }
    const chromaIds = sel.filter((k) => !PRESETS[k].dark).sort((a, b) => PRESETS[a].h - PRESETS[b].h);
    const cal = chromaIds.map((k, i) => {
      const p = PRESETS[k];
      // jendela pencarian: sampai separuh jarak ke warna terpilih tetangga, paling jauh 30 derajat
      let lo = 30, hi = 30;
      if (chromaIds.length > 1) {
        const prev = PRESETS[chromaIds[(i - 1 + chromaIds.length) % chromaIds.length]];
        const next = PRESETS[chromaIds[(i + 1) % chromaIds.length]];
        lo = Math.min(lo, hdist(p.h, prev.h) / 2); hi = Math.min(hi, hdist(p.h, next.h) / 2);
      }
      return Object.assign({ id: k, code: p.code }, calibrateChroma(p, Hs, Ss, Vs, vlo, lo, hi));
    });
    const dark = sel.indexOf('gelap') >= 0;
    const dk = dark ? calibrateDark(Hs, Ss, Vs, vlo) : null;

    const mask = new Uint8Array(n), code = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      hsv3(data[p] * kr, data[p + 1] * kg, data[p + 2] * kb, hv);
      const hh = hv[0], ss = hv[1], vv = hv[2];
      if (vv < vlo) continue;
      let bestC = -1, bestS = 0;
      for (let k = 0; k < cal.length; k++) {
        const c = cal[k];
        // piksel gelap punya warna yang tidak stabil (derau kamera): minta saturasi lebih tinggi
        if (ss < c.smin || ss < 0.025 / vv) continue;
        const d = hdist(hh, c.h);
        if (d > c.tol) continue;
        const sc = 1 - d / (c.tol * 2);
        if (sc > bestS) { bestS = sc; bestC = c.code; }
      }
      if (dark && memberDark(hh, ss, vv, dk.vlo, dk.vhi, dk.smax) > 0.5) {
        // oranye/kuning hanya menang dari coklat bila saturasinya jelas lebih tinggi
        if (bestC < 0 || ((bestC === PRESETS.oranye.code || bestC === PRESETS.kuning.code) && ss < dk.smax * 0.8)) bestC = PRESETS.gelap.code;
      }
      if (bestC >= 0) { mask[i] = 1; code[i] = bestC; }
    }
    return { mask, code, wb: { r: kr, g: kg, b: kb, lr: wb.lr, lb: wb.lb }, cal, dark: dk };
  }

  /* Rata-rata warna di sekitar satu titik (untuk kalibrasi dengan ketukan). */
  function sampleColor(imageData, cx, cy, rad) {
    const { width: w, height: h, data } = imageData;
    const rs = [], gs = [], bs = [];
    for (let y = Math.max(0, cy - rad); y <= Math.min(h - 1, cy + rad); y++) {
      for (let x = Math.max(0, cx - rad); x <= Math.min(w - 1, cx + rad); x++) {
        const p = (y * w + x) * 4;
        rs.push(data[p]); gs.push(data[p + 1]); bs.push(data[p + 2]);
      }
    }
    const med = a => { a.sort((u, v) => u - v); return a[a.length >> 1]; };
    const c = rgbToHsv(med(rs), med(gs), med(bs));
    return { h: c.h, s: c.s, v: c.v, rgb: [med(rs), med(gs), med(bs)] };
  }

  /* ---------- koreksi cahaya ---------- */

  /* Regangkan kontras: titik tergelap jadi hitam, titik terterang jadi putih (sama untuk ketiga kanal,
     jadi warnanya tidak bergeser). Menghapus lapisan kabut/mendung dan mengembalikan saturasi. */
  function stretch(data, n) {
    const lo = new Uint32Array(256), hi = new Uint32Array(256);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const r = data[p], g = data[p + 1], b = data[p + 2];
      lo[Math.min(r, g, b)]++; hi[Math.max(r, g, b)]++;
    }
    let c = 0, black = 0, white = 255;
    for (let i = 0; i < 256; i++) { c += lo[i]; if (c >= n * 0.005) { black = i; break; } }
    c = 0;
    for (let i = 255; i >= 0; i--) { c += hi[i]; if (c >= n * 0.005) { white = i; break; } }
    if (white - black < 40) black = Math.max(0, white - 40);
    if (black < 3 && white > 250) return data;
    const k = 255 / (white - black), out = new Uint8ClampedArray(data.length);
    for (let p = 0; p < data.length; p += 4) {
      out[p] = (data[p] - black) * k; out[p + 1] = (data[p + 1] - black) * k; out[p + 2] = (data[p + 2] - black) * k; out[p + 3] = 255;
    }
    return out;
  }

  /* Bagian foto yang kena bayangan punya tepi yang lebih lemah. Kekuatan tepi dibagi dengan
     kecerahan rata-rata di sekitarnya, supaya tepi di bagian gelap dan terang dinilai setara. */
  function normalizeIllum(mag, gray, w, h) {
    const f = 8, sw = Math.ceil(w / f), sh = Math.ceil(h / f), small = new Float32Array(sw * sh), cnt = new Float32Array(sw * sh);
    let tot = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = gray[y * w + x], j = ((y / f) | 0) * sw + ((x / f) | 0); small[j] += v; cnt[j]++; tot += v;
    }
    for (let j = 0; j < small.length; j++) small[j] /= cnt[j];
    const L = gaussBlur(small, sw, sh, Math.max(2, w / f / 40));
    const c = 0.25 * tot / (w * h);
    for (let y = 0; y < h; y++) {
      const fy = Math.min(sh - 1.001, Math.max(0, y / f - 0.5)), y0 = fy | 0, ty = fy - y0;
      for (let x = 0; x < w; x++) {
        const fx = Math.min(sw - 1.001, Math.max(0, x / f - 0.5)), x0 = fx | 0, tx = fx - x0, j = y0 * sw + x0;
        const l = (L[j] * (1 - tx) + L[j + 1] * tx) * (1 - ty) + (L[j + sw] * (1 - tx) + L[j + sw + 1] * tx) * ty;
        mag[y * w + x] /= (l + c);
      }
    }
  }

  /* ---------- tepi ---------- */

  function gaussBlur(src, w, h, sigma) {
    const rad = Math.max(1, Math.ceil(sigma * 3));
    const k = new Float32Array(2 * rad + 1);
    let sum = 0;
    for (let i = -rad; i <= rad; i++) { k[i + rad] = Math.exp(-(i * i) / (2 * sigma * sigma)); sum += k[i + rad]; }
    for (let i = 0; i < k.length; i++) k[i] /= sum;
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let j = -rad; j <= rad; j++) {
          let xx = x + j; xx = xx < 0 ? 0 : xx >= w ? w - 1 : xx;
          s += src[row + xx] * k[j + rad];
        }
        tmp[row + x] = s;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let j = -rad; j <= rad; j++) {
          let yy = y + j; yy = yy < 0 ? 0 : yy >= h ? h - 1 : yy;
          s += tmp[yy * w + x] * k[j + rad];
        }
        out[y * w + x] = s;
      }
    }
    return out;
  }

  function sobel(src, w, h) {
    const gx = new Float32Array(w * h), gy = new Float32Array(w * h), mag = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const a = src[i - w - 1], b = src[i - w], c = src[i - w + 1];
        const d = src[i - 1], f = src[i + 1];
        const g = src[i + w - 1], hh = src[i + w], k = src[i + w + 1];
        const sx = (c + 2 * f + k) - (a + 2 * d + g);
        const sy = (g + 2 * hh + k) - (a + 2 * b + c);
        gx[i] = sx; gy[i] = sy; mag[i] = Math.sqrt(sx * sx + sy * sy);
      }
    }
    return { gx, gy, mag };
  }

  /* Daftar piksel tepi (frac = porsi piksel terkuat yang dipakai) + indeks grid untuk pencarian cepat. */
  /* Ambang tepi: ambil porsi `frac` piksel terkuat di area hitung. */
  function edgeThreshold(mag, w, x0, y0, x1, y1, frac) {
    let mx = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const m = mag[y * w + x]; if (m > mx) mx = m; }
    if (mx === 0) return 0;
    const BINS = 512, hist = new Uint32Array(BINS);
    let total = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { hist[Math.min(BINS - 1, (mag[y * w + x] / mx * BINS) | 0)]++; total++; }
    let cum = 0, tb = BINS - 1;
    for (let b = BINS - 1; b >= 0; b--) { cum += hist[b]; if (cum >= frac * total) { tb = b; break; } }
    return Math.max(tb / BINS * mx, mx * 0.06);
  }

  function buildEdges(gx, gy, mag, w, h, frac, roi) {
    const x0 = Math.max(1, roi.x), y0 = Math.max(1, roi.y);
    const x1 = Math.min(w - 1, roi.x + roi.w), y1 = Math.min(h - 1, roi.y + roi.h);
    const E = { n: 0, x: null, y: null, dx: null, dy: null, w, h, G: 16, B: { x0: x0, y0: y0, x1: x1 - 1, y1: y1 - 1 } };
    const thr = edgeThreshold(mag, w, x0, y0, x1, y1, frac);
    if (!thr) { E.x = E.y = new Float32Array(0); E.dx = E.dy = E.x; E.cellStart = new Int32Array(1); E.cellList = new Int32Array(0); E.gw = 1; E.gh = 1; return E; }

    // penipisan tepi: piksel harus lebih kuat dari kedua tetangganya searah gradien
    const keep = new Uint8Array(w * h);
    let n = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * w + x, m = mag[i];
        if (m < thr) continue;
        const gm = Math.hypot(gx[i], gy[i]), nx = Math.round(gx[i] / gm), ny = Math.round(gy[i] / gm);
        if (m >= mag[i + ny * w + nx] && m >= mag[i - ny * w - nx]) { keep[i] = 1; n++; }
      }
    }
    E.n = n;
    E.x = new Float32Array(n); E.y = new Float32Array(n); E.dx = new Float32Array(n); E.dy = new Float32Array(n);
    let k = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * w + x, m = mag[i];
        if (keep[i]) { const gm = Math.hypot(gx[i], gy[i]); E.x[k] = x; E.y[k] = y; E.dx[k] = gx[i] / gm; E.dy[k] = gy[i] / gm; k++; }
      }
    }
    // grid
    const G = E.G, gw = Math.ceil(w / G), gh = Math.ceil(h / G);
    const cnt = new Int32Array(gw * gh + 1);
    for (let i = 0; i < n; i++) cnt[((E.y[i] / G) | 0) * gw + ((E.x[i] / G) | 0) + 1]++;
    for (let i = 0; i < gw * gh; i++) cnt[i + 1] += cnt[i];
    const fill = cnt.slice(0, gw * gh), list = new Int32Array(n);
    for (let i = 0; i < n; i++) { const c = ((E.y[i] / G) | 0) * gw + ((E.x[i] / G) | 0); list[fill[c]++] = i; }
    E.gw = gw; E.gh = gh; E.cellStart = cnt; E.cellList = list;
    return E;
  }

  /* ---------- Hough lingkaran ---------- */

  /* Cocokkan jari-jari terbaik untuk pusat (cx, cy): hitung piksel tepi yang arah gradiennya
     menghadap pusat, per jarak. support = jumlah tepi pada jari-jari terbaik / keliling. */
  function fitRadius(E, cx, cy, rmin, rmax) {
    const G = E.G, len = rmax - rmin + 3;
    // E.polar: tepi dengan arah terang-gelap berlawanan dihitung terpisah, lalu diambil yang
    // terbanyak. Tepi lingkaran pelindung yang benar searah semua (pelindung lebih terang atau
    // lebih gelap dari sekelilingnya); lingkaran palsu yang menumpang tepi beberapa pipa tidak.
    const polar = !!E.polar;
    const hist = new Float32Array(len), histN = polar ? new Float32Array(len) : hist;
    const lo = rmin - 1, hi = rmax + 1;
    const gx0 = Math.max(0, ((cx - hi) / G) | 0), gx1 = Math.min(E.gw - 1, ((cx + hi) / G) | 0);
    const gy0 = Math.max(0, ((cy - hi) / G) | 0), gy1 = Math.min(E.gh - 1, ((cy + hi) / G) | 0);
    const lo2 = lo * lo, hi2 = hi * hi;
    for (let gy = gy0; gy <= gy1; gy++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        const c = gy * E.gw + gx;
        for (let q = E.cellStart[c], e = E.cellStart[c + 1]; q < e; q++) {
          const k = E.cellList[q];
          const ddx = E.x[k] - cx, ddy = E.y[k] - cy, d2 = ddx * ddx + ddy * ddy;
          if (d2 < lo2 || d2 > hi2) continue;
          const d = Math.sqrt(d2);
          const cs = (E.dx[k] * ddx + E.dy[k] * ddy) / d;
          if (cs > -0.8 && cs < 0.8) continue;
          (cs > 0 ? hist : histN)[Math.round(d) - rmin + 1]++;
        }
      }
    }
    let best = -1, bi = 1, H = hist;
    for (const hh of polar ? [hist, histN] : [hist]) {
      for (let i = 1; i < len - 1; i++) {
        const s = hh[i - 1] + hh[i] + hh[i + 1];
        if (s > best) { best = s; bi = i; H = hh; }
      }
    }
    if (best <= 0) return null;
    const r = (H[bi - 1] * (bi - 1) + H[bi] * bi + H[bi + 1] * (bi + 1)) / best + rmin - 1;
    const f = visibleFrac(cx, cy, r, E.B);
    if (f < 0.45) return null;                  // kurang dari separuh pipa yang masuk foto
    const out = { r, support: best / (TAU * r * f), vis: f, hole: 0 };
    if (E.hole) out.hole = holeSupport(E, cx, cy, r, f);
    return out;
  }

  /* Pelindung berlubang: tepi lubang (bagian dalam pipa) berupa lingkaran kedua yang sepusat,
     berjari-jari kira-kira 0,4 sampai 0,75 kali jari-jari pelindung. Lingkaran palsu di antara
     pipa tidak punya lingkaran sepusat ini. Mengembalikan porsi keliling lubang yang bertepi. */
  function holeSupport(E, cx, cy, r, f) {
    const G = E.G, a = Math.max(2, Math.floor(r * 0.4)), b = Math.ceil(r * 0.75), len = b - a + 3;
    const hist = new Float32Array(len);
    const gx0 = Math.max(0, ((cx - b - 1) / G) | 0), gx1 = Math.min(E.gw - 1, ((cx + b + 1) / G) | 0);
    const gy0 = Math.max(0, ((cy - b - 1) / G) | 0), gy1 = Math.min(E.gh - 1, ((cy + b + 1) / G) | 0);
    const lo2 = (a - 1) * (a - 1), hi2 = (b + 1) * (b + 1);
    for (let gy = gy0; gy <= gy1; gy++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        const c = gy * E.gw + gx;
        for (let q = E.cellStart[c], e = E.cellStart[c + 1]; q < e; q++) {
          const k = E.cellList[q];
          const ddx = E.x[k] - cx, ddy = E.y[k] - cy, d2 = ddx * ddx + ddy * ddy;
          if (d2 < lo2 || d2 > hi2) continue;
          const d = Math.sqrt(d2);
          if (Math.abs((E.dx[k] * ddx + E.dy[k] * ddy) / d) < 0.85) continue;
          hist[Math.round(d) - a + 1]++;
        }
      }
    }
    let best = 0, bi = 1;
    for (let i = 1; i < len - 1; i++) { const s = hist[i - 1] + hist[i] + hist[i + 1]; if (s > best) { best = s; bi = i; } }
    const rh = bi + a - 1;
    return rh > 0 ? best / (TAU * rh * f) : 0;
  }

  /* Porsi keliling lingkaran yang berada di dalam foto (atau area yang dibatasi).
     Pipa yang terpotong tepi foto dinilai dari bagian yang terlihat saja. */
  function visibleFrac(cx, cy, r, B) {
    let k = 0;
    for (let i = 0; i < 48; i++) {
      const a = i * TAU / 48, x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
      if (x >= B.x0 && x <= B.x1 && y >= B.y0 && y <= B.y1) k++;
    }
    return k / 48;
  }

  function houghPass(E, w, h, rmin, rmax, o) {
    const acc = new Float32Array(w * h);
    for (let k = 0; k < E.n; k++) {
      const x = E.x[k], y = E.y[k], dx = E.dx[k], dy = E.dy[k];
      for (let r = rmin; r <= rmax; r++) {
        let cx = Math.round(x + dx * r), cy = Math.round(y + dy * r);
        if (cx >= 0 && cx < w && cy >= 0 && cy < h) acc[cy * w + cx]++;
        cx = Math.round(x - dx * r); cy = Math.round(y - dy * r);
        if (cx >= 0 && cx < w && cy >= 0 && cy < h) acc[cy * w + cx]++;
      }
    }
    // jumlahkan 3x3 supaya suara yang tersebar karena pembulatan menyatu
    const sm = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        sm[i] = acc[i - w - 1] + acc[i - w] + acc[i - w + 1] + acc[i - 1] + acc[i] + acc[i + 1] + acc[i + w - 1] + acc[i + w] + acc[i + w + 1];
      }
    }
    const cand = [];
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const i = y * w + x, v = sm[i];
        if (v < o.voteMin) continue;
        if (v < sm[i - 1] || v < sm[i + 1] || v < sm[i - w] || v < sm[i + w] ||
            v < sm[i - w - 1] || v < sm[i - w + 1] || v < sm[i + w - 1] || v < sm[i + w + 1]) continue;
        cand.push(i);
      }
    }
    cand.sort((a, b) => sm[b] - sm[a]);
    if (cand.length > 20000) cand.length = 20000;

    const out = [], md2 = o.minDist * o.minDist;
    for (let q = 0; q < cand.length; q++) {
      const i = cand[q], cx = i % w, cy = (i / w) | 0;
      let close = false;
      for (let j = 0; j < out.length; j++) {
        const ddx = out[j].x - cx, ddy = out[j].y - cy;
        if (ddx * ddx + ddy * ddy < md2) { close = true; break; }
      }
      if (close) continue;
      const fit = fitRadius(E, cx, cy, rmin, rmax);
      // tepi lubang yang sepusat menambah keyakinan (pelindung berlubang)
      if (fit && fit.hole >= 0.5) fit.support += 0.12 * Math.min(1, (fit.hole - 0.5) / 0.3 + 0.5);
      if (!fit || fit.support < o.minSupport - (o.bonus || 0)) continue;
      if (o.filter) {
        // filter mengembalikan porsi warna (0 = ditolak). Dengan warna pelindung yang sudah
        // dikenali, lingkaran yang warnanya sangat penuh boleh punya tepi sedikit lebih lemah
        // (tepi luar pelindung berlubang sering kalah kuat dari tepi lubangnya).
        const cov = o.filter(cx, cy, fit.r);
        if (!cov) continue;
        const b = o.bonus ? o.bonus * Math.max(0, Math.min(1, (cov - 0.7) / 0.2)) : 0;
        if (fit.support < o.minSupport - b) continue;
      }
      out.push({ x: cx, y: cy, r: fit.r, support: fit.support });
      if (o.maxOut && out.length >= o.maxOut) break;
    }
    if (!o.byScore) return out;
    // urutan kedua: semua kandidat yang lolos dinilai ulang dari kekuatan tepinya, bukan dari
    // jumlah suara. Lingkaran palsu yang menumpang beberapa pipa sering bersuara banyak tetapi
    // tepinya tidak membentuk satu lingkaran utuh.
    const pool = [];
    for (let q = 0; q < cand.length; q++) {
      const i = cand[q], cx = i % w, cy = (i / w) | 0;
      const fit = fitRadius(E, cx, cy, rmin, rmax);
      if (fit && fit.hole >= 0.5) fit.support += 0.12 * Math.min(1, (fit.hole - 0.5) / 0.3 + 0.5);
      if (!fit || fit.support < o.minSupport - (o.bonus || 0)) continue;
      const cov = o.filter ? o.filter(cx, cy, fit.r) : 1;
      if (!cov) continue;
      const b = o.bonus ? o.bonus * Math.max(0, Math.min(1, (cov - 0.7) / 0.2)) : 0;
      if (fit.support < o.minSupport - b) continue;
      pool.push({ x: cx, y: cy, r: fit.r, support: fit.support, sc: fit.support + b });
    }
    pool.sort((a, b) => b.sc - a.sc);
    const res = [];
    for (const c of pool) {
      let close = false;
      for (let j = 0; j < res.length; j++) {
        const ddx = res[j].x - c.x, ddy = res[j].y - c.y;
        if (ddx * ddx + ddy * ddy < md2) { close = true; break; }
      }
      if (!close) res.push(c);
    }
    return res;
  }

  /* ---------- fungsi utama ---------- */

  /* Mask warna untuk opsi yang sama dengan detect(); dipakai juga untuk pratinjau "Lihat warna". */
  /* Mengembalikan { mask, H }: H = rona per piksel yang dipakai untuk mengelompokkan warna
     lingkaran (rona asli, atau rona pengganti per warna bawaan). */
  function buildMask(data, w, h, opt) {
    const n = w * h;
    if (opt.colorMode === 'preset' && opt.presets && opt.presets.length) {
      const r = maskPresets(data, w, h, opt.presets, opt.roi);
      return { mask: r.mask, H: r.code, info: r };
    }
    const hsv = toHSV(data, n);
    hsv.w = w;
    const mask = (opt.colorMode === 'samples' && opt.samples && opt.samples.length)
      ? maskSamples(hsv, n, opt.samples, opt.hueTol || 20)
      : maskAuto(hsv, n);
    return { mask, H: hsv.H };
  }

  function colorMask(imageData, opt) {
    const w = imageData.width, h = imageData.height;
    return buildMask(stretch(imageData.data, w * h), w, h, opt || {}).mask;
  }


  /* Jari-jari pipa: cari lingkaran di rentang ukuran yang lebar, lalu ambil median berbobot.
     Bobot = kekuatan tepi x jari-jari, supaya lengkung kecil (tulisan, bibir dalam pipa)
     tidak mengalahkan lingkaran pipa yang sebenarnya. */
  function estimateRadius(E, w, h, filter) {
    const rmin = Math.max(4, Math.round(0.008 * w)), rmax = Math.round(0.075 * w);
    const found = houghPass(E, w, h, rmin, rmax, {
      voteMin: 0.2 * TAU * rmin, minSupport: 0.42, minDist: rmin * 1.6, filter, maxOut: 600
    });
    if (found.length < 6) return null;
    const wmed = (list) => {
      const a = list.map(c => ({ r: c.r, wt: c.support * c.r })).sort((p, q) => p.r - q.r);
      const tot = a.reduce((s, c) => s + c.wt, 0);
      let acc = 0;
      for (const c of a) { acc += c.wt; if (acc >= tot / 2) return c.r; }
      return a[a.length >> 1].r;
    };
    // Jarak ke tetangga terdekat dibanding jari-jari, untuk lingkaran berukuran sekitar r.
    // Ujung pipa dalam tumpukan tidak bisa saling tumpang-tindih: jarak antarpusat minimal
    // kira-kira dua kali jari-jari. Kalau lingkaran seukuran r rata-rata berjarak jauh lebih
    // dekat dari itu, r terlalu besar (lingkaran palsu yang menumpang tepi beberapa pipa).
    const spacing = (r) => {
      const near = found.filter(c => Math.abs(c.r - r) < 0.25 * r);
      if (near.length < 6) return null;
      const nn = near.map(a => {
        let m = Infinity;
        for (const b of near) if (b !== a) m = Math.min(m, Math.hypot(a.x - b.x, a.y - b.y));
        return m;
      }).sort((p, q) => p - q);
      return nn[nn.length >> 1] / r;
    };
    let r = wmed(found);
    for (let k = 0; k < 4; k++) {
      const sp = spacing(r);
      if (sp == null || sp >= 1.4) break;
      const smaller = found.filter(c => c.r < r * 0.8);
      if (smaller.length < 6) break;
      const r2 = wmed(smaller), sp2 = spacing(r2);
      if (sp2 == null || sp2 < sp) break;              // yang lebih kecil harus lebih masuk akal
      r = r2;
    }
    return { r, found };
  }

  /* Porsi warna di cincin luar (0,6R..0,92R) dan di tengah (sampai 0,45R). */
  function coverParts(mask, w, h, cx, cy, R) {
    const o2 = (R * 0.92) * (R * 0.92), i2 = (R * 0.6) * (R * 0.6), c2 = (R * 0.45) * (R * 0.45), rr = R * 0.92;
    let tb = 0, hb = 0, tc = 0, hc = 0;
    for (let y = Math.max(0, Math.floor(cy - rr)); y <= Math.min(h - 1, Math.ceil(cy + rr)); y++) {
      for (let x = Math.max(0, Math.floor(cx - rr)); x <= Math.min(w - 1, Math.ceil(cx + rr)); x++) {
        const dx = x - cx, dy = y - cy, d2 = dx * dx + dy * dy;
        if (d2 > o2) continue;
        const m = mask[y * w + x];
        if (d2 >= i2) { tb++; hb += m; } else if (d2 <= c2) { tc++; hc += m; }
      }
    }
    return { band: tb ? hb / tb : 0, inner: tc ? hc / tc : 1 };
  }

  /* Pelindung berlubang: tepi lubang sering lebih tegas dari tepi luar pelindung, sehingga
     perkiraan jari-jari bisa terkunci ke lubang. Bila di sekitar sebagian besar lingkaran itu
     ada lingkaran sepusat yang lebih besar dengan cincin berwarna dan tengah tidak berwarna,
     jari-jari yang benar adalah yang besar. */
  function ringRadius(E, mask, w, h, est, strict) {
    const r0 = est.r;
    const near = est.found.filter(c => Math.abs(c.r - r0) < 0.25 * r0)
      .sort((a, b) => b.support - a.support).slice(0, 80);
    if (near.length < 6) return r0;
    // 1) jarak antarpusat: pipa dalam tumpukan bersentuhan, jadi jarak ke tetangga terdekat
    //    kira-kira dua kali jari-jari pelindung. Kalau jauh lebih besar, yang terdeteksi lubangnya.
    const nn = near.map((a) => {
      let m = Infinity;
      for (const b of near) if (b !== a) m = Math.min(m, Math.hypot(a.x - b.x, a.y - b.y));
      return m;
    }).sort((a, b) => a - b);
    const sp = nn[nn.length >> 1];
    let cand = [];
    if (sp > 2.9 * r0 && sp < 5 * r0) cand.push(sp / 2);
    // 2) lingkaran sepusat yang lebih besar dengan cincin berwarna dan tengah tidak berwarna
    const big = [];
    for (const c of near) {
      const f = fitRadius(E, c.x, c.y, Math.round(1.4 * r0), Math.round(2.4 * r0));
      if (!f || f.support < 0.3) continue;
      const cp = coverParts(mask, w, h, c.x, c.y, f.r);
      if (cp.band >= 0.65 && cp.inner < 0.35) big.push(f.r);
    }
    if (big.length >= Math.max(4, 0.4 * near.length)) { big.sort((a, b) => a - b); cand.push(big[big.length >> 1]); }
    // periksa: tepi luar pada jari-jari besar harus ada di sebagian besar pusat
    for (const R of cand) {
      if (strict) {
        // tanpa warna pilihan: pindah ke jari-jari luar hanya bila tepi luarnya cukup kuat untuk
        // dideteksi. Kalau tidak, lubangnya yang dihitung (satu lubang = satu pipa).
        let good = 0;
        for (const c of near) {
          const f = fitRadius(E, c.x, c.y, Math.round(0.85 * R), Math.round(1.15 * R));
          if (f && f.support >= 0.4) good++;
        }
        if (good < 0.6 * near.length) continue;
      }
      let ok = 0, okm = 0, rs = [];
      for (const c of near) {
        const f = fitRadius(E, c.x, c.y, Math.round(0.85 * R), Math.round(1.15 * R));
        if (f && f.support >= 0.17) { ok++; rs.push(f.r); }
        const cp = coverParts(mask, w, h, c.x, c.y, R);
        if (cp.band >= 0.6 && cp.inner < 0.4) okm++;
      }
      // foto buram: tepi luar lemah, tetapi warna cincinnya tetap terlihat jelas
      if (okm >= 0.3 * near.length && ok >= 0.2 * near.length) { rs.sort((a, b) => a - b); return rs.length >= 3 ? rs[rs.length >> 1] : R; }
      if (ok >= 0.3 * near.length) { rs.sort((a, b) => a - b); return rs[rs.length >> 1]; }
    }
    return r0;
  }

  /* ---------- pasca-proses: buang yang salah, isi celah ---------- */

  /* Porsi piksel berwarna pelindung pada lingkaran, dan rona rata-ratanya.
     Dihitung di dua tempat: cakram tengah (radius dr x R) dan cincin luar (0,6R sampai 0,92R).
     Pelindung berlubang (tengahnya memperlihatkan bagian dalam pipa) hanya berwarna di cincin,
     jadi yang dipakai adalah nilai terbesar dari keduanya. */
  function statDisk(mask, H, w, h, cx, cy, R, dr, ring) {
    const rOut = R * 0.92, rIn2 = (R * 0.6) * (R * 0.6), rD2 = (R * dr) * (R * dr), rO2 = rOut * rOut;
    const xa = Math.max(0, Math.floor(cx - rOut)), xb = Math.min(w - 1, Math.ceil(cx + rOut));
    const ya = Math.max(0, Math.floor(cy - rOut)), yb = Math.min(h - 1, Math.ceil(cy + rOut));
    let t1 = 0, h1 = 0, t2 = 0, h2 = 0, sx = 0, sy = 0, hit = 0;
    for (let y = ya; y <= yb; y++) {
      for (let x = xa; x <= xb; x++) {
        const dx = x - cx, dy = y - cy, d2 = dx * dx + dy * dy;
        if (d2 > rO2) continue;
        const i = y * w + x, m = mask[i];
        if (d2 <= rD2) { t1++; h1 += m; }
        if (d2 >= rIn2) { t2++; h2 += m; }
        if (m) { hit++; const a = H[i] * Math.PI / 180; sx += Math.cos(a); sy += Math.sin(a); }
      }
    }
    let hue = Math.atan2(sy, sx) * 180 / Math.PI; if (hue < 0) hue += 360;
    if (!ring) {
      // cara lama (mode Otomatis dan Dari foto): hanya cakram tengah
      let hue0 = -1, sx0 = 0, sy0 = 0, k0 = 0;
      const ya0 = Math.max(0, Math.floor(cy - R * dr)), yb0 = Math.min(h - 1, Math.ceil(cy + R * dr));
      const xa0 = Math.max(0, Math.floor(cx - R * dr)), xb0 = Math.min(w - 1, Math.ceil(cx + R * dr));
      for (let y = ya0; y <= yb0; y++) for (let x = xa0; x <= xb0; x++) {
        const dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy > rD2) continue;
        const i = y * w + x;
        if (mask[i]) { const a = H[i] * Math.PI / 180; sx0 += Math.cos(a); sy0 += Math.sin(a); k0++; }
      }
      if (k0) { hue0 = Math.atan2(sy0, sx0) * 180 / Math.PI; if (hue0 < 0) hue0 += 360; }
      return { cover: t1 ? h1 / t1 : 0, hue: hue0 };
    }
    return { cover: Math.max(t1 ? h1 / t1 : 0, t2 ? h2 / t2 : 0), hue: hit ? hue : -1 };
  }

  function meanHue(cs) {
    let sx = 0, sy = 0, k = 0;
    for (const c of cs) if (c.hue >= 0) { const a = c.hue * Math.PI / 180; sx += Math.cos(a); sy += Math.sin(a); k++; }
    if (!k) return -1;
    const hh = Math.atan2(sy, sx) * 180 / Math.PI;
    return hh < 0 ? hh + 360 : hh;
  }

  function hueDist(a, b) { let d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }

  /* Jarak antarpusat pipa yang bersebelahan (median jarak ke tetangga terdekat). */
  function spacing(cs, r0) {
    const nn = cs.map((a, i) => {
      let m = Infinity;
      for (let j = 0; j < cs.length; j++) if (j !== i) m = Math.min(m, Math.hypot(cs[j].x - a.x, cs[j].y - a.y));
      return m;
    }).filter(v => v < r0 * 4).sort((a, b) => a - b);
    return nn.length ? nn[nn.length >> 1] : r0 * 2.05;
  }

  /* Warna yang hanya dimiliki segelintir lingkaran (mis. palang kuning) dibuang.
     Tumpukan dengan beberapa warna pelindung tetap aman selama tiap warna cukup banyak. */
  function dropHueOutliers(cs) {
    const min = Math.max(3, Math.ceil(cs.length * 0.06));
    return cs.filter(a => {
      if (a.hue < 0) return true;
      let k = 0;
      for (const b of cs) if (b.hue >= 0 && hueDist(a.hue, b.hue) <= 18) k++;
      return k >= min;
    });
  }

  /* Lingkaran yang warnanya berbeda dari pipa di sebelahnya DAN tidak penuh berwarna
     (mis. tiang kuning atau batang pipa di pinggir tumpukan) dibuang.
     Pelindung warna lain di tumpukan campuran tetap aman karena warnanya penuh. */
  function dropOddEdge(cs, r0) {
    const lim = r0 * 2.9;
    return cs.filter(a => {
      if (a.hue < 0 || a.cover >= 0.8) return true;
      const nb = cs.filter(b => b !== a && b.hue >= 0 && Math.hypot(b.x - a.x, b.y - a.y) < lim);
      if (nb.length < 2) return true;
      return hueDist(meanHue(nb), a.hue) <= 12;
    });
  }

  /* Pipa dalam tumpukan selalu bersentuhan dengan pipa lain; lingkaran yang menyendiri dibuang. */
  function dropLoners(cs, d) {
    const lim = d * 1.45;
    return cs.filter(a => {
      let k = 0;
      for (const b of cs) if (b !== a && Math.hypot(b.x - a.x, b.y - a.y) < lim && ++k >= 2) return true;
      return false;
    });
  }

  /* Pipa yang masuk ke dalam tidak punya tepi yang jelas, jadi dicari dari letaknya:
     - celah seukuran satu pipa di antara dua pipa yang berjarak dua kali jarak normal, atau
     - titik ketiga dari segitiga dua pipa yang bersentuhan (pipa yang menopang atau ditopang).
     Titik itu dihitung sebagai pipa bila kosong, dikelilingi paling sedikit tiga pipa,
     dan warnanya sama dengan pelindung pipa di sekitarnya. */
  function fillGaps(cs, d, r0, E, rmin, rmax, diskStat, refine) {
    const pts = [];
    for (let i = 0; i < cs.length; i++) {
      for (let j = i + 1; j < cs.length; j++) {
        const a = cs[i], b = cs[j], dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (dist >= d * 1.6 && dist <= d * 2.45) {          // celah di antara dua pipa
          pts.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        } else if (dist >= d * 0.85 && dist <= d * 1.2) {   // pipa ketiga yang menopang/ditopang dua pipa
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, k = d * 0.866 / dist;
          const px = -(b.y - a.y) * k, py = (b.x - a.x) * k;
          pts.push({ x: mx + px, y: my + py }, { x: mx - px, y: my - py });
        }
      }
    }
    const free = (x, y, lim) => cs.every(c => Math.hypot(c.x - x, c.y - y) >= lim);
    const groups = [];
    for (const p of pts) {
      if (!free(p.x, p.y, d * 0.7)) continue;
      const g = groups.find(q => Math.hypot(q.x - p.x, q.y - p.y) < d * 0.45);
      if (g) { g.sx += p.x; g.sy += p.y; g.k++; g.x = g.sx / g.k; g.y = g.sy / g.k; }
      else groups.push({ x: p.x, y: p.y, sx: p.x, sy: p.y, k: 1 });
    }
    const out = [];
    for (const g of groups) {
      const near = cs.filter(c => Math.hypot(c.x - g.x, c.y - g.y) < d * 1.3);
      if (near.length < 3) continue;
      // cari pusat terbaik di sekitar titik tengah
      let best = { x: g.x, y: g.y, r: r0, s: 0 };
      const R = Math.round(d * 0.2);
      for (let dy = -R; dy <= R; dy += 2) {
        for (let dx = -R; dx <= R; dx += 2) {
          const fit = fitRadius(E, Math.round(g.x + dx), Math.round(g.y + dy), rmin, rmax);
          if (fit && fit.support > best.s) best = { x: Math.round(g.x + dx), y: Math.round(g.y + dy), r: fit.r, s: fit.support };
        }
      }
      if (best.s < 0.12) best = { x: Math.round(g.x), y: Math.round(g.y), r: r0, s: 0 };
      if (visibleFrac(best.x, best.y, best.r, E.B) < 0.5) continue;
      if (!free(best.x, best.y, d * 0.7) || !out.every(c => Math.hypot(c.x - best.x, c.y - best.y) >= d * 0.7)) continue;
      let st = diskStat(best.x, best.y, r0, 0.6);
      if (refine && st.cover < 0.75) {
        // geser titik ke posisi yang warnanya paling penuh (tepi pelindung gelap sering lemah)
        const R2 = Math.round(d * 0.25);
        for (let dy = -R2; dy <= R2; dy += 2) {
          for (let dx = -R2; dx <= R2; dx += 2) {
            const x = Math.round(g.x + dx), y = Math.round(g.y + dy);
            const t = diskStat(x, y, r0, 0.6);
            if (t.cover > st.cover) { st = t; best = { x, y, r: r0, s: 0 }; }
          }
        }
        if (!free(best.x, best.y, d * 0.7) || !out.every(c => Math.hypot(c.x - best.x, c.y - best.y) >= d * 0.7)) continue;
      }
      if (st.cover < 0.75 || st.hue < 0) continue;
      const ref = meanHue(near);
      if (ref >= 0 && hueDist(ref, st.hue) > 15) continue;
      out.push({ x: best.x, y: best.y, r: best.r, hue: st.hue, fill: true });
    }
    return out;
  }

  /**
   * opt.colorMode   'auto' (semua warna jenuh) | 'preset' (warna bawaan) | 'samples' (warna dari ketukan)
   * opt.presets     ['oranye', 'ungu', ...] untuk colorMode 'preset'
   * opt.samples     [{h, s, v}]
   * opt.roi         {x, y, w, h} | null
   * opt.radius      jari-jari (px) | null = otomatis
   * opt.sens        0..1 (makin besar makin banyak lingkaran diterima)
   */
  function detect(imageData, opt) {
    opt = opt || {};
    const w = imageData.width, h = imageData.height, n = w * h;
    let data = imageData.data;
    const roi = opt.roi ? {
      x: Math.max(0, Math.round(opt.roi.x)), y: Math.max(0, Math.round(opt.roi.y)),
      w: Math.min(w, Math.round(opt.roi.w)), h: Math.min(h, Math.round(opt.roi.h))
    } : { x: 0, y: 0, w, h };

    data = stretch(data, n);
    const gray = toGray(data, n);
    const blurred = gaussBlur(gray, w, h, 1.4);
    const { gx, gy, mag } = sobel(blurred, w, h);
    const frac = opt.edgeFrac || 0.10;
    if (opt.illum !== false) {
      // gabungkan dua peta tepi: apa adanya, dan yang sudah dikoreksi cahaya (untuk bagian berbayang).
      // Masing-masing dibagi ambangnya sendiri, lalu diambil yang lebih kuat.
      const x0 = Math.max(1, roi.x), y0 = Math.max(1, roi.y), x1 = Math.min(w - 1, roi.x + roi.w), y1 = Math.min(h - 1, roi.y + roi.h);
      const t1 = edgeThreshold(mag, w, x0, y0, x1, y1, frac) || 1;
      const magN = Float32Array.from(mag);
      normalizeIllum(magN, gray, w, h);
      const t2 = edgeThreshold(magN, w, x0, y0, x1, y1, frac) || 1;
      for (let i = 0; i < n; i++) mag[i] = Math.max(mag[i] / t1, magN[i] / t2);
    }
    const E = buildEdges(gx, gy, mag, w, h, opt.illum !== false ? 0.14 : frac, roi);   // gabungan dua peta: ambil porsi sedikit lebih besar
    const presetMode = opt.colorMode === 'preset' && opt.presets && opt.presets.length;
    E.polar = !!opt.polar;
    E.hole = opt.hole != null ? !!opt.hole : !!presetMode;

    const built = buildMask(data, w, h, opt), mask = built.mask;
    // mask yang menutupi hampir seluruh area hitung (mis. embun tebal bercampur cahaya sore)
    // tidak bisa membedakan pelindung dari celah; jangan terlalu dipercaya
    let mk = 0, mt = 0;
    for (let y = roi.y; y < roi.y + roi.h; y += 2) for (let x = roi.x; x < roi.x + roi.w; x += 2) { mt++; mk += mask[y * w + x]; }
    const maskWeak = mt > 0 && mk / mt > 0.85;
    // lingkaran diterima bila cakramnya, atau cincin luarnya (pelindung berlubang), cukup berwarna
    const filter = function (cx, cy, r) {
      const rr = r * 0.88, r2 = rr * rr, ri2 = (r * 0.6) * (r * 0.6), rd2 = (r * 0.85) * (r * 0.85);
      const xa = Math.max(0, Math.floor(cx - rr)), xb = Math.min(w - 1, Math.ceil(cx + rr));
      const ya = Math.max(0, Math.floor(cy - rr)), yb = Math.min(h - 1, Math.ceil(cy + rr));
      let t1 = 0, h1 = 0, t2 = 0, h2 = 0;
      for (let y = ya; y <= yb; y++) {
        for (let x = xa; x <= xb; x++) {
          const dx = x - cx, dy = y - cy, d2 = dx * dx + dy * dy;
          if (d2 > r2) continue;
          const m = mask[y * w + x];
          if (d2 <= rd2) { t1++; h1 += m; }
          if (d2 >= ri2) { t2++; h2 += m; }
        }
      }
      const c = opt.cover || 0.5, a = t1 ? h1 / t1 : 0, b = t2 ? h2 / t2 : 0;
      return (a >= c || b >= c + 0.1) ? Math.max(a, b) : 0;
    };

    let r0 = opt.radius || null;
    if (!r0) {
      const est = estimateRadius(E, w, h, filter);
      if (!est) return { error: 'radius' };
      r0 = ringRadius(E, mask, w, h, est, !presetMode);
    }
    const rmin = Math.max(3, Math.round(r0 * 0.78)), rmax = Math.round(r0 * 1.28);
    const sens = opt.sens == null ? 0.5 : opt.sens;
    let circles = houghPass(E, w, h, rmin, rmax, {
      voteMin: 0.2 * TAU * rmin,
      minSupport: 0.55 - 0.35 * sens,
      minDist: r0 * 1.35,
      bonus: presetMode && !maskWeak ? (opt.bonus != null ? opt.bonus : 0.12) : 0,
      byScore: opt.byScore != null ? !!opt.byScore : !!presetMode,
      filter
    });

    const diskStat = (cx, cy, R, dr) => statDisk(mask, built.H, w, h, cx, cy, R, dr, true);
    circles.forEach(c => { const s0 = diskStat(c.x, c.y, c.r, 0.8); c.hue = s0.hue; c.cover = s0.cover; });

    if (circles.length >= 8) {
      circles = dropHueOutliers(circles);
      circles = dropOddEdge(circles, r0);
      let d = spacing(circles, r0);
      circles = dropLoners(circles, d);
      if (opt.fill !== false) {
        const base = circles.length;
        let filled = 0;
        for (let pass = 0; pass < 6; pass++) {
          d = spacing(circles, r0);
          let add = fillGaps(circles, d, r0, E, rmin, rmax, diskStat, !!presetMode && !maskWeak);
          // pipa yang masuk ke dalam selalu minoritas; batasi tambahan supaya tidak meledak
          const room = Math.max(3, Math.round(base * (presetMode ? 0.3 : 0.6))) - filled;
          if (add.length > room) add = add.slice(0, Math.max(0, room));
          if (!add.length) break;
          filled += add.length;
          circles = circles.concat(add);
        }
      }
    }

    // dengan area dibatasi: hanya pipa yang pusatnya di dalam area
    const B = E.B;
    circles = circles.filter(c => c.x >= B.x0 && c.x <= B.x1 && c.y >= B.y0 && c.y <= B.y1);

    return {
      circles: circles.map(c => ({ x: c.x, y: c.y, r: c.r, fill: !!c.fill })),
      radius: r0, mask,
      light: built.info ? built.info.wb : null,     // pengali kanal hasil koreksi warna cahaya
      presetCheck: presetMode ? presetCheck(data, w, h, opt.presets, roi, built.info.wb) : null
    };
  }

  global.PipaDetector = { detect, colorMask, sampleColor, rgbToHsv, PRESETS, PRESET_IDS, _maskPresets: maskPresets, _stretch: stretch };
})(typeof window !== 'undefined' ? window : globalThis);
