/* putar.js: menggambar kotak bernomor di atas video, untuk diputar dan disimpan. */
(function (g) {
  'use strict';

  const P = g.Peta || (typeof require !== 'undefined' ? require('./peta.js') : null);
  const KECIL = 320;            // gambar kecil untuk mengikuti gerak kamera

  /* ---------- mengikuti gerak kamera di antara dua potongan video ----------
   *
   * Letak kotak diketahui hanya di potongan yang dipakai menghitung (4-6 per detik), padahal video punya 30
   * gambar per detik dan tangan selalu sedikit goyang. Jadi gambar yang sedang tampil dicocokkan langsung dengan
   * potongan sebelum dan sesudahnya: dicari homografi yang membuat keduanya berimpit (Lucas-Kanade, dari gambar
   * kasar ke halus). Yang dibandingkan hanya beberapa ribu piksel bercorak di daerah pipa. */

  // gray: Uint8/Float32 w x h -> tiga tingkat, masing-masing setengah ukuran sebelumnya
  function tingkat(gray, w, h) {
    const T = []; let a = Float32Array.from(gray);
    for (let l = 0; l < 3; l++) {
      const b = new Float32Array(w * h);                        // haluskan sedikit [1 2 1]
      for (let y = 0; y < h; y++) { const p = y * w, u = y ? p - w : p, d = y < h - 1 ? p + w : p; for (let x = 0; x < w; x++) b[p + x] = (a[u + x] + 2 * a[p + x] + a[d + x]) * 0.25; }
      for (let y = 0; y < h; y++) { const p = y * w; let l0 = b[p]; for (let x = 0; x < w; x++) { const c = b[p + x], r = x < w - 1 ? b[p + x + 1] : c; a[p + x] = (l0 + 2 * c + r) * 0.25; l0 = c; } }
      T.push({ d: a, w, h, s: Math.max(w, h) / 2 });
      const W = w >> 1, H = h >> 1, c = new Float32Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const p = 2 * y * w + 2 * x; c[y * W + x] = (a[p] + a[p + 1] + a[p + w] + a[p + w + 1]) * 0.25; }
      a = c; w = W; h = H;
    }
    return T;
  }

  // piksel bercorak di dalam kotak pipa (kotak: [x1, y1, x2, y2] ternormalkan), beserta turunannya terhadap 8 angka homografi
  function acuan(T, kotak) {
    return T.map((t, l) => {
      const { d, w, h, s } = t, m = new Uint8Array(w * h), sel = Math.max(4, Math.round(w / 40)), per = l === 1 ? 1 : 2;
      for (const b of kotak) { const x0 = Math.max(2, Math.floor(b[0] * s + w / 2)), x1 = Math.min(w - 2, Math.ceil(b[2] * s + w / 2)); if (x1 <= x0) continue; for (let y = Math.max(2, Math.floor(b[1] * s + h / 2)); y < Math.min(h - 2, Math.ceil(b[3] * s + h / 2)); y++) m.fill(1, y * w + x0, y * w + x1); }
      const id = [], bi = new Int32Array(per), bv = new Float32Array(per);
      for (let cy = 2; cy < h - 2; cy += sel) for (let cx = 2; cx < w - 2; cx += sel) {
        bv.fill(4); bi.fill(-1);                                // 4: beda terang terkecil yang masih berguna
        for (let y = cy; y < Math.min(h - 2, cy + sel); y++) for (let x = cx; x < Math.min(w - 2, cx + sel); x++) {
          const p = y * w + x; if (!m[p]) continue; const gx = d[p + 1] - d[p - 1], gy = d[p + w] - d[p - w], v = Math.abs(gx) + Math.abs(gy); if (v <= bv[per - 1]) continue;
          let q = per - 1; while (q > 0 && bv[q - 1] < v) { bv[q] = bv[q - 1]; bi[q] = bi[q - 1]; q--; } bv[q] = v; bi[q] = p;
        }
        for (const p of bi) if (p >= 0) id.push(p);
      }
      const n = id.length, X = new Float32Array(2 * n), V = new Float32Array(n), J = new Float32Array(8 * n);
      id.forEach((p, i) => {
        const x = (p % w + 0.5 - w / 2) / s, y = (Math.floor(p / w) + 0.5 - h / 2) / s, gx = (d[p + 1] - d[p - 1]) / 2 * s, gy = (d[p + w] - d[p - w]) / 2 * s, c = -(gx * x + gy * y);
        X[2 * i] = x; X[2 * i + 1] = y; V[i] = d[p]; J.set([gx * x, gx * y, gx, gy * x, gy * y, gy, c * x, c * y], 8 * i);
      });
      return { n, X, V, J };
    });
  }

  // cari homografi acuan -> gambar T, mulai dari G. Hasil: { G, q } dengan q = kemiripan 0..1
  function jajar(A, T, G) {
    let q = 0;
    for (let l = 2; l >= 0; l--) {
      const { n, X, V, J } = A[l], { d, w, h, s } = T[l]; if (n < 60) { if (l === 0) return { G, q: 0 }; continue; }
      const C = new Float32Array(n);
      for (let it = 0; it < (l === 0 ? 6 : 10); it++) {
        const g0 = G[0], g1 = G[1], g2 = G[2], g3 = G[3], g4 = G[4], g5 = G[5], g6 = G[6], g7 = G[7], g8 = G[8];
        let m = 0, sc = 0, sv = 0, scc = 0, svv = 0, scv = 0;
        for (let i = 0; i < n; i++) {
          const x = X[2 * i], y = X[2 * i + 1], z = g6 * x + g7 * y + g8, u = (g0 * x + g1 * y + g2) / z * s + w / 2 - 0.5, v = (g3 * x + g4 * y + g5) / z * s + h / 2 - 0.5;
          if (!(u >= 0 && v >= 0 && u < w - 1 && v < h - 1)) { C[i] = NaN; continue; }
          const a = u | 0, b = v | 0, fx = u - a, fy = v - b, p = b * w + a, c = (d[p] * (1 - fx) + d[p + 1] * fx) * (1 - fy) + (d[p + w] * (1 - fx) + d[p + w + 1] * fx) * fy;
          C[i] = c; m++; sc += c; sv += V[i]; scc += c * c; svv += V[i] * V[i]; scv += c * V[i];
        }
        if (m < 0.4 * n || m < 40) return { G, q: 0 };
        const mc = sc / m, mv = sv / m, ec = Math.sqrt(Math.max(1e-6, scc / m - mc * mc)), ev = Math.sqrt(Math.max(1e-6, svv / m - mv * mv)), k = ev / ec;
        q = (scv / m - mc * mv) / (ec * ev);
        let sa = 0; for (let i = 0; i < n; i++) { const c = C[i]; if (c !== c) continue; const e = (c - mc) * k + mv - V[i]; C[i] = e; sa += e < 0 ? -e : e; }
        const sg = 1.5 * sa / m + 0.5, S = new Float64Array(64), R = new Float64Array(8);
        for (let i = 0; i < n; i++) {
          const e = C[i]; if (e !== e) continue; const r = e / sg, wt = 1 / (1 + r * r), o = 8 * i;
          for (let a = 0; a < 8; a++) { const ja = J[o + a] * wt; R[a] += ja * e; for (let b = 0; b <= a; b++) S[8 * a + b] += ja * J[o + b]; }
        }
        const M = []; for (let a = 0; a < 8; a++) { const b = new Float64Array(9); for (let c = 0; c < 8; c++) b[c] = c <= a ? S[8 * a + c] : S[8 * c + a]; b[a] *= 1.0005; b[8] = R[a]; M.push(b); }
        const D = P.solve(M, 8); if (!D) return { G, q: 0 };
        const W = Float64Array.from([1 + D[0], D[1], D[2], D[3], 1 + D[4], D[5], D[6], D[7], 1]), N = P.mul(G, P.inv(W));
        G = N.map((v) => v / N[8]);
        if ((Math.abs(D[0]) + Math.abs(D[1]) + Math.abs(D[2]) + Math.abs(D[3]) + Math.abs(D[4]) + Math.abs(D[5]) + Math.abs(D[6]) + Math.abs(D[7])) * s < 0.04) break;
      }
    }
    return { G, q };
  }

  /* Gambar kecil abu-abu dari canvas atau video. */
  let kc = null;
  function abu(sumber) {
    const W = sumber.videoWidth || sumber.width, H = sumber.videoHeight || sumber.height, r = KECIL / Math.max(W, H), w = Math.round(W * r), h = Math.round(H * r);
    if (!kc) kc = document.createElement('canvas'); if (kc.width !== w || kc.height !== h) { kc.width = w; kc.height = h; }
    const x = kc.getContext('2d', { willReadFrequently: false }); x.imageSmoothingQuality = 'high'; x.drawImage(sumber, 0, 0, w, h);      // diperkecil di GPU, baru dibaca
    const q = x.getImageData(0, 0, w, h).data, d = new Uint8Array(w * h); for (let i = 0, p = 0; i < d.length; i++, p += 4) d[i] = (q[p] * 77 + q[p + 1] * 150 + q[p + 2] * 29) >> 8;
    return { d, w, h };
  }

  /* Sama, dari gambar abu-abu yang sudah ada: diperkecil setengah. */
  function setengah(a, w, h) {
    const W = w >> 1, H = h >> 1, d = new Uint8Array(W * H);
    for (let y = 0, o = 0; y < H; y++) for (let x = 0, p = 2 * y * w; x < W; x++, p += 2) d[o++] = (a[p] + a[p + 1] + a[p + w] + a[p + w + 1] + 2) >> 2;
    return { d, w: W, h: H };
  }

  /* ---------- kotak pipa pada satu saat di video ---------- */

  /* R: hasil VideoPipa.proses() yang R.gerak-nya sudah ada. daftar: pipa yang digambar, [{ id }] dari R.pipa atau
     [{ x, y }] tambahan tangan di peta. Hasil: { jumlah, gambar(x, W, H, sumber, t), kotakDi(t, abu), L }. */
  function adegan(R, daftar) {
    const G = R.gerak, F = R.frames, nf = F.length, S = [], L = []; if (G) for (let c = 0; c < nf; c++) if (!isNaN(G.H[9 * c])) S.push(c);
    const B = R.bidang, ukuran = (c) => { const m = Math.max(F[c].w, F[c].h); return [F[c].w / m, F[c].h / m]; };
    const DIAM = Float64Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]), antar = (c) => G.T.subarray(9 * c, 9 * c + 9);      // antar: gerak gambar dari potongan c ke potongan tersambung berikutnya
    if (S.length) {
      const np = R.pipa.length, X = R.pipa.map((_, k) => [G.X[2 * k], G.X[2 * k + 1]]); let J = null;
      const satuPipa = (id) => { const K = new Float32Array(4 * nf); for (let c = 0; c < nf; c++) K.set(G.K.subarray(4 * (c * np + id), 4 * (c * np + id) + 4), 4 * c); return K; };
      // pipa yang tidak punya kotak dari model (ditambah tangan, atau hanya terlihat di peta): letaknya ditaksir dari pipa di sekitarnya
      const taksiran = (p) => {
        if (!J) { J = P.penaksir(Array.from({ length: nf }, (_, c) => isNaN(G.H[9 * c]) ? null : G.H.subarray(9 * c, 9 * c + 9)), X, nf); for (const c of S) for (let k = 0; k < np; k++) { const j = 4 * (c * np + k); if (!isNaN(G.K[j])) J.catat(c, k, G.K.subarray(j, j + 4)); } }
        const K = new Float32Array(4 * nf).fill(NaN), o = new Float64Array(4); for (const c of S) { const [ax, ay] = ukuran(c); if (J.taksir(c, -1, p, o) && P.tampak(o, 0, ax, ay) > 0.9) K.set(o, 4 * c); } return K;
      };
      for (const p of daftar) {
        let K = p.id != null ? satuPipa(p.id) : null; if (!K || S.every((c) => isNaN(K[4 * c]))) K = taksiran(p.id != null ? X[p.id] : [p.x / B.sc + B.x0, p.y / B.sc + B.y0]);
        L.push({ no: p.id != null ? String(R.pipa[p.id].no) : '+', K });
      }
    }
    // pipa mulai bernomor saat pertama kali sebagian besar ujungnya terlihat dan tidak terlalu kecil. Ukurannya menurut
    // pipa yang lazim di video ini, supaya rekaman yang diambil dari agak jauh tidak kosong
    const LIHAT = 0.55; let dekat = 0.16, lebar = 0.06;
    for (const q of L) {
      q.lihat = []; q.hm = q.wm = 0;
      for (const c of S) {
        const j = 4 * c, K = q.K; if (isNaN(K[j])) continue; const v = P.tampak(K, j, ...ukuran(c)), w = K[j + 2] - K[j], h = K[j + 3] - K[j + 1];
        q.lihat.push([c, v, w, h]); if (v > 0.98) { q.hm = Math.max(q.hm, h); q.wm = Math.max(q.wm, w); }
      }
    }
    if (L.some((q) => q.hm)) { dekat = Math.min(dekat, 0.45 * P.median(L.map((q) => q.hm).filter((v) => v))); lebar = Math.min(lebar, 0.25 * P.median(L.map((q) => q.wm).filter((v) => v))); }
    for (const q of L) {
      let cad = 0; q.lahir = S[S.length - 1];
      for (const [c, v, w, h] of q.lihat) { if (v > LIHAT && h >= dekat && w >= lebar) { q.lahir = c; break; } const n = v * Math.min(h, 0.3); if (n > cad) { cad = n; q.lahir = c; } }
      q.t = q.lahir === S[0] && F[S[0]].t < 0.5 ? 0 : F[q.lahir].t; q.lihat = null;      // yang sudah terlihat di potongan pertama bernomor sejak video mulai
      // masuk gambar di antara dua potongan: bernomor sejak saat ia terlihat, tidak menunggu potongan berikutnya
      const i = S.indexOf(q.lahir), p = S[i - 1], sela = i > 0 ? q.t - F[p].t : 9, j = 4 * q.lahir;
      if (sela < 1 && P.tampak(q.K, j, ...ukuran(q.lahir)) > LIHAT && (isNaN(q.K[4 * p]) ? diLuar(q, p, q.lahir) : P.tampak(q.K, 4 * p, ...ukuran(p)) <= LIHAT)) {
        for (let u = 0; u < 1; u += 0.1) { const k = Float64Array.from(q.K.subarray(j, j + 4)); if (P.geser(sebagian(P.inv(antar(p)), 1 - u), k) && P.tampak(k, 0, ...ukuran(q.lahir)) > LIHAT) { q.t = F[p].t + u * sela; break; } }
      }
    }

    const A = new Map();                             // acuan tiap potongan, dibuat saat pertama dipakai
    const acuanDi = (c) => {
      if (!A.has(c)) {
        if (A.size > 6) A.clear(); const K = [], k = F[c].k;
        for (const q of L) if (!isNaN(q.K[4 * c])) K.push(q.K.subarray(4 * c, 4 * c + 4));
        A.set(c, acuan(tingkat(k.d, k.w, k.h), K));
      }
      return A.get(c);
    };
    /* Gerak gambar saat t terhadap potongan sebelum dan sesudahnya: [[potongan, homografi, bobot], ...]. kecil: gambar
       kecil yang sedang tampil (boleh kosong, hasilnya jadi kurang rapat). */
    function gerakDi(t, kecil) {
      let i = 0; while (i < S.length - 1 && F[S[i + 1]].t <= t + 1e-4) i++;
      const a = S[i], b = S[Math.min(S.length - 1, i + 1)], ta = F[a].t, tb = F[b].t, sela = tb - ta;
      if (sela > 1) { const q = Math.abs(t - ta) < Math.abs(tb - t) ? a : b; return Math.abs(F[q].t - t) < 0.3 ? satu(q, DIAM, kecil) : []; }   // bagian video yang tidak tersambung ke peta
      if (a === b) { const p = S[i - 1]; return satu(a, p == null || F[a].t - F[p].t > 1 ? DIAM : sebagian(antar(p), Math.min(1.5, (t - ta) / (ta - F[p].t))), kecil); }      // setelah potongan terakhir: teruskan geraknya
      if (t <= ta) return satu(a, DIAM, kecil);
      const u = Math.min(1, (t - ta) / sela); let Ga = sebagian(antar(a), u), Gb = sebagian(P.inv(antar(a)), 1 - u), wa = 1 - u, wb = u;
      if (kecil) {
        const Tk = tingkat(kecil.d, kecil.w, kecil.h), ra = u < 0.999 ? jajar(acuanDi(a), Tk, Ga) : null, rb = u > 0.001 ? jajar(acuanDi(b), Tk, Gb) : null, oa = ra && layak(ra, Ga), ob = rb && layak(rb, Gb);
        if (oa) Ga = ra.G; if (ob) Gb = rb.G; if (oa && !ob && u < 0.999) wb *= 0.3; if (ob && !oa && u > 0.001) wa *= 0.3;
      }
      return [[a, Ga, wa], [b, Gb, wb]];
    }
    function sebagian(m, v) { return DIAM.map((e, j) => e * (1 - v) + m[j] / m[8] * v); }      // v = 0: diam, 1: gerak penuh
    function satu(c, G, kecil) { if (kecil) { const r = jajar(acuanDi(c), tingkat(kecil.d, kecil.w, kecil.h), G); if (layak(r, G)) G = r.G; } return [[c, G, 1]]; }
    // hasil penjajaran dipakai bila gambarnya memang mirip dan tidak melompat jauh dari perkiraan
    function layak(r, G) { if (!(r.q > 0.6)) return false; for (const [x, y] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]]) { const p = P.ap(r.G, x, y), q = P.ap(G, x, y); if (!(Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.35)) return false; } return true; }

    /* Kotak semua pipa yang terlihat saat t: [{ q, b }]. Kotak di potongan sebelum dan sesudahnya masing-masing dibawa
       ke saat t lalu dirata-rata; salah arah karena pipa maju-mundur saling meniadakan. */
    function kotakDi(t, kecil) {
      const N = gerakDi(t, kecil), D = []; if (!N.length) return D;
      for (const q of L) {
        if (q.t > t + 1e-3) continue; const b = [0, 0, 0, 0]; let s = 0, n = 0, bobot = 0;
        for (const [c, m, w] of N) { const k = Float64Array.from(q.K.subarray(4 * c, 4 * c + 4)); if (!(w > 0) || isNaN(k[0]) || !P.geser(m, k)) continue; n++; bobot = w; s += w; for (let j = 0; j < 4; j++) b[j] += w * k[j]; }
        if (!n || (n < N.length && bobot < 0.5 && !diLuar(q, N[0][0], N[1][0]))) continue;
        D.push({ q, b: b.map((v) => v / s) });
      }
      return D;
    }
    /* Pipa q punya kotak hanya di salah satu dari potongan a dan b (berurutan). Benar bila di potongan yang lain ia
       memang di luar gambar: baru masuk atau baru keluar, bukan terlewat. */
    function diLuar(q, a, b) {
      const adaA = !isNaN(q.K[4 * a]), k = Float64Array.from(q.K.subarray(4 * (adaA ? a : b), 4 * (adaA ? a : b) + 4));
      return !P.geser(adaA ? antar(a) : P.inv(antar(a)), k) || P.tampak(k, 0, ...ukuran(adaA ? b : a)) < 0.5;
    }

    /* Gambar satu frame: sumber (video/canvas) memenuhi W x H, lalu kotak dan nomor. Hasil: jumlah pipa sampai saat itu. */
    function gambar(x, W, H, sumber, t) {
      x.drawImage(sumber, 0, 0, W, H); if (!S.length) return 0;
      const s = Math.max(W, H) / 2, D = []; let n = 0; for (const q of L) if (q.t <= t + 1e-3) n++;
      for (const { q, b } of kotakDi(t, abu(sumber))) {
        const bw = b[2] - b[0], bh = b[3] - b[1]; if (bh < 0.6 * dekat || bw < 0.6 * lebar || P.tampak(b, 0, W / 2 / s, H / 2 / s) < 0.3) continue;
        const X = b[0] * s + W / 2, Y = b[1] * s + H / 2, w = bw * s, h = bh * s; D.push({ q, X, Y, w, h, nx: (Math.max(0, X) + Math.min(W, X + w)) / 2, ny: (Math.max(0, Y) + Math.min(H, Y + h)) / 2 });      // nomor di tengah bagian yang terlihat
      }
      const lw = Math.max(1.6, Math.min(W, H) / 300); D.sort((a, b) => a.h - b.h);
      x.save(); x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round';
      for (const { q, X, Y, w, h: hh } of D) {
        const baru = t - q.t < 0.45, l = baru ? lw * 1.7 : lw;
        x.lineWidth = l + lw; x.strokeStyle = 'rgba(0,0,0,.6)'; x.strokeRect(X, Y, w, hh);
        x.lineWidth = l; x.strokeStyle = baru ? '#FFD400' : q.no === '+' ? '#3AA0FF' : '#2BE37A'; x.strokeRect(X, Y, w, hh);
      }
      for (const { q, w, nx, ny } of D) {             // nomor paling atas, tidak tertutup garis kotak lain
        const fs = Math.max(Math.min(W, H) / 60, Math.min(Math.min(W, H) / 20, w * 0.34)); x.font = '700 ' + fs + 'px system-ui, sans-serif';
        x.lineWidth = fs / 4.5; x.strokeStyle = 'rgba(0,0,0,.85)'; x.strokeText(q.no, nx, ny); x.fillStyle = '#fff'; x.fillText(q.no, nx, ny);
      }
      x.restore(); return n;
    }
    return { jumlah: L.length, gambar, kotakDi, L };
  }

  /* ---------- menyimpan video berkotak jadi berkas MP4 ---------- */

  const err = (code, msg) => { const e = new Error(msg || code); e.code = code; return e; };
  const jeda = (ms) => new Promise((r) => setTimeout(r, ms));

  /* Bungkus potongan H.264 menjadi berkas MP4 (indeks di depan, supaya bisa langsung diputar saat dikirim).
     S: [{ d: Uint8Array, t: mikrodetik, kunci }], akhir: waktu selesai, avcC: keterangan dekoder, warna: VideoColorSpaceInit */
  function mp4({ w, h, S, akhir, avcC, warna }) {
    const TS = 90000, tik = (us) => Math.round(us * TS / 1e6), u8 = (...a) => Uint8Array.from(a), u16 = (...a) => u8(...a.flatMap((v) => [v >> 8 & 255, v & 255])), u32 = (...a) => u8(...a.flatMap((v) => [v >>> 24, v >>> 16 & 255, v >>> 8 & 255, v & 255]));
    const teks = (t) => Uint8Array.from(t, (c) => c.charCodeAt(0)), satukan = (L) => { const o = new Uint8Array(L.reduce((n, a) => n + a.length, 0)); let p = 0; for (const a of L) { o.set(a, p); p += a.length; } return o; };
    const kotak = (nama, ...isi) => { const d = satukan(isi); return satukan([u32(d.length + 8), teks(nama), d]); }, daftar32 = (L) => { const o = new Uint8Array(4 * L.length), v = new DataView(o.buffer); L.forEach((x, i) => v.setUint32(4 * i, x)); return o; };
    const pts = S.map((s) => tik(s.t)), dts = pts.slice().sort((a, b) => a - b), D = tik(akhir), lama = dts.map((t, i) => Math.max(1, (i + 1 < dts.length ? dts[i + 1] : D) - t)), total = lama.reduce((a, b) => a + b, 0);
    const beruntun = (L) => { const o = []; for (const v of L) { const e = o[o.length - 1]; if (e && e[1] === v) e[0]++; else o.push([1, v]); } return satukan([u32(o.length), daftar32(o.flat())]); };
    const geser = pts.map((t, i) => t - dts[i]), matriks = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000), kini = Math.floor(Date.now() / 1000) + 2082844800, nol = u32(0);
    const P1 = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9 }, P2 = { bt709: 1, smpte170m: 6, 'iec61966-2-1': 13 }, P3 = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, 'bt2020-ncl': 9 };
    const colr = warna && P1[warna.primaries] && P3[warna.matrix] != null ? [kotak('colr', teks('nclx'), u16(P1[warna.primaries], P2[warna.transfer] || 1, P3[warna.matrix]), u8(warna.fullRange ? 128 : 0))] : [];
    const avc1 = kotak('avc1', u8(0, 0, 0, 0, 0, 0), u16(1), new Uint8Array(16), u16(w, h), u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(0x18, 0xffff), kotak('avcC', avcC), ...colr);
    const kunci = []; S.forEach((s, i) => { if (s.kunci) kunci.push(i + 1); });
    const moov = (awal) => kotak('moov',
      kotak('mvhd', nol, u32(kini, kini, TS, total, 0x10000), u16(0x100, 0), u32(0, 0), matriks, new Uint8Array(24), u32(2)),
      kotak('trak', kotak('tkhd', u32(3, kini, kini, 1, 0, total, 0, 0, 0, 0), matriks, u32(w * 65536, h * 65536)),
        kotak('mdia', kotak('mdhd', nol, u32(kini, kini, TS, total), u16(0x55c4, 0)), kotak('hdlr', nol, nol, teks('vide'), new Uint8Array(12), teks('Hitung pipa\0')),
          kotak('minf', kotak('vmhd', u32(1), new Uint8Array(8)), kotak('dinf', kotak('dref', nol, u32(1), kotak('url ', u32(1)))),
            kotak('stbl', kotak('stsd', nol, u32(1), avc1), kotak('stts', nol, beruntun(lama)), ...(geser.some((v) => v) ? [kotak('ctts', u32(0x1000000), beruntun(geser))] : []),
              kotak('stss', nol, u32(kunci.length), daftar32(kunci)), kotak('stsc', nol, u32(1, 1, S.length, 1)), kotak('stsz', nol, nol, u32(S.length), daftar32(S.map((s) => s.d.length))), kotak('stco', nol, u32(1, awal)))))));
    const ftyp = kotak('ftyp', teks('isom'), u32(512), teks('isomiso2avc1mp41')), n = moov(0).length;
    return new Blob([ftyp, moov(ftyp.length + n + 8), u32(S.reduce((a, s) => a + s.d.length, 8)), teks('mdat'), ...S.map((s) => s.d)], { type: 'video/mp4' });
  }

  /* Perekam dari canvas. Cara utama: WebCodecs (waktu tiap gambar persis, tidak harus secepat waktu nyata).
     Cadangan: MediaRecorder (waktu nyata). */
  async function perekamCodec(c, bps) {
    if (!g.VideoEncoder || !g.VideoFrame) return null;
    const dasar = { width: c.width, height: c.height, bitrate: bps, framerate: 30, avc: { format: 'avc' } }; let cfg = null;
    for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.42001f']) { try { const r = await VideoEncoder.isConfigSupported({ ...dasar, codec }); if (r.supported) { cfg = { ...dasar, codec }; break; } } catch (e) { /* coba berikutnya */ } }
    if (!cfg) return null;
    const S = []; let avcC = null, warna = null, galat = null, kunci = -1e9;
    const enc = new VideoEncoder({
      output: (p, m) => { const k = m && m.decoderConfig; if (k && k.description) { const q = k.description; avcC = (ArrayBuffer.isView(q) ? new Uint8Array(q.buffer, q.byteOffset, q.byteLength) : new Uint8Array(q)).slice(); warna = k.colorSpace || null; } const d = new Uint8Array(p.byteLength); p.copyTo(d); S.push({ d, t: p.timestamp, kunci: p.type === 'key' }); },
      error: (e) => { galat = e; }
    });
    enc.configure(cfg);
    return {
      ext: 'mp4', nyata: false, antre: () => enc.encodeQueueSize,
      cek() { if (galat) throw err('rekam', galat.message); },
      gambar(us) {
        this.cek(); const k = us - kunci > 2e6; let f = null; if (k) kunci = us;
        try { f = new VideoFrame(c, { timestamp: us }); enc.encode(f, { keyFrame: k }); } catch (e) { throw err('rekam', e.message); } finally { if (f) f.close(); }
      },
      async selesai(us) { try { await enc.flush(); } catch (e) { throw err('rekam', e.message); } this.cek(); if (!S.length || !avcC) throw err('rekam'); enc.close(); return mp4({ w: c.width, h: c.height, S, akhir: us, avcC, warna }); },
      tutup() { try { if (enc.state !== 'closed') enc.close(); } catch (e) { /* sudah tertutup */ } }
    };
  }
  function perekamMedia(c, bps) {
    if (!g.MediaRecorder || !c.captureStream) return null;
    const jenis = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t)); if (!jenis) return null;
    const m = new MediaRecorder(c.captureStream(30), { mimeType: jenis, videoBitsPerSecond: bps }), B = []; let galat = null; m.ondataavailable = (e) => { if (e.data.size) B.push(e.data); }; m.onerror = (e) => { galat = e.error || e; };
    return {
      ext: /mp4/.test(jenis) ? 'mp4' : 'webm', nyata: true, antre: () => 0,
      cek() { if (galat) throw err('rekam'); },
      gambar() { this.cek(); if (m.state === 'inactive') m.start(1000); },
      selesai() { return new Promise((ok) => { m.onstop = () => ok(new Blob(B, { type: jenis.split(';')[0] })); m.stop(); }); },
      tutup() { if (m.state !== 'inactive') { m.onstop = null; m.stop(); } }
    };
  }

  /* Buat video berkotak. o: { el: <video> yang sudah terbuka, R, daftar, baris: [keterangan, tanggal], peta: canvas peta
     bernomor untuk penutup, total, onProgress(0..1), onGambar(canvas, w, h bagian video, jumlah), batal: { ya } }
     Hasil: { blob, ext, ms }. */
  async function simpan(o) {
    const { el } = o; for (let i = 0; i < 50 && !el.videoWidth; i++) await jeda(100); if (!el.videoWidth) throw err('video');
    const sc = adegan(o.R, o.daftar), batal = o.batal || {}, t0 = performance.now(), Ws = el.videoWidth, Hs = el.videoHeight, k = Math.min(1, 1088 / Math.min(Ws, Hs), Math.sqrt(1.4e6 / (Ws * Hs)));
    // ukuran kelipatan 16: aman untuk semua pengode video di HP
    const W = Math.max(16, 16 * Math.round(Ws * k / 16)), H = 2 * Math.round(Hs * W / Ws / 2), u = Math.sqrt(W * H), HT = 16 * Math.ceil((H + 0.115 * u) / 16), PENUTUP = 3;
    const F = o.R.frames, dur = o.R.terpotong ? F[F.length - 1].t : el.duration;      // video panjang: hanya bagian yang dihitung
    const c = document.createElement('canvas'); c.width = W; c.height = HT; const x = c.getContext('2d', { alpha: false }), bps = Math.round(Math.max(3e6, Math.min(9e6, W * HT * 30 * 0.15)));
    const cek = () => { if (batal.ya) throw err('batal'); };
    const FONT = 'Bahnschrift, "DIN Alternate", "Roboto Condensed", "Arial Narrow", system-ui, sans-serif';
    const pita = (n, akhir) => {                     // pita di bawah gambar, supaya tidak menutupi pipa
      const h = HT - H, p = Math.round(u * 0.022), g1 = Math.max(4, Math.round(u / 200)); x.fillStyle = '#2A2E33'; x.fillRect(0, H, W, h); x.fillStyle = '#F5B800'; x.fillRect(0, H, W, g1);
      x.textBaseline = 'middle'; x.textAlign = 'left'; const y = H + g1 + (h - g1) / 2, fn = Math.round(h * 0.56); x.font = '700 ' + fn + 'px ' + FONT; x.fillStyle = '#F5B800'; x.fillText((akhir ? 'Total ' : '') + n + ' pipa', p, y);
      const kiri = p * 2.2 + x.measureText((akhir ? 'Total ' : '') + '0'.repeat(Math.max(2, String(o.total).length)) + ' pipa').width, muat = (s, f) => { x.font = f; while (s.length > 1 && x.measureText(s).width > W - kiri - p) s = s.slice(0, -2).trimEnd() + '…'; return s; };
      const f1 = '500 ' + Math.round(h * 0.25) + 'px ' + FONT, f2 = '400 ' + Math.round(h * 0.2) + 'px ' + FONT, L = o.baris.filter(Boolean);
      if (L[0]) { const s = muat(L[0], f1); x.fillStyle = '#F1F2F0'; x.fillText(s, kiri, L[1] ? y - h * 0.15 : y); } if (L[1]) { const s = muat(L[1], f2); x.fillStyle = '#A9AEB3'; x.fillText(s, kiri, y + h * 0.17); }
    };
    const bingkai = (t) => { const n = sc.gambar(x, W, H, el, t); pita(n, false); if (o.onGambar) o.onGambar(c, W, H, n); return n; };
    const penutup = () => { x.fillStyle = '#1B1E21'; x.fillRect(0, 0, W, H); const m = o.peta, r = Math.min(W / m.width, H / m.height), w = m.width * r, h = m.height * r; x.imageSmoothingQuality = 'high'; x.drawImage(m, (W - w) / 2, (H - h) / 2, w, h); pita(o.total, true); if (o.onGambar) o.onGambar(c, W, H, o.total); };

    const jalan = async (rek) => {
      const awalUs = { v: null }; let akhirUs = 0;
      const rekam = (t) => { if (awalUs.v == null) awalUs.v = t; akhirUs = Math.round((t - awalUs.v) * 1e6); rek.gambar(akhirUs); if (o.onProgress) o.onProgress(Math.min(0.95, 0.95 * t / dur)); };
      el.pause(); el.muted = true; await g.VideoPipa.cari(el, 0); cek();
      // kecepatan putar disesuaikan dengan kecepatan HP, supaya tidak ada gambar yang terlewat
      let kerja = 0; for (let i = 0; i < 4; i++) { const a = performance.now(); bingkai(0); if (i) kerja = Math.max(kerja, performance.now() - a); await jeda(0); }
      if (el.requestVideoFrameCallback) {
        let laju = rek.nyata ? 1 : Math.max(0.1, Math.min(1, 0.6 * 33 / (kerja + 6))), lalu = -1, pf = null, bersih = 0;
        await new Promise((ok, no) => {
          let habis = false, jaga = 0, tahan = false, akhir = performance.now();
          const beres = (e) => { if (habis) return; habis = true; clearInterval(jaga); el.removeEventListener('ended', selesai); el.removeEventListener('error', rusak); el.pause(); e ? no(e) : ok(); }, selesai = () => beres(), rusak = () => beres(err('video'));
          const putar = () => { el.playbackRate = laju; el.play().catch((e) => { if (!habis && !(e && e.name === 'AbortError')) beres(err('video', e && e.message)); }); };
          const langkah = async (now, m) => {
            if (habis) return; akhir = performance.now();
            try {
              cek(); const t = m.mediaTime, lewat = pf == null ? 0 : m.presentedFrames - pf - 1; pf = m.presentedFrames;
              if (t > dur) { beres(); return; }
              if (t > lalu + 1 / 36) { lalu = t; bingkai(t); rekam(t); }
              if (!rek.nyata) {
                if (lewat > 0) { laju = Math.max(0.1, laju * (lewat > 1 ? 0.6 : 0.8)); bersih = 0; el.playbackRate = laju; } else if (++bersih > 45 && laju < 1) { laju = Math.min(1, laju * 1.15); bersih = 0; el.playbackRate = laju; }
                if (rek.antre() > 8) { tahan = true; el.pause(); while (rek.antre() > 2 && !batal.ya) await jeda(15); tahan = false; cek(); if (!habis && !el.ended) putar(); }
              }
              if (!habis) el.requestVideoFrameCallback(langkah);
            } catch (e) { beres(e); }
          };
          el.addEventListener('ended', selesai); el.addEventListener('error', rusak);
          jaga = setInterval(() => {
            if (batal.ya) beres(err('batal')); else if (document.hidden || tahan) akhir = performance.now();      // pindah aplikasi: menunggu sampai halaman dibuka lagi
            else if (el.paused && !el.ended && performance.now() - akhir > 600) putar(); else if (performance.now() - akhir > 15000) beres(err('video'));
          }, 300);
          el.requestVideoFrameCallback(langkah); putar();
        });
      } else {                                       // browser lama: maju per gambar
        for (let t = 0; t < dur - 0.02; t += 1 / 15) { cek(); await g.VideoPipa.cari(el, t); bingkai(t); rekam(t); while (rek.antre() > 8) await jeda(15); }
      }
      cek(); const dasar = akhirUs + 33333;            // penutup: peta tampak depan dengan semua nomor
      for (let i = 0; i < PENUTUP * 15; i++) { cek(); penutup(); rek.gambar(dasar + Math.round(i * 1e6 / 15)); if (rek.nyata) await jeda(66); else while (rek.antre() > 8) await jeda(10); }
      if (o.onProgress) o.onProgress(0.98);
      const blob = await rek.selesai(dasar + PENUTUP * 1e6); if (o.onProgress) o.onProgress(1);
      return { blob, ext: rek.ext, ms: performance.now() - t0, w: W, h: HT };
    };
    let rek = await perekamCodec(c, bps).catch(() => null);
    try {
      if (rek) { try { return await jalan(rek); } catch (e) { rek.tutup(); if (e.code !== 'rekam') throw e; } }
      rek = perekamMedia(c, bps); if (!rek) throw err('takbisa');
      return await jalan(rek);
    } finally { if (rek) rek.tutup(); el.pause(); el.playbackRate = 1; }
  }

  g.Putar = { KECIL, abu, setengah, tingkat, acuan, jajar, adegan, simpan, mp4 };
  if (typeof module !== 'undefined') module.exports = g.Putar;
})(typeof self !== 'undefined' ? self : globalThis);
