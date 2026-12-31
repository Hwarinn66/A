/* ukuran.js: membagi pipa yang sudah terhitung ke beberapa ukuran (inci) yang ditulis pengguna.
   Garis tengah tiap pipa diukur di foto, lalu dikelompokkan supaya isi tiap kelompok sama besar: yang paling
   kecil menjadi ukuran terkecil, yang paling besar menjadi ukuran terbesar. Untuk foto miring, pengaruh jarak
   dihilangkan dulu. Perbandingan ukuran di daftar pipa baja hanya penimbang kalau fotonya sendiri tidak jelas. */
(function (root) {
  'use strict';

  // garis tengah luar pipa baja (mm) menurut ukuran nominal, ASME B36.10. Pipa "1 inci" sebenarnya 33,4 mm
  const LUAR = [[0.125, 10.3], [0.25, 13.7], [0.375, 17.1], [0.5, 21.3], [0.75, 26.7], [1, 33.4], [1.25, 42.2], [1.5, 48.3], [2, 60.3], [2.5, 73],
    [3, 88.9], [3.5, 101.6], [4, 114.3], [5, 141.3], [6, 168.3], [8, 219.1], [10, 273], [12, 323.8], [14, 355.6]];
  function luar(inci) {
    if (inci >= 14) return inci * 25.4;
    if (inci <= LUAR[0][0]) return inci / LUAR[0][0] * LUAR[0][1];
    let i = 1; while (LUAR[i][0] < inci) i++;
    const [a, p] = LUAR[i - 1], [b, q] = LUAR[i];
    return p + (q - p) * (inci - a) / (b - a);
  }

  /* ---------- membaca tulisan pengguna ---------- */

  const PECAHAN = { '¼': 0.25, '½': 0.5, '¾': 0.75, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875 };
  /* "1, 2, 3 dan 4 inch", "1 1/2; 2", "1½ 2", "1.5 2 3". Koma tanpa spasi dibaca pemisah ("1,2,3"),
     kecuali ada pemisah lain di tulisan yang sama: "1,5 2 3" atau "1,5; 2" berarti satu setengah. */
  function baca(teks) {
    let t = ' ' + String(teks || '').toLowerCase().replace(/inches|inch|inci|in\b|["″”]/g, ' ').replace(/\bdan\b|&|\+/g, ' ; ') + ' ';
    t = t.replace(/(\d*)\s*([¼½¾⅛⅜⅝⅞])/g, (m, a, b) => ' ' + (+(a || 0) + PECAHAN[b]) + ' ');
    t = t.replace(/(?:(\d+)[ -]+)?(\d+)\s*\/\s*(\d+)/g, (m, a, b, c) => +c ? ' ' + (+(a || 0) + b / c) + ' ' : ' ');
    const lain = /[;\n]|,\s|\d\s+\d/.test(t.trim());
    t = lain ? t.replace(/(\d),(\d)/g, '$1.$2') : t.replace(/,/g, ' ');
    const n = (t.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter((v) => v > 0 && v <= 100);
    return [...new Set(n)].sort((a, b) => a - b);
  }
  // 1.5 -> "1½", 2 -> "2"
  function tulis(v) {
    const b = Math.floor(v), s = v - b, k = Object.keys(PECAHAN).find((q) => Math.abs(PECAHAN[q] - s) < 1e-6);
    return s < 1e-6 ? String(b) : k ? (b || '') + k : String(+v.toFixed(3)).replace('.', ',');
  }

  /* ---------- membagi ---------- */

  /* Seberapa miring fotonya, dari pipa yang bersebelahan saja: d ~ 1 + b u + c v. Pipa sebelah biasanya
     berukuran sama; yang berbeda (campuran, atau batas dua blok) selisihnya besar dan diabaikan. */
  function kemiringan(Q) {
    const n = Q.length, urut = Q.map((_, i) => i).sort((a, b) => Q[a].u - Q[b].u), pas = [];
    for (let a = 0; a < n; a++) {
      const p = Q[urut[a]], dekat = [];
      for (let b = a + 1; b < n; b++) {
        const q = Q[urut[b]], batas = dekat.length < 4 ? Infinity : dekat[3].j; if (q.u - p.u > batas) break;
        const j = Math.hypot(q.u - p.u, q.v - p.v); if (j < 0.35 * (p.k + q.k) || j >= batas) continue;      // pipa di dalam pipa bukan tetangga
        dekat.push({ j, q }); dekat.sort((x, y) => x.j - y.j); if (dekat.length > 4) dekat.pop();
      }
      for (const { q } of dekat) pas.push([p, q, q.l - p.l]);
    }
    let b = 0, c = 0;
    for (let it = 0; it < 24; it++) {
      const lebar = Math.max(0.05, 0.2 * Math.pow(0.85, it)); let A = 1e-6, B = 0, C = 1e-6, p = 0, q = 0;
      for (const [i, j, dl] of pas) {
        const si = Math.max(0.1, 1 + b * i.u + c * i.v), sj = Math.max(0.1, 1 + b * j.u + c * j.v), e = dl - Math.log(sj / si), w = 1 / Math.pow(1 + (e / lebar) ** 2, 2);
        const gu = j.u / sj - i.u / si, gv = j.v / sj - i.v / si;
        A += w * gu * gu; B += w * gu * gv; C += w * gv * gv; p += w * gu * e; q += w * gv * e;
      }
      const D = A * C - B * B; if (!(D > 1e-14)) break;
      b += (C * p - B * q) / D; c += (A * q - B * p) / D;
      const m = Math.hypot(b, c); if (m > 0.85) { b *= 0.85 / m; c *= 0.85 / m; }
    }
    return { b, c, pas };
  }

  /* Lalu dirapikan dengan pasangan pipa yang lebih berjauhan, yang jauh lebih peka terhadap kemiringan. Pasangan yang
     ukurannya jelas berbeda hampir tidak berpengaruh. pas = pasangan bersebelahan, untuk mengukur ketelitian ukurannya. */
  function rapikan(Q, { b, c, pas }) {
    const n = Q.length, N = n > 500 ? Q.filter((q, i) => Math.floor(i * 500 / n) !== Math.floor((i - 1) * 500 / n)) : Q, sk = (q) => Math.max(0.1, 1 + b * q.u + c * q.v);
    const e = pas.map(([i, j, dl]) => Math.abs(dl - Math.log(sk(j) / sk(i)))).sort((x, y) => x - y), lebar = Math.min(0.08, Math.max(0.035, 1.36 * (e[e.length >> 1] || 0)));
    for (const r of [0.3, 0.6]) for (let it = 0; it < 6; it++) {
      const G = N.map((q) => { const s = sk(q); return [q.u, q.v, q.u / s, q.v / s, q.l - Math.log(s)]; }); let A = 1e-6, B = 0, C = 1e-6, p = 0, q = 0;
      for (let i = 0; i < G.length; i++) for (let j = i + 1; j < G.length; j++) {
        const g = G[i], h = G[j], d = h[4] - g[4], x = h[0] - g[0], y = h[1] - g[1]; if (d > 0.3 || d < -0.3 || x * x + y * y > r * r) continue;
        const w = 1 / (1 + (d / lebar) ** 2) ** 2, gu = h[2] - g[2], gv = h[3] - g[3];
        A += w * gu * gu; B += w * gu * gv; C += w * gv * gv; p += w * gu * d; q += w * gv * d;
      }
      const D = A * C - B * B; if (!(D > 1e-14)) break;
      b += (C * p - B * q) / D; c += (A * q - B * p) / D; const m = Math.hypot(b, c); if (m > 0.85) { b *= 0.85 / m; c *= 0.85 / m; }
    }
    return { b, c, galat: 0.05 };
  }

  /* Titik awal pengelompokan: z terurut dipotong menjadi K kelompok yang masing-masing paling seragam
     (jumlah kuadrat selisih terhadap rata-rata kelompoknya paling kecil, dicari tuntas, bukan dikira-kira). */
  function potong(z, K) {
    const B = []; for (const v of z) { const q = B[B.length - 1]; if (q && v - q.a < 0.008) { q.n++; q.s += v; q.k += v * v; } else B.push({ a: v, n: 1, s: v, k: v * v }); }
    const m = B.length; if (m <= K) return null;
    const N = [0], S = [0], Q = [0]; B.forEach((q, i) => { N.push(N[i] + q.n); S.push(S[i] + q.s); Q.push(Q[i] + q.k); });
    const biaya = (i, j) => { const s = S[j] - S[i]; return Q[j] - Q[i] - s * s / (N[j] - N[i]); };      // kelompok i..j-1
    let C = [0]; for (let j = 1; j <= m; j++) C.push(biaya(0, j));
    const dari = [];
    for (let k = 1; k < K; k++) {
      const E = new Array(m + 1).fill(Infinity), D = new Array(m + 1).fill(0);
      for (let j = k + 1; j <= m; j++) for (let i = k; i < j; i++) { const c = C[i] + biaya(i, j); if (c < E[j]) { E[j] = c; D[j] = i; } }
      C = E; dari.push(D);
    }
    const R = []; for (let k = K - 1, j = m; k >= 0; k--) { const i = k ? dari[k - 1][j] : 0; R.unshift((S[j] - S[i]) / (N[j] - N[i])); j = i; }
    return R;
  }

  /* Mencocokkan K kelompok ke ukuran pipa. Yang dicari: garis tengah tiap kelompok (bebas, asal berurutan dari kecil ke besar)
     dan kemiringan foto, yang hanya boleh bergeser sedikit dari yang terukur pada pipa sebelah-menyebelah.
     harap = selisih log antar ukuran menurut daftar pipa, hanya penimbang kalau fotonya sendiri tidak jelas. */
  const BEDA = 0.45;                               // selisih log yang jelas bukan satu ukuran lagi (sekitar 1,6 kali)
  const PATUH = 3;                                 // seberapa kuat perbandingan di daftar pipa dipegang, dibanding ukuran yang terukur di foto
  function cocokkan(Q, M, awal, harap, kali) {
    const n = Q.length, K = awal.length, R = new Float64Array(n * K) ; let m = awal.slice(), b = M.b, c = M.c, sg = 0.08, nilai = -Infinity;
    const min = harap.map((g) => Math.max(0.07, 0.4 * g));
    let jum = new Array(K).fill(1);
    // dua ukuran yang berbeda tidak boleh berimpit: yang isinya lebih sedikit digeser menjauh
    const renggang = () => {
      const p = jum.indexOf(Math.max(...jum));
      for (let k = p + 1; k < K; k++) m[k] = Math.max(m[k], m[k - 1] + min[k - 1]);
      for (let k = p - 1; k >= 0; k--) m[k] = Math.min(m[k], m[k + 1] - min[k]);
    };
    renggang();
    for (let it = 0; it < kali; it++) {
      nilai = 0; jum = new Array(K).fill(0); const jl = new Array(K).fill(0), k2 = 1 / (2 * sg * sg), pk = 1 / (sg * 2.5066 * K); let ss = 0, sw = 0;
      for (let i = 0; i < n; i++) {
        const q = Q[i], z = q.l - Math.log(1 + b * q.u + c * q.v); let tot = 0.008;
        for (let k = 0; k < K; k++) { const e = z - m[k]; tot += R[i * K + k] = pk * Math.exp(-e * e * k2); }
        nilai += Math.log(tot);
        for (let k = 0; k < K; k++) { const r = R[i * K + k] /= tot, e = z - m[k]; jum[k] += r; jl[k] += r * z; ss += r * e * e; sw += r; }
      }
      if (it === kali - 1) break;
      sg = Math.min(0.12, Math.max(0.02, Math.sqrt(ss / Math.max(1, sw))));
      // kemiringan: hanya dari perubahan ukuran di dalam kelompok yang sama
      const gu = new Array(K).fill(0), gv = new Array(K).fill(0), ge = new Array(K).fill(0), G = Q.map((q) => { const s = 1 + b * q.u + c * q.v; return [q.u / s, q.v / s, q.l - Math.log(s)]; });
      G.forEach((g, i) => { for (let k = 0; k < K; k++) { const r = R[i * K + k]; gu[k] += r * g[0]; gv[k] += r * g[1]; ge[k] += r * g[2]; } });
      const lam = (sg / M.galat) ** 2; let A = lam, B = 0, C = lam, p = lam * (M.b - b), q = lam * (M.c - c);
      G.forEach((g, i) => { for (let k = 0; k < K; k++) { const r = R[i * K + k]; if (r < 1e-6) continue; const w = jum[k], x = g[0] - gu[k] / w, y = g[1] - gv[k] / w, e = g[2] - ge[k] / w; A += r * x * x; B += r * x * y; C += r * y * y; p += r * x * e; q += r * y * e; } });
      const D = A * C - B * B, db = (C * p - B * q) / D, dc = (A * q - B * p) / D, batas = 0.5 * M.galat;
      b = Math.min(M.b + batas, Math.max(M.b - batas, b + db)); c = Math.min(M.c + batas, Math.max(M.c - batas, c + dc));
      const h = Math.hypot(b, c); if (h > 0.9) { b *= 0.9 / h; c *= 0.9 / h; }
      // garis tengah tiap kelompok; kelompok yang kosong diletakkan menurut daftar pipa
      const zz = Q.map((q) => q.l - Math.log(1 + b * q.u + c * q.v)); jl.fill(0); Q.forEach((q, i) => { for (let k = 0; k < K; k++) jl[k] += R[i * K + k] * zz[i]; });
      const kuat = 2 * sg * sg * PATUH * n, lama = m.slice();
      m = m.map((v, k) => { let s = jl[k], w = jum[k]; if (k) { s += kuat * (lama[k - 1] + harap[k - 1]); w += kuat; } if (k < K - 1) { s += kuat * (lama[k + 1] - harap[k]); w += kuat; } return s / w; });
      renggang();
    }
    const beda = m.reduce((s, v, k) => (k ? s + PATUH * n * (v - m[k - 1] - harap[k - 1]) ** 2 : s), 0), kosong = jum.filter((j) => j < 0.8).length;
    return { m, b, c, sg, jum, nilai: nilai - beda - kosong * (3 + 0.05 * n) };
  }

  function terbaik(Q, M, harap) {
    const K = harap.length + 1, z = Q.map((q) => q.l - Math.log(1 + M.b * q.u + M.c * q.v)).sort((a, b) => a - b), n = z.length, awal = [], per = (f) => z[Math.min(n - 1, Math.floor(n * f))];
    const p = potong(z, K); if (p) awal.push(p);
    // jurang paling lebar di antara ukuran yang berurutan
    const celah = z.map((v, i) => [i ? v - z[i - 1] : 0, i]).filter((q) => q[1] >= Math.min(2, n / 50) && q[1] <= n - Math.min(2, n / 50)).sort((a, b) => b[0] - a[0]).slice(0, K - 1).map((q) => q[1]).sort((a, b) => a - b);
    if (celah.length === K - 1) { const J = [0, ...celah, n]; awal.push(J.slice(1).map((j, k) => { let s = 0; for (let i = J[k]; i < j; i++) s += z[i]; return s / (j - J[k]); })); }
    // letak menurut perbandingan di daftar pipa, digeser ke beberapa kemungkinan
    const L = [0]; harap.forEach((g) => L.push(L[L.length - 1] + g));
    for (const f of [0.02, 0.25, 0.5, 0.75, 0.98]) for (let k = 0; k < K; k++) awal.push(L.map((v) => per(f) + v - L[k]));
    const e = (per(0.98) - per(0.02)) / L[K - 1]; if (e > 0.4) awal.push(L.map((v) => per(0.02) + v * e));
    // semua titik awal dicoba dulu pada sebagian pipa supaya ribuan pipa tetap cepat, lalu yang terbaik diselesaikan dengan semuanya
    const C = n > 300 ? Q.filter((q, i) => Math.floor(i * 300 / n) !== Math.floor((i - 1) * 300 / n)) : Q, coba = [];
    for (const a of awal) coba.push(cocokkan(C, M, a, harap, 12));
    let baik = null;
    for (const c of coba.sort((a, b) => b.nilai - a.nilai).slice(0, 4)) { const h = cocokkan(Q, M, c.m, harap, 30); if (!baik || h.nilai > baik.nilai) baik = h; }
    return baik;
  }

  /* Berapa macam ukuran yang tampak di foto: banyaknya puncak yang benar-benar terpisah pada z (log ukuran yang sudah dikoreksi).
     Kelompok ditambah satu per satu dengan membelah yang sudah ada. Tambahan hanya diterima kalau jauh lebih cocok dan jaraknya jelas:
     pipa satu ukuran pun tidak terukur persis sama (letaknya agak maju mundur, sebagian tertutup), jadi selisih kecil bukan ukuran baru.
     Kelompok yang isinya sedikit sekali biasanya salah ukur, kecuali bedanya besar. Di foto miring syaratnya lebih ketat, karena pipa
     yang agak masuk ke dalam tampak lebih kecil. rapat = selisih terkecil yang dianggap ukuran lain, sedikitnya = bagian terkecil. */
  function macamUkuran(z, maks, rapat, miring, sedikitnya) {
    const n = z.length, B = new Map(); for (const v of z) { const k = Math.round(v / 0.005); B.set(k, (B.get(k) || 0) + 1); }
    const s = z.slice().sort((a, b) => a - b), H = [...B].map(([k, j]) => [k * 0.005, j]), min = Math.max(3, 0.01 * n);
    // pasangan bersebelahan (urutan i dan i + 1) yang paling tidak jelas bedanya, atau -1 kalau semuanya jelas
    const kurang = ({ m, w, sg }) => {
      const [kali, sedikit, beda] = !miring ? [3.2, sedikitnya, 0.3] : sg > 0.045 ? [4, 0.12, 0.4] : [4, sedikitnya, 0.3]; let i = -1, p = 1;
      for (let k = 1; k < m.length; k++) {
        const isi = Math.min(w[k], w[k - 1]) * n, jauh = m[k] - m[k - 1], q = isi < (jauh > 0.5 ? 3 : min) ? 0 : jauh / Math.max(rapat, kali * sg, isi < sedikit * n ? beda : 0); if (q < p) { p = q; i = k - 1; }
      }
      return i;
    };
    const pas = (m, w, sg, kali) => {
      const K = m.length, r = new Array(K); let nilai = 0;
      for (let it = 0; it < kali; it++) {
        const jr = new Array(K).fill(0), jz = new Array(K).fill(0); let ss = 0, sw = 0; nilai = 0;
        for (const [v, j] of H) {
          let tot = 0.002; for (let k = 0; k < K; k++) tot += r[k] = w[k] * Math.exp(-(((v - m[k]) / sg) ** 2) / 2) / (sg * 2.5066);
          nilai += j * Math.log(tot); for (let k = 0; k < K; k++) { const q = j * r[k] / tot; jr[k] += q; jz[k] += q * v; ss += q * (v - m[k]) ** 2; sw += q; }
        }
        m = m.map((v, k) => (jr[k] > 1e-6 ? jz[k] / jr[k] : v)); w = jr.map((v) => Math.max(1e-6, v / n)); sg = Math.min(0.12, Math.max(0.02, Math.sqrt(ss / sw)));
      }
      return { m, w, sg, nilai: nilai - 1.5 * K * Math.log(n) };
    };
    let kini = pas([z.reduce((s, v) => s + v, 0) / n], [1], 0.12, 10), baik = kini;
    while (kini.m.length < maks) {
      let lanjut = null; const uji = (m, w) => { const h = pas(m, w, Math.max(0.04, Math.min(0.08, kini.sg)), 25); if (!lanjut || h.nilai > lanjut.nilai) lanjut = h; }, p = potong(s, kini.m.length + 1);
      if (p) uji(p, p.map(() => 1 / p.length));
      kini.m.forEach((v, k) => { for (const d of [0.08, 0.25, 0.7]) { const m = kini.m.slice(), w = kini.w.slice(); m.splice(k, 1, v - d, v + d); w.splice(k, 1, w[k] / 2, w[k] / 2); uji(m, w); } });
      kini = lanjut;
      // kelompok yang tidak jelas bedanya digabung lagi dengan tetangganya, lalu dinilai ulang
      for (let h = kini, i; ; h = pas(h.m, h.w, h.sg, 25)) {
        const u = h.m.map((v, k) => [v, h.w[k]]).sort((x, y) => x[0] - y[0]); h = { ...h, m: u.map((q) => q[0]), w: u.map((q) => q[1]) };
        if ((i = kurang(h)) < 0) { if (h.nilai > baik.nilai) baik = h; break; }
        const w = h.w[i] + h.w[i + 1], v = (h.m[i] * h.w[i] + h.m[i + 1] * h.w[i + 1]) / w; h.m.splice(i, 2, v); h.w.splice(i, 2, w);
      }
    }
    return { m: baik.m.slice().sort((a, b) => a - b), sg: baik.sg };
  }

  /* P: [{ x, y, d }] dengan d garis tengah di foto; inci: ukuran terurut dari kecil. Hasil: ukuran = indeks ukuran tiap pipa,
     ragu = bagian pipa (0..1) yang pembagiannya tidak meyakinkan, terlihat = banyaknya ukuran yang tampak di foto,
     -1 di ukuran = besarnya tidak cocok dengan satu pun yang ditulis, misalnya pipa kecil di tumpukan belakang,
     satu = pipanya tidak bisa dibagi (inci kosong berarti dikelompokkan sendiri menurut yang tampak, dari kecil ke besar): 'sama' (kelihatan sama besar semua) atau 'kabur' (ukurannya terlalu bervariasi untuk dibedakan). */
  function bagi(P, inci) {
    const n = P.length, K = inci.length, L = inci.map((i) => Math.log(luar(i)));
    if (!n) return { ukuran: [], ragu: 0, terlihat: 0 };
    const X = P.map((p) => p.x), Y = P.map((p) => p.y), x0 = Math.min(...X), x1 = Math.max(...X), y0 = Math.min(...Y), y1 = Math.max(...Y), S = Math.max(x1 - x0, y1 - y0, 1) / 2;
    const Q = P.map((p) => ({ u: (p.x - (x0 + x1) / 2) / S, v: (p.y - (y0 + y1) / 2) / S, d: p.d, l: Math.log(p.d), k: p.d / 2 / S })), M = n < 15 ? { b: 0, c: 0, galat: 0.01 } : rapikan(Q, kemiringan(Q));      // pipa sedikit: kemiringan tidak bisa diukur
    const harap = (A) => A.slice(1).map((v, k) => L[v] - L[A[k]]), semua = inci.map((_, k) => k), koreksi = (h) => Q.map((q) => q.l - Math.log(Math.max(1e-6, 1 + h.b * q.u + h.c * q.v)));
    const z = koreksi(M), rapat = Math.max(0.09, 0.55 * Math.min(0.25, ...harap(semua))), miring = Math.hypot(M.b, M.c) > 0.35, macam = (s) => macamUkuran(z, K ? Math.min(12, K + 6) : 10, rapat, miring, s);
    let T = macam(0.05); const T2 = macam(0.025); if (T2.m.length === K || T.m.length > Math.max(1, K)) T = T2;      // kelompok kecil dipercaya kalau jumlahnya jadi pas dengan yang ditulis
    const m = T.m.length;
    // tiap pipa masuk ke kelompok yang garis tengahnya paling dekat; pilih = nama ukuran tiap kelompok
    const bagikan = (h, pilih) => {
      let ragu = 0; const ukuran = koreksi(h).map((v) => {
        const e = h.m.map((m) => Math.abs(v - m) / h.sg), k = e.indexOf(Math.min(...e)), lain = Math.min(...e.filter((q, j) => j !== k));
        if (lain * lain - e[k] * e[k] < 4 || e[k] > 3.5) ragu++;
        return pilih[k];
      });
      return { ukuran, ragu: ragu / n, terlihat: m };
    };
    const tidak = (satu) => ({ ukuran: P.map(() => 0), ragu: 1, terlihat: m, satu });
    if (!K) return { ukuran: z.map((v) => { const e = T.m.map((q) => Math.abs(v - q)); return e.indexOf(Math.min(...e)); }), ragu: 0, terlihat: m };
    if (n < 15) return K < 2 ? { ukuran: P.map(() => 0), ragu: 0, terlihat: m } : bagikan(terbaik(Q, M, harap(semua)), semua);
    if (m > K) {
      // Ukuran yang tampak lebih banyak daripada yang ditulis: yang berdekatan digabung, tapi pipa yang besarnya jelas berbeda tidak.
      const G = T.m.map((v, k) => [k]), lebar = (a, b) => T.m[b[b.length - 1]] - T.m[a[0]];
      while (G.length > K) { let i = 0; for (let k = 1; k < G.length - 1; k++) if (lebar(G[k], G[k + 1]) < lebar(G[i], G[i + 1])) i = k; if (lebar(G[i], G[i + 1]) > BEDA) break; G.splice(i, 2, G[i].concat(G[i + 1])); }
      const isi = T.m.map(() => 0), kel = z.map((v) => { const e = T.m.map((q) => Math.abs(v - q)), k = e.indexOf(Math.min(...e)); isi[k]++; return k; });
      if (G.length === K && K > 1) {
        const h = bagikan(terbaik(Q, M, harap(semua)), semua);      // dipakai kalau tidak mencampur ukuran yang jelas berbeda
        const campur = semua.some((s) => { const L = T.m.filter((v, k) => kel.filter((q, i) => q === k && h.ukuran[i] === s).length > 0.5 * isi[k]); return L.length > 1 && L[L.length - 1] - L[0] > BEDA; });
        if (!campur) return h;
      }
      // Kalau masih kelebihan, yang diberi nama adalah kelompok yang paling menonjol (pipanya besar dan banyak, jadi di depan).
      const nilai = G.map((g) => z.reduce((s, v, i) => (g.includes(kel[i]) ? s + P[i].d ** 3 : s), 0)), pakai = G.map((g, k) => k).sort((a, b) => nilai[b] - nilai[a]).slice(0, K).sort((a, b) => a - b);
      return { ukuran: kel.map((k) => pakai.findIndex((g) => G[g].includes(k))), ragu: 0, terlihat: m };
    }
    if (K < 2) return { ukuran: P.map(() => 0), ragu: 0, terlihat: m };
    // Yang ditulis lebih banyak daripada yang tampak: pipa yang sama besar tidak dibelah supaya semua ukuran terisi.
    // Kecuali di foto miring, yang ukurannya memang sulit terpisah: tulisan pengguna dipercaya asal pembagiannya bersih.
    if (m < K && miring) {
      const h = bagikan(terbaik(Q, M, harap(semua)), semua);
      if (h.ragu <= 0.05 && semua.every((k) => h.ukuran.filter((u) => u === k).length >= 0.1 * n)) return { ...h, terlihat: K };
    }
    if (m === 1) return tidak(T.sg > 0.065 ? 'kabur' : 'sama');
    // kelompok yang tampak dipakai apa adanya; namanya dari ukuran yang perbandingannya paling pas
    let pilih = semua, nilai = Infinity; const coba = (A, i) => {
      if (A.length === m) { const s = harap(A).reduce((x, g, k) => x + (T.m[k + 1] - T.m[k] - g) ** 2, 0); if (s < nilai) { nilai = s; pilih = A; } return; }
      for (let k = i; k <= K - m + A.length; k++) coba([...A, k], k + 1);
    };
    coba([], 0); const h = bagikan({ m: T.m, sg: T.sg, b: M.b, c: M.c }, pilih);
    return h.ragu > 0.4 ? tidak('kabur') : h;
  }

  const api = { bagi, baca, tulis, luar };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.PipaUkuran = api;
})(typeof self !== 'undefined' ? self : this);
