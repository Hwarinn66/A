/* app.js: antarmuka Hitung pipa. Semua pemrosesan di perangkat, tidak ada permintaan jaringan. */
(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const el = {
    empty: $('#empty'), stage: $('#stage'), cv: $('#cv'), cvNo: $('#cvNo'), belah: $('#belah'), btnBanding: $('#btnBanding'), busy: $('#busy'),
    inCam: $('#inCam'), inGal: $('#inGal'), btnCam: $('#btnCam'), btnGal: $('#btnGal'), btnNew: $('#btnNew'),
    panel: $('#panel'), colorBox: $('#colorBox'), chips: $('#chips'), swatches: $('#swatches'),
    tools: Array.from(document.querySelectorAll('.tool[data-tool]')), btnMask: $('#btnMask'), hint: $('#hint'),
    btnUndo: $('#btnUndo'), btnClearArea: $('#btnClearArea'), btnZoomIn: $('#btnZoomIn'), btnZoomOut: $('#btnZoomOut'),
    btnRun: $('#btnRun'), msg: $('#msg'), count: $('#count'), detail: $('#detail'),
    note: $('#note'), btnSave: $('#btnSave'), btnPng: $('#btnPng'),
    autoSize: $('#autoSize'), sizeBox: $('#sizeBox'), size: $('#size'), sizeOut: $('#sizeOut'),
    sens: $('#sens'), sensOut: $('#sensOut'), res: $('#res'),
    hist: $('#hist'), histList: $('#histList'), btnCsv: $('#btnCsv'), btnClear: $('#btnClear'),
    mlStatus: $('#mlStatus'),
    toolsBox: $('.tools'), mlAdv: $('#mlAdv'), methodBox: $('#methodBox'),
    methods: Array.from(document.querySelectorAll('input[name="method"]')), mlTiles: $('#mlTiles'), mlDev: $('#mlDev'), autoSizeRow: $('#autoSizeRow'),
    inVid: $('#inVid'), inVidCam: $('#inVidCam'), btnVid: $('#btnVid'), btnVidCam: $('#btnVidCam'), btnVid2: $('#btnVid2'), btnBatal: $('#btnBatal'),
    tally: $('#tally'), hintRow: $('#hintRow'), vidBox: $('#vidBox'), vidOpen: $('#vidOpen'), vidWrap: $('#vidWrap'), vidEl: $('#vidEl'), vidCv: $('#vidCv'), vidN: $('#vidN'),
    btnMp4: $('#btnMp4'), vidMsg: $('#vidMsg'), vidProses: $('#vidProses'), vidMaju: $('#vidMaju'), vidStop: $('#vidStop'),
    tilesRow: $('#tilesRow'), resRow: $('#resRow'),
    ukuranBar: $('#ukuranBar'), ukuranTuju: $('#ukuranTuju'), btnHapusTampil: $('#btnHapusTampil'), ukuranBox: $('#ukuranBox'), inci: $('#inci'), btnUkur: $('#btnUkur')
  };

  const COLOR_KEY = 'hitung-pipa-warna';
  // pilihan warna terakhir diingat (tumpukan di gudang biasanya warnanya itu-itu saja)
  function savedColor() {
    try {
      const v = JSON.parse(localStorage.getItem(COLOR_KEY)) || {};
      const ids = (v.presets || []).filter((k) => PipaDetector.PRESETS[k]);
      return { mode: ['preset', 'auto'].indexOf(v.mode) >= 0 ? v.mode : 'auto', presets: ids };
    } catch (e) { return { mode: 'auto', presets: [] }; }
  }
  function saveColor() {
    try { localStorage.setItem(COLOR_KEY, JSON.stringify({ mode: st.colorMode === 'samples' ? 'preset' : st.colorMode, presets: st.presets })); } catch (e) { /* abaikan */ }
  }
  const color0 = savedColor();

  const st = {
    // 'ml' = model ML, menghitung pipa berpelindung dan polos sekaligus. 'warna' = cadangan yang hanya mengenali
    // pelindung; sengaja tidak diingat, supaya pipa polos tidak terlewat pada foto berikutnya
    method: 'ml',
    src: null, srcUrl: null, work: null, w: 0, h: 0,
    colorMode: color0.mode, presets: color0.presets, samples: [],
    roi: null, tool: null,
    auto: [], removed: new Set(), added: [], radius: null, counted: false,
    showMask: false, maskCanvas: null, busy: false,
    undo: [], z: { s: 1, tx: 0, ty: 0 },
    banding: false, garis: 0.5,   // sebelum / sesudah: foto dibelah di garis (0..1 dari lebar bingkai)
    inci: [], warna: 0, tulis: '', lihat: null, tuju: 0, bagian: 0,   // pipa campuran: ukuran yang ditulis, ukuran yang ditampilkan (null = semua), tujuan Ubah ukuran, penanda perubahan
    noKecil: 0,                   // banyaknya nomor yang belum ditampilkan karena terlalu kecil di layar
    vid: null                     // hitung dari video: { v, R (hasil), titik, batal }
  };

  const HINTS = {
    area: 'Seret di foto untuk membuat kotak area hitung.',
    areaEdit: 'Geser kotak dari bagian dalamnya. Tarik sudut atau sisinya untuk mengubah ukuran.',
    add: 'Ketuk di foto tempat pipa yang terlewat.',
    del: 'Ketuk satu pipa untuk menghapusnya, atau lingkari banyak pipa sekaligus.',
    delBesar: 'Ketuk satu pipa, atau lingkari banyak pipa sekaligus. Geser foto dengan dua jari.',
    ukur: 'Pilih ukuran yang benar, lalu ketuk pipanya atau lingkari banyak pipa sekaligus.',
    pick: 'Ketuk satu pelindung pipa di foto untuk mengambil warnanya. Bisa lebih dari satu warna.',
    preset: 'Ketuk warna pelindung yang ada di tumpukan. Boleh lebih dari satu.',
    vid: 'Ada blok lain di sebelahnya? Ketuk satu pipa di blok yang mau dihitung.',
    banding: 'Geser garisnya. Kiri foto asli, kanan hasil hitungan. Perbesar untuk memeriksa satu pipa.',
    nomor: 'Perbesar foto untuk melihat nomor pipa yang kecil.',
    vidPilih: 'Blok dipilih. Ketuk pipa lain untuk mengganti.',
    vidArea: 'Seret di peta untuk membuat kotak. Hanya pipa di dalam kotak yang dihitung.'
  };

  /* ---------- foto ---------- */

  async function loadFile(file) {
    if (!file) return;
    hideMsg();
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    try { await img.decode(); }
    catch (e) {
      URL.revokeObjectURL(url);
      showMsg('Foto tidak bisa dibuka. Ambil ulang dengan kamera, atau pilih foto berformat JPG atau PNG.');
      return;
    }
    tutupVideo();
    if (st.srcUrl) URL.revokeObjectURL(st.srcUrl);
    st.src = img; st.srcUrl = url;
    st.tool = null;
    resetResults(true);
    setZoom(1, 0, 0);
    buildWork();
    el.empty.hidden = true; el.stage.hidden = false; el.panel.hidden = false;
    refreshUI(); render();
    if (usesML()) prepareML().catch(() => {});
    el.stage.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function buildWork() {
    const sw = st.src.naturalWidth || st.src.width, sh = st.src.naturalHeight || st.src.height;
    const W = st.vid ? sw : Math.min(+el.res.value, sw);      // peta dari video dipakai apa adanya
    const s = W / sw;
    const c = document.createElement('canvas');
    c.width = W; c.height = Math.round(sh * s);
    c.getContext('2d', { willReadFrequently: true }).drawImage(st.src, 0, 0, c.width, c.height);
    st.work = c; st.w = c.width; st.h = c.height;
    el.cv.width = st.w; el.cv.height = st.h;
    st.maskCanvas = null;
  }

  function resetResults(full) {
    st.auto = []; st.removed = new Set(); st.added = []; st.radius = null; st.counted = false; st.undo = []; st.banding = false; st.lihat = null;
    if (full) { st.inci = []; st.warna = 0; st.tulis = ''; el.inci.value = ''; st.recountOnColor = false; st.samples = []; st.roi = null; st.showMask = false; el.btnMask.setAttribute('aria-pressed', 'false'); }
    updateTally();
  }

  /* ---------- gambar ---------- */

  /* Pipa campuran: tiap pipa punya u = urutan ukurannya di st.inci. Kalau pengguna tidak menulis ukuran, pipanya dikelompokkan
     sendiri menurut besarnya hanya untuk membedakan warna; st.warna = banyak kelompoknya. Warna lingkaran mengikuti ukuran itu.
     Merah tidak dipakai karena berarti akan dihapus. */
  const WARNA = ['#2BE37A', '#FFB020', '#45A6FF', '#FF6AD5', '#F7F052', '#22E0E0', '#B69CFF', '#FFFFFF'];
  const campur = () => st.inci.length > 0 && !st.vid && usesML();
  const tampak = (c) => st.lihat == null || c.u === st.lihat;
  const warnaUkuran = (k) => !st.warna && k === st.inci.length ? '#D5DADE' : WARNA[k % WARNA.length];      // abu-abu = Lainnya: besarnya tidak cocok dengan yang ditulis
  const warnaPipa = (c, biasa) => (campur() || (st.warna > 1 && !st.vid && usesML())) && c.u != null ? warnaUkuran(c.u) : biasa;

  function lukisFoto() {
    const ctx = el.cv.getContext('2d');
    ctx.drawImage(st.work, 0, 0);
    lukisTanda(ctx);
  }
  function render() {
    if (!st.work) return;
    lukisFoto();
    lukisNomor();
  }

  // area hitung dan lingkaran pipa, dalam koordinat st.work
  function lukisTanda(ctx) {
    if (st.showMask && !usesML()) {
      const mc = getMaskCanvas();
      if (mc) ctx.drawImage(mc, 0, 0);
    }

    const z = st.z.s;
    const roi = st.roi;
    if (roi) {
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,.5)';
      ctx.beginPath();
      ctx.rect(0, 0, st.w, st.h);
      ctx.rect(roi.x, roi.y, roi.w, roi.h);
      ctx.fill('evenodd');
      const lwr = Math.max(2, st.w / 260) / z;
      ctx.setLineDash([lwr * 3.5, lwr * 2]);
      ctx.lineWidth = lwr;
      ctx.strokeStyle = '#F5B800';
      ctx.strokeRect(roi.x, roi.y, roi.w, roi.h);
      if (st.tool === 'area') {                  // pegangan di sudut untuk mengubah ukuran
        ctx.setLineDash([]);
        const hs = cssToCanvas(16);
        ctx.fillStyle = '#F5B800'; ctx.strokeStyle = '#1B1E21'; ctx.lineWidth = cssToCanvas(2);
        [[roi.x, roi.y], [roi.x + roi.w, roi.y], [roi.x, roi.y + roi.h], [roi.x + roi.w, roi.y + roi.h]].forEach(([x, y]) => {
          ctx.fillRect(x - hs / 2, y - hs / 2, hs, hs); ctx.strokeRect(x - hs / 2, y - hs / 2, hs, hs);
        });
      }
      ctx.restore();
    }

    let lw = Math.max(2, st.w / 330);
    if (!st.vid && st.radius) lw = Math.min(lw, Math.max(1, st.radius * 0.2));   // pipa kecil: garis tipis supaya nomornya terbaca
    lw = Math.max(st.vid ? 1 : 0.5, lw / Math.sqrt(z));
    ctx.lineWidth = lw;
    ctx.strokeStyle = '#2BE37A';
    st.auto.forEach((c, i) => {
      if (st.removed.has(i) || !tampak(c)) return;
      ctx.strokeStyle = laso && laso.auto.has(i) ? laso.warna : warnaPipa(c, '#2BE37A');
      ctx.setLineDash(c.fill ? [lw * 2.5, lw * 1.5] : []);   // putus-putus = pipa yang masuk ke dalam
      ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.stroke();
    });
    ctx.setLineDash([]);
    if (st.vid) nomorPeta(ctx, z);
    st.added.forEach((c, i) => {
      if (!tampak(c)) return;
      ctx.strokeStyle = laso && laso.added.has(i) ? laso.warna : warnaPipa(c, '#3AA0FF');
      ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.stroke();
    });
    if (laso) lukisLaso(ctx);
  }

  /* ---------- nomor pipa di foto ---------- */

  /* Urutan dibaca per baris, dari atas ke bawah lalu kiri ke kanan. Nomor selalu rapat dari 1, jadi
     nomor terbesar = jumlah pipa, juga setelah ada yang ditambah atau dihapus. Jarak diukur terhadap
     jari-jari pipa di sekitarnya, supaya tumpukan dengan ukuran bercampur tetap terbaca per baris. */
  function urutNomor(P) {
    const id = P.map((_, i) => i).sort((a, b) => P[a].y - P[b].y), sisa = new Set(id), baris = [];
    for (const a of id) {
      if (!sisa.has(a)) continue;
      const row = [a]; sisa.delete(a);
      for (const dir of [1, -1]) {                 // ikuti tetangga ke kanan lalu ke kiri: baris yang agak miring tetap satu baris
        for (let c = a; ;) {
          let b = -1, bd = Infinity;
          for (const k of sisa) {
            const r = (P[c].r + P[k].r) / 2, dx = (P[k].x - P[c].x) * dir / r, dy = Math.abs(P[k].y - P[c].y) / r;
            if (dx > 0.7 && dx < 3.8 && dy < 0.75 && dx + 2 * dy < bd) { bd = dx + 2 * dy; b = k; }
          }
          if (b < 0) break;
          row.push(b); sisa.delete(b); c = b;
        }
      }
      row.sort((p, q) => P[p].x - P[q].x);
      const m = P[row.map((i) => i).sort((p, q) => P[p].y - P[q].y)[row.length >> 1]];
      baris.push({ row, y: m.y, r: m.r });
    }
    baris.sort((p, q) => p.y - q.y);
    const out = [];
    while (baris.length) {                         // baris yang terputus celah: potongan setinggi yang sama dibaca dari kiri
      const p = baris[0]; let n = 1;
      while (n < baris.length && baris[n].y - p.y < 0.6 * Math.min(p.r, baris[n].r)) n++;
      baris.splice(0, n).sort((a, b) => P[a.row[0]].x - P[b.row[0]].x).forEach((q) => out.push(...q.row));
    }
    return out;
  }

  let nomor = null;                                // hasil terakhir, dihitung ulang hanya bila pipanya berubah
  function daftarNomor() {
    const kunci = st.lihat + '|' + st.bagian + '|' + [...st.removed].join() + '|' + st.added.map((c) => c.x + ',' + c.y).join();
    if (!nomor || nomor.auto !== st.auto || nomor.kunci !== kunci) {
      const P = sisaPipa().filter(tampak);
      nomor = { auto: st.auto, kunci, L: urutNomor(P).map((i, n) => ({ x: P[i].x, y: P[i].y, r: P[i].r, no: String(n + 1) })) };
    }
    return nomor.L;
  }

  // besar huruf supaya nomor muat di dalam pipa berjari-jari r
  const hurufNomor = (r, digit) => Math.min(r, 2.7 * r / digit);
  function tulisNomor(ctx, L, k, dx, dy, W, H, min, maks) {
    let kecil = 0;
    ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,0,0,.85)';
    for (const c of L) {
      const x = c.x * k + dx, y = c.y * k + dy, r = c.r * k, fs = Math.min(maks, hurufNomor(r, c.no.length));
      if (fs < min) { kecil++; continue; }
      if (x < -r || y < -r || x > W + r || y > H + r) continue;
      ctx.font = '700 ' + fs.toFixed(1) + 'px system-ui, sans-serif'; ctx.lineWidth = fs / 4.5;
      ctx.strokeText(c.no, x, y); ctx.fillText(c.no, x, y);
    }
    ctx.restore();
    return kecil;
  }

  /* Di layar, nomor digambar di kanvas terpisah seukuran layar, bukan di foto 800 px,
     supaya tetap tajam saat foto diperbesar. Yang terlalu kecil untuk dibaca muncul setelah diperbesar. */
  const HURUF_MIN = 5.5;                           // px CSS
  function lukisNomor() {
    const cv = el.cvNo, W = el.stage.clientWidth, H = el.cv.offsetHeight, belah = st.banding;
    const ada = (belah || !st.vid) && st.counted && total() > 0 && W > 0 && H > 0;
    cv.hidden = !ada; el.belah.hidden = !(ada && belah); st.noKecil = 0;
    if (ada) {
      const d = Math.min(3, window.devicePixelRatio || 1), w = Math.round(W * d), h = Math.round(H * d), k = W / st.w * st.z.s, x = belah ? st.garis * W : 0;
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      cv.style.width = W + 'px'; cv.style.height = H + 'px';
      const ctx = cv.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h); ctx.setTransform(d, 0, 0, d, 0, 0);
      ctx.save();
      if (belah) {                                 // foto asli di seluruh bingkai, lalu hasil hitungan hanya di kanan garis
        const q = (st.src.naturalWidth || st.src.width) / st.w / k;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(st.src, -st.z.tx * q, -st.z.ty * q, W * q, H * q, 0, 0, W, H);
        ctx.beginPath(); ctx.rect(x, 0, W - x, H); ctx.clip();
        ctx.save(); ctx.translate(st.z.tx, st.z.ty); ctx.scale(k, k); lukisTanda(ctx); ctx.restore();
        el.belah.style.left = x + 'px'; el.belah.style.height = H + 'px'; el.belah.setAttribute('aria-valuenow', String(Math.round(st.garis * 100)));
      }
      if (!st.vid) st.noKecil = tulisNomor(ctx, daftarNomor(), k, st.z.tx, st.z.ty, W, H, HURUF_MIN, 26);
      ctx.restore();
    }
    petunjukNomor();
  }

  /* ---------- sebelum / sesudah ---------- */

  function geserGaris(f) { st.garis = Math.min(1, Math.max(0, f)); lukisNomor(); }
  el.btnBanding.addEventListener('click', () => {
    st.banding = !st.banding; st.garis = 0.5; if (st.banding) st.tool = null;
    refreshUI(); render();
  });
  el.belah.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    const geser = el.belah.getBoundingClientRect().left + el.belah.offsetWidth / 2 - ev.clientX;      // garis tidak melompat ke jari
    const ikut = (e) => { if (e.pointerId !== ev.pointerId) return; const r = el.stage.getBoundingClientRect(); geserGaris((e.clientX + geser - r.left - el.stage.clientLeft) / el.stage.clientWidth); };
    const lepas = (e) => {
      if (e.pointerId !== ev.pointerId) return;
      el.belah.removeEventListener('pointermove', ikut); el.belah.removeEventListener('pointerup', lepas); el.belah.removeEventListener('pointercancel', lepas);
    };
    try { el.belah.setPointerCapture(ev.pointerId); } catch (e) { /* abaikan */ }
    el.belah.addEventListener('pointermove', ikut); el.belah.addEventListener('pointerup', lepas); el.belah.addEventListener('pointercancel', lepas);
  });
  el.belah.addEventListener('keydown', (ev) => {
    const d = { ArrowLeft: -0.05, ArrowRight: 0.05 }[ev.key]; if (!d) return;
    ev.preventDefault(); geserGaris(st.garis + d);
  });

  // petunjuk memperbesar hanya mengisi tempat yang kosong, tidak menimpa petunjuk alat yang sedang dipakai
  function petunjukNomor() {
    if (el.hint.textContent && el.hint.textContent !== HINTS.nomor) return;
    el.hint.textContent = st.noKecil ? HINTS.nomor : '';
    el.hintRow.hidden = !el.hint.textContent && el.btnUndo.hidden && el.btnClearArea.hidden;
  }

  /* Foto untuk diunduh: diambil dari foto asli, cukup besar supaya nomor pipa kecil terbaca. */
  function fotoBernomor() {
    const L = daftarNomor(), asli = (st.src.naturalWidth || st.w) / st.w;
    const f = L.map((c) => hurufNomor(c.r, c.no.length)).sort((a, b) => a - b), kecil = f.length ? f[Math.floor(f.length * 0.1)] : 20;
    const k = Math.min(Math.max(asli, 2), Math.max(Math.min(asli, 2), 15 / kecil), Math.sqrt(12e6 / (st.w * st.h)));   // paling besar 12 megapiksel
    const c = document.createElement('canvas'); c.width = Math.round(st.w * k); c.height = Math.round(st.h * k);
    const x = c.getContext('2d'), tool = st.tool, z = st.z;
    x.drawImage(st.src, 0, 0, c.width, c.height);
    st.tool = null; st.z = { s: 1, tx: 0, ty: 0 };
    x.save(); x.scale(k, k); lukisTanda(x); x.restore();
    st.tool = tool; st.z = z;
    tulisNomor(x, L, k, 0, 0, c.width, c.height, 0, Infinity);
    return c;
  }

  // nomor pipa di peta video, dan tanda blok yang dipilih di frame pertama
  function nomorPeta(ctx, z) {
    const t = st.vid.titik;
    if (!st.vid.R && t) {
      const r = cssToCanvas(16); ctx.save(); ctx.lineWidth = cssToCanvas(4); ctx.strokeStyle = '#1B1E21';
      for (const c of ['#1B1E21', '#F5B800']) { ctx.strokeStyle = c; ctx.beginPath(); ctx.arc(t.x * st.w, t.y * st.h, r, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = cssToCanvas(2); }
      ctx.restore();
    }
    if (!st.vid.R) return;
    ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,0,0,.85)';
    st.auto.forEach((c, i) => {
      if (st.removed.has(i)) return;
      const fs = c.r * 0.72 / Math.pow(z, 0.35); ctx.font = '700 ' + fs + 'px system-ui, sans-serif'; ctx.lineWidth = fs / 4.5;
      ctx.strokeText(c.no, c.x, c.y); ctx.fillText(c.no, c.x, c.y);
    });
    ctx.restore();
  }

  function getMaskCanvas() {
    if (st.maskCanvas && st.maskCanvas.key === maskKey()) return st.maskCanvas;
    const id = st.work.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, st.w, st.h);
    const m = PipaDetector.colorMask(id, detectOptions());
    const c = document.createElement('canvas');
    c.width = st.w; c.height = st.h;
    const cx = c.getContext('2d'), out = cx.createImageData(st.w, st.h);
    for (let i = 0, p = 0; i < m.length; i++, p += 4) {
      if (m[i]) { out.data[p] = 255; out.data[p + 1] = 0; out.data[p + 2] = 170; out.data[p + 3] = 140; }
    }
    cx.putImageData(out, 0, 0);
    c.key = maskKey();
    st.maskCanvas = c;
    return c;
  }
  function maskKey() {
    return st.colorMode + '|' + st.presets.join(',') + '|' + st.samples.map(s => s.h.toFixed(0) + s.s.toFixed(2)).join(',') +
      '|' + st.w + '|' + (st.colorMode === 'preset' && st.roi ? [st.roi.x, st.roi.y, st.roi.w, st.roi.h].map(Math.round).join(',') : '');
  }

  /* ---------- hitung ---------- */

  function detectOptions() {
    return {
      colorMode: st.colorMode,
      presets: st.presets,
      samples: st.samples,
      roi: st.roi,
      radius: el.autoSize.checked ? null : (+el.size.value / 100) * st.w,
      sens: +el.sens.value / 100
    };
  }

  async function run() {
    if (!st.work || st.busy) return;
    if (st.vid) return runVideo();
    if (usesML()) return runML();
    if (st.colorMode === 'samples' && !st.samples.length) {
      showMsg('Ketuk satu pelindung di foto dulu untuk mengambil warnanya, atau pilih warna Otomatis.');
      return;
    }
    if (st.colorMode === 'preset' && !st.presets.length) {
      showMsg('Pilih dulu warna pelindung yang ada di tumpukan (boleh lebih dari satu), atau pakai Otomatis.');
      return;
    }
    hideMsg(); setBusy(true);
    await new Promise((r) => setTimeout(r, 60));
    try {
      const id = st.work.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, st.w, st.h);
      const res = PipaDetector.detect(id, detectOptions());
      if (res.error) {
        showMsg('Ukuran pipa tidak terdeteksi. Buka Pengaturan lanjutan, matikan ukuran otomatis, dan atur ukuran pipa.');
      } else {
        st.auto = res.circles; st.removed = new Set(); st.added = []; st.undo = [];
        st.radius = res.radius; st.counted = true;
        // koreksi warna cahaya (sore, lampu kuning/putih) diberi tahu supaya hasilnya bisa dipahami
        const L = res.light;
        const lk = L ? Math.max(Math.abs(L.lr || 0), Math.abs(L.lb || 0)) : 0;
        st.lightFixed = lk >= 0.55 ? 'kuat' : lk >= 0.15 ? 'ya' : false;
        const sug = st.colorMode === 'preset' && res.presetCheck;
        if (sug && sug.suggest) {
          const P = PipaDetector.PRESETS, nm = (k) => P[k].nama.replace('\u200B', '');
          showMsg('Warna pelindung di foto ini tampaknya ' + nm(sug.suggest) + ', bukan ' +
            st.presets.map(nm).join(' / ') + '. Ketuk ' + nm(sug.suggest) + ' supaya hitungannya benar.');
        } else if (!res.circles.length) {
          showMsg(st.colorMode === 'preset'
            ? 'Tidak ada pipa yang terdeteksi. Pastikan warna yang dipilih sesuai, naikkan sensitivitas, atau ambil warna dari foto.'
            : 'Tidak ada pipa yang terdeteksi. Coba naikkan sensitivitas atau pilih warna pelindung dari foto.');
        }
      }
    } catch (e) {
      showMsg('Perhitungan gagal. Coba turunkan ketelitian foto di Pengaturan lanjutan.');
    }
    setBusy(false); updateTally(); refreshUI(); render();
  }

  function setBusy(b) {
    st.busy = b;
    el.busy.classList.toggle('on', b);
    el.btnRun.disabled = b;
    el.btnRun.textContent = b ? 'Menghitung' : (st.counted ? 'Hitung ulang' : 'Hitung pipa');
  }

  /* ---------- model machine learning di HP: pipa berpelindung dan polos sekaligus ---------- */

  function usesML() { return !!st.vid || st.method === 'ml'; }

  // sensitivitas 0..100% -> ambang keyakinan model. 50% = 0,40: pada foto uji yang tidak ikut
  // dilatih, ambang 0,35-0,45 memberi hitungan paling dekat dengan jumlah sebenarnya.
  function mlConf() { return Math.max(0.05, 0.8 * (1 - +el.sens.value / 100)); }

  function mlErrorText(e) {
    const c = e && e.code;
    if (c === 'missing') return 'Model belum dipasang. Taruh berkas pipa.onnx di folder model (lihat model/README.md), lalu buka ulang halaman ini. Untuk pipa berpelindung, sementara itu bisa pakai Cara hitung: Warna pelindung di Pengaturan lanjutan.';
    if (c === 'offline') return 'Model belum tersimpan di HP ini dan tidak ada sinyal. Buka halaman ini sekali dengan sinyal supaya model ikut tersimpan.';
    if (c === 'session' || c === 'runtime') return 'Model tidak bisa dijalankan di HP ini. Coba pilih Prosesor: CPU HP saja di Pengaturan lanjutan.';
    return 'Perhitungan gagal. Coba pakai potongan foto Utuh atau Prosesor: CPU HP saja di Pengaturan lanjutan.';
  }

  function mlShortError(e) {
    const c = e && e.code;
    if (c === 'missing') return 'Model belum dipasang di situs ini.';
    if (c === 'offline') return 'Model belum tersimpan di HP ini. Perlu sinyal sekali untuk mengunduhnya.';
    if (c === 'session' || c === 'runtime') return 'Model tidak bisa dijalankan di HP ini.';
    return 'Model gagal dimuat.';
  }

  function setMlStatus(text, kind) {
    el.mlStatus.textContent = text;
    el.mlStatus.className = 'mlstatus' + (kind ? ' ' + kind : '');
    el.mlStatus.hidden = !text || !usesML();
  }

  // muat model di latar belakang begitu foto dibuka, supaya Hitung pipa langsung jalan
  let mlPrep = null;
  function prepareML() {
    const dev = el.mlDev.value;
    if (PipaML.loaded && PipaML.info.want === dev) { mlReady(); return Promise.resolve(PipaML.info); }
    if (mlPrep && mlPrep.dev === dev) return mlPrep.p;
    setMlStatus('Menyiapkan model');
    const mulai = performance.now(), p = PipaML.load({
      device: dev,
      onProgress: (f) => { if (performance.now() - mulai > 800) setMlStatus('Mengunduh model ' + Math.round(f * 100) + '%'); }      // hanya tampil kalau unduhannya terasa
    }).then((i) => { mlReady(); return i; }, (e) => { setMlStatus(mlShortError(e), 'bad'); throw e; })
      .finally(() => { if (mlPrep && mlPrep.p === p) mlPrep = null; });
    mlPrep = { dev, p };
    return p;
  }
  function mlReady() { setMlStatus('Model siap', 'ok'); }

  async function runML() {
    hideMsg(); setBusy(true);
    try {
      if (!PipaML.loaded || PipaML.info.want !== el.mlDev.value) {
        el.btnRun.textContent = 'Memuat model';
        await prepareML();
      }
      const k = st.src.naturalWidth / st.w;            // koordinat tampilan -> piksel foto asli
      const roi = st.roi ? { x: st.roi.x * k, y: st.roi.y * k, w: st.roi.w * k, h: st.roi.h * k } : null;
      const tiles = +el.mlTiles.value;
      el.btnRun.textContent = 'Menghitung';
      const res = await PipaML.detect(st.src, {
        conf: mlConf(), iou: 0.5, tiles, roi,
        onTile: (i, n) => { if (n > 1) el.btnRun.textContent = 'Menghitung ' + i + '/' + n; }
      });
      const A = roi || { x: 0, y: 0, w: st.src.naturalWidth, h: st.src.naturalHeight };
      st.auto = res.boxes.map((b) => {
        const w = b.x2 - b.x1, h = b.y2 - b.y1, d = Math.max(w, h), t = d * 0.06;
        const px = b.x1 < A.x + t || b.x2 > A.x + A.w - t, py = b.y1 < A.y + t || b.y2 > A.y + A.h - t;      // terpotong tepi kiri/kanan, atas/bawah
        return {
          x: (b.x1 + b.x2) / 2 / k, y: (b.y1 + b.y2) / 2 / k, r: (w + h) / 4 / k, score: b.score,
          d: d / k,                                  // sisi panjang: ujung pipa yang difoto miring jadi lonjong, tapi tingginya tetap
          tepi: (px && py) || (px && w < 0.3 * h) || (py && h < 0.3 * w)      // tinggal sepotong: ukuran aslinya tidak terlihat
        };
      });
      st.removed = new Set(); st.added = []; st.undo = [];
      const rs = st.auto.map((c) => c.r).sort((a, b) => a - b);
      st.radius = rs.length ? rs[rs.length >> 1] : null;
      st.counted = true;
      if (!st.auto.length) {
        showMsg('Tidak ada pipa yang terdeteksi. Coba naikkan sensitivitas, atau foto lebih dekat.');
      } else bagiUkuran();
    } catch (e) {
      showMsg(mlErrorText(e));
    }
    setBusy(false); updateTally(); refreshUI(); render();
  }

  /* ---------- pipa campuran: dibagi menurut ukuran yang ditulis pengguna ---------- */

  const sisaPipa = () => st.auto.filter((c, i) => !st.removed.has(i)).concat(st.added);
  const namaUkuran = (k) => k === st.inci.length ? 'Lainnya' : PipaUkuran.tulis(st.inci[k]) + ' inci';
  // urutannya sama dengan st.inci, ditambah satu untuk Lainnya kalau ada isinya
  function jumlahUkuran() { const n = st.inci.map(() => 0); if (campur()) sisaPipa().forEach((c) => { n[c.u] = (n[c.u] || 0) + 1; }); return n; }

  // dipanggil setelah menghitung, dan setiap kali tulisan ukurannya diganti (tanpa menghitung ulang)
  function bagiUkuran() {
    st.inci = PipaUkuran.baca(el.inci.value); st.warna = 0; st.tulis = st.inci.join(); st.lihat = null; st.tuju = 0; st.bagian++;
    if (st.tool === 'ukur') st.tool = null;
    st.undo = st.undo.filter((u) => u.t !== 'ukur');
    if (st.vid || !usesML() || !total()) return;
    const semua = st.auto.concat(st.added), utuh = semua.filter((c) => !c.tepi), pakai = utuh.length ? utuh : semua;
    const h = PipaUkuran.bagi(pakai.map((c) => ({ x: c.x, y: c.y, d: c.d || 2 * c.r })), st.inci);
    const K = st.inci.length, info = 'Di foto ini kelihatan ' + (h.terlihat > 3 ? 'sekitar ' : '') + h.terlihat + ' ukuran pipa';
    if (!K && h.terlihat < 2) return;
    if (!K) st.warna = h.terlihat;
    if (h.satu) {                                  // tidak bisa dibagi: lebih baik apa adanya daripada pembagian asal
      st.inci = [];
      showMsg(h.satu === 'sama' ? 'Pipa di foto ini kelihatan satu ukuran semua, jadi tidak dibagi. Tulis satu ukuran itu saja.' : 'Ukuran pipa di foto ini sulit dibedakan, jadi tidak dibagi. Coba foto lurus dari depan.');
      return;
    }
    pakai.forEach((c, i) => { c.u = h.ukuran[i] < 0 ? K : h.ukuran[i]; });
    // pipa yang tinggal sepotong di tepi foto mengikuti ukuran pipa di sebelahnya
    if (utuh.length) semua.filter((c) => c.tepi).forEach((c) => {
      const L = utuh.map((q) => [Math.hypot(q.x - c.x, q.y - c.y) - q.r, q.u, q.d]).filter((q) => q[2] > 0.85 * c.d).sort((a, b) => a[0] - b[0]).slice(0, 3).map((q) => q[1]);
      c.u = !L.length ? Math.max(K, st.warna) - 1 : L.length === 3 && L[1] === L[2] ? L[1] : L[0];
    });
    if (!K) return;
    const lain = jumlahUkuran()[K];
    if (lain) showMsg('Ada ' + lain + ' pipa yang besarnya tidak cocok dengan ukuran yang ditulis, jadi masuk Lainnya. Kalau itu tumpukan di belakang, ketuk Lainnya lalu hapus. Kalau bukan, tulis juga ukurannya.');
    else if (h.terlihat > K) showMsg(info + ', tapi yang ditulis baru ' + K + '. Tulis semua ukurannya supaya isi tiap ukuran benar-benar sama besar.');
    else if (h.terlihat < K && semua.length >= 15) showMsg(info + ', padahal yang ditulis ' + K + '. Tulis ' + h.terlihat + ' ukuran itu saja supaya namanya tidak tertukar.');
    else if (h.ragu > 0.08) showMsg('Beberapa pipa sulit dibedakan ukurannya di foto ini. Periksa warnanya, lalu betulkan dengan Ubah ukuran.');
  }
  let jedaInci = 0;
  function inciBerubah() {
    clearTimeout(jedaInci);
    if (!st.counted || st.busy || st.vid || !usesML() || PipaUkuran.baca(el.inci.value).join() === st.tulis) return;
    hideMsg(); bagiUkuran(); updateTally(); refreshUI(); render();
  }
  el.inci.addEventListener('input', () => { clearTimeout(jedaInci); jedaInci = setTimeout(inciBerubah, 700); });
  el.inci.addEventListener('change', inciBerubah);
  el.inci.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') el.inci.blur(); });

  function tombolUkuran(k, n, ditekan, klik) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'uk'; b.setAttribute('aria-pressed', String(ditekan));
    if (k != null) { const i = document.createElement('i'); i.style.background = warnaUkuran(k); b.append(i); }
    const s = document.createElement('span'); s.textContent = k == null ? 'Semua' : namaUkuran(k); b.append(s);
    if (n != null) { const j = document.createElement('b'); j.textContent = String(n); b.append(j); }
    b.addEventListener('click', klik); return b;
  }
  function tampilkanUkuran() {
    const ada = campur() && st.counted && total() > 0, n = ada ? jumlahUkuran() : [];
    el.btnHapusTampil.hidden = !ada || st.lihat == null || !n[st.lihat] || !(st.lihat === st.inci.length || st.tool === 'del');
    if (!el.btnHapusTampil.hidden) el.btnHapusTampil.textContent = 'Hapus ' + n[st.lihat] + ' pipa ini';
    el.ukuranBar.hidden = !ada; el.btnUkur.hidden = !ada || n.length < 2; el.ukuranTuju.hidden = !ada || st.tool !== 'ukur';
    el.ukuranBar.replaceChildren(...(!ada ? [] : [null, ...n.keys()].map((k) => tombolUkuran(k, k == null ? total() : n[k], st.lihat === k, () => {
      st.lihat = st.lihat === k ? null : k; if (st.inci.length > 1 && st.tuju === st.lihat) st.tuju = (st.tuju + 1) % st.inci.length;
      refreshUI(); render(); el.ukuranBar.children[k == null ? 0 : k + 1].focus({ preventScroll: true });
    }))));
    el.ukuranTuju.replaceChildren(...(el.ukuranTuju.hidden ? [] : [...st.inci.keys()].map((k) => tombolUkuran(k, null, st.tuju === k, () => {
      st.tuju = k; refreshUI(); el.ukuranTuju.children[k].focus({ preventScroll: true });
    }))));
  }
  function ubahUkuran(L) {
    L = L.filter((c) => c.u !== st.tuju); if (!L.length) return;
    st.undo.push({ t: 'ukur', L: L.map((c) => [c, c.u]) }); L.forEach((c) => { c.u = st.tuju; }); st.bagian++;
    updateTally(); refreshUI();
  }

  /* ---------- hitung dari video ---------- */

  async function loadVideo(file) {
    if (!file || st.busy) return;
    hideMsg(); setBusy(true); el.btnRun.textContent = 'Membuka video';
    let v;
    try { v = await VideoPipa.buka(file); }
    catch (e) {
      setBusy(false); updateTally();
      showMsg('Video tidak bisa dibuka di browser ini. Coba buka dengan Chrome versi terbaru, atau atur kamera HP ke format H.264 (bukan HEVC atau H.265).');
      el.panel.hidden = false; return;
    }
    tutupVideo();
    if (st.srcUrl) { URL.revokeObjectURL(st.srcUrl); st.srcUrl = null; }
    st.vid = { v, R: null, titik: null, batal: null, awal: VideoPipa.potret(v.el, 1100) };
    st.src = st.vid.awal; st.tool = null; resetResults(true); setZoom(1, 0, 0); buildWork();
    el.empty.hidden = true; el.stage.hidden = false; el.panel.hidden = false;
    setBusy(false); updateTally(); refreshUI(); render();
    prepareML().catch(() => {});
    el.stage.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function tutupVideo() {
    if (!st.vid) return;
    if (st.vid.batal) st.vid.batal.ya = true; if (st.vid.simpan) st.vid.simpan.ya = true; if (st.vid.R) st.vid.R.tutup();
    tutupPemutar(); el.vidEl.removeAttribute('src'); el.vidEl.load();
    st.vid.v.el.removeAttribute('src'); URL.revokeObjectURL(st.vid.v.url); st.vid = null;
  }

  function videoErrorText(e) {
    const c = e && e.code;
    if (c === 'pendek') return 'Videonya terlalu pendek. Rekam sedikitnya 2 detik sambil menggeser kamera pelan-pelan.';
    if (c === 'sedikit') return 'Pipa tidak cukup terlihat di video ini. Rekam lebih dekat dan lebih lurus ke ujung pipa, atau naikkan sensitivitas.';
    if (c === 'gerak') return 'Frame video tidak bisa disambung menjadi satu peta. Geser kamera lebih pelan, dan usahakan sebagian pipa yang sama tetap terlihat saat bergeser.';
    if (c === 'video') return 'Videonya berhenti terbaca di tengah jalan. Coba lagi, atau rekam ulang dengan durasi lebih pendek.';
    if (c === 'missing' || c === 'offline' || c === 'session' || c === 'runtime') return mlErrorText(e);
    return 'Perhitungan video gagal, kemungkinan memori HP tidak cukup. Tutup aplikasi lain, atau pakai video yang lebih pendek.';
  }

  async function runVideo() {
    const V = st.vid, batal = V.batal = { ya: false };
    hideMsg(); pesanVideo(''); tutupPemutar(); setBusy(true); el.btnBatal.hidden = false; el.vidOpen.disabled = el.btnMp4.disabled = true;
    let kunci = null;
    try { kunci = await navigator.wakeLock.request('screen'); } catch (e) { /* layar boleh padam, abaikan */ }
    try {
      if (!PipaML.loaded || PipaML.info.want !== el.mlDev.value) { el.btnRun.textContent = 'Memuat model'; await prepareML(); }
      const R = await VideoPipa.proses(V.v, {
        yakin: mlConf(), titik: V.titik, batal,
        onProgress: (t, f) => { el.btnRun.textContent = t + ' ' + Math.round(Math.min(1, f) * 100) + '%'; }
      });
      if (st.vid !== V) { R.tutup(); return; }
      if (V.R) V.R.tutup();
      V.R = R; st.src = R.peta; st.roi = null; st.tool = null; resetResults(false); setZoom(1, 0, 0); buildWork();
      st.auto = R.pipa.slice(); st.radius = R.pipa.length ? R.pipa[0].r : null;
      st.counted = true; el.vidEl.src = V.v.url;
      if (R.terpotong) showMsg('Videonya panjang, jadi hanya ' + Math.round(R.frames[R.frames.length - 1].t) + ' detik pertama yang dihitung. Untuk tumpukan besar, rekam beberapa video pendek.');
      else if (R.kamera < 0.8 * R.frames.length) showMsg('Sebagian video tidak bisa disambung ke peta (' + (R.frames.length - R.kamera) + ' dari ' + R.frames.length + ' potongan). Periksa apakah ada bagian tumpukan yang belum masuk.');
    } catch (e) {
      if (st.vid !== V) return;
      if (!e || e.code !== 'batal') showMsg(videoErrorText(e));
    } finally {
      if (kunci) kunci.release().catch(() => {});
      V.batal = null; el.btnBatal.hidden = true; el.vidOpen.disabled = el.btnMp4.disabled = false;
      if (st.vid === V || !st.vid) { setBusy(false); updateTally(); refreshUI(); render(); }
    }
  }

  // kotak area di peta video cukup menyaring pipa, tidak perlu menghitung ulang
  function saringArea() {
    const r = st.roi, R = st.vid.R; if (!R) return;
    st.auto = R.pipa.filter((c) => !r || (c.x >= r.x && c.x <= r.x + r.w && c.y >= r.y && c.y <= r.y + r.h));
    st.removed = new Set(); st.undo = st.undo.filter((u) => u.t === 'add');
    updateTally(); refreshUI(); render(); gambarPemutar();
  }

  function ketukBlok(p) { st.vid.titik = { x: p.x / st.w, y: p.y / st.h }; refreshUI(); render(); }

  /* ---------- pemutar video dengan kotak bernomor, dan menyimpannya ---------- */

  // pipa yang masih dihitung, termasuk yang ditambah tangan di peta
  function daftarPipa() { return st.auto.filter((c, i) => !st.removed.has(i)).map((c) => ({ id: c.id })).concat(st.added.map((c) => ({ x: Math.round(c.x), y: Math.round(c.y) }))); }
  let adegan = null;
  function adeganVideo() {
    const R = st.vid.R, D = daftarPipa(), k = JSON.stringify(D);
    if (!adegan || adegan.R !== R || adegan.k !== k) adegan = { R, k, s: Putar.adegan(R, D) };
    return adegan.s;
  }
  function gambarPemutar(t) {
    const V = st.vid, v = el.vidEl; if (el.vidWrap.hidden || !V || !V.R || V.simpan || !v.videoWidth || v.readyState < 2) return;
    ukurKanvas(v.videoWidth, v.videoHeight);
    el.vidN.textContent = adeganVideo().gambar(el.vidCv.getContext('2d'), el.vidCv.width, el.vidCv.height, v, t == null ? v.currentTime : t) + ' pipa';
  }
  function ukurKanvas(W, H) { const k = Math.min(1, 960 / Math.max(W, H)), w = Math.round(W * k), h = Math.round(H * k); if (el.vidCv.width !== w || el.vidCv.height !== h) { el.vidCv.width = w; el.vidCv.height = h; } }
  // gambar ulang setiap kali video menampilkan gambar baru (termasuk setelah digeser)
  let pantau = 0;
  function pantauVideo() {
    berhentiPantau(); const v = el.vidEl;
    if (v.requestVideoFrameCallback) { const f = (now, m) => { gambarPemutar(m.mediaTime); pantau = v.requestVideoFrameCallback(f); }; pantau = v.requestVideoFrameCallback(f); }
    else { const f = () => { if (!v.paused) gambarPemutar(); pantau = requestAnimationFrame(f); }; pantau = requestAnimationFrame(f); }
  }
  function berhentiPantau() { if (pantau) { if (el.vidEl.cancelVideoFrameCallback) el.vidEl.cancelVideoFrameCallback(pantau); else cancelAnimationFrame(pantau); } pantau = 0; }
  ['seeked', 'loadeddata', 'pause'].forEach((n) => el.vidEl.addEventListener(n, () => gambarPemutar()));
  function bukaPemutar() { el.vidWrap.hidden = false; el.vidOpen.textContent = 'Tutup video'; }
  function tutupPemutar() { berhentiPantau(); el.vidEl.pause(); el.vidWrap.hidden = true; el.vidOpen.textContent = 'Putar video dengan kotak'; }

  // letak kotak dirapikan di latar belakang setelah jumlahnya tampil; tombol yang memerlukannya menunggu di sini
  async function tungguKotak(tombol) {
    const V = st.vid; if (V.R.gerak) return true;
    const teks = tombol.textContent; tombol.disabled = true; tombol.textContent = 'Merapikan kotak';
    const g = await V.R.rapi; tombol.disabled = false; tombol.textContent = teks;
    if (st.vid !== V) return false;
    if (!g) pesanVideo('Kotak di video tidak bisa dibuat di HP ini, kemungkinan memorinya tidak cukup. Hitungan dan petanya tetap bisa dipakai.');
    return !!g;
  }
  function pesanVideo(t) { el.vidMsg.textContent = t || ''; el.vidMsg.hidden = !t; }

  el.vidOpen.addEventListener('click', async () => {
    if (!el.vidWrap.hidden) { tutupPemutar(); return; }
    pesanVideo(''); if (!await tungguKotak(el.vidOpen)) return;
    bukaPemutar(); el.vidEl.currentTime = 0; pantauVideo(); el.vidEl.play().catch(() => {}); gambarPemutar();
  });

  el.btnMp4.addEventListener('click', async () => {
    const V = st.vid; if (!V || !V.R || st.busy) return;
    const n = total(), note = el.note.value.trim(), kunci = JSON.stringify([daftarPipa(), note]);
    const unduh = (h) => { download(h.blob, 'hitung-pipa-' + n + slug(note) + '-' + stamp() + '.' + h.ext); pesanVideo('Video tersimpan di folder Download.'); };
    if (V.hasilVideo && V.hasilVideo.kunci === kunci) { unduh(V.hasilVideo); return; }       // belum ada yang berubah: tidak perlu dibuat lagi
    pesanVideo(''); if (!await tungguKotak(el.btnMp4) || st.busy) return;
    const batal = V.simpan = { ya: false }; st.busy = true; el.btnRun.disabled = el.vidOpen.disabled = el.btnMp4.disabled = true;
    berhentiPantau(); el.vidEl.pause(); bukaPemutar(); vCtl.hidden = true; el.vidProses.hidden = false; el.vidMaju.value = 0; ukurKanvas(el.vidEl.videoWidth || V.v.w, el.vidEl.videoHeight || V.v.h);
    pesanVideo('Biarkan halaman ini terbuka sampai selesai.');
    let kunciLayar = null; try { kunciLayar = await navigator.wakeLock.request('screen'); } catch (e) { /* layar boleh padam, abaikan */ }
    try {
      const x = el.vidCv.getContext('2d'), D = daftarPipa();
      const h = await Putar.simpan({
        el: el.vidEl, R: V.R, daftar: D, total: n, peta: petaBersih(), batal,
        baris: [note, new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })],
        onProgress: (f) => { const p = Math.round(f * 100); el.vidMaju.value = p; el.btnMp4.textContent = 'Menyimpan ' + p + '%'; },
        onGambar: (c, w, h2, m) => { x.drawImage(c, 0, 0, w, h2, 0, 0, el.vidCv.width, el.vidCv.height); el.vidN.textContent = m + ' pipa'; }
      });
      V.hasilVideo = { blob: h.blob, ext: h.ext, kunci }; V.R.waktu.simpan = h.ms; unduh(V.hasilVideo);
    } catch (e) {
      if (st.vid === V) pesanVideo(e && e.code === 'batal' ? '' : e && e.code === 'takbisa' ? 'Browser ini belum bisa membuat video. Coba buka dengan Chrome versi terbaru.' : 'Video gagal disimpan, kemungkinan memori HP tidak cukup. Tutup aplikasi lain, lalu coba lagi.');
    } finally {
      if (kunciLayar) kunciLayar.release().catch(() => {});
      V.simpan = null; st.busy = false; el.btnRun.disabled = el.vidOpen.disabled = el.btnMp4.disabled = false; el.btnMp4.textContent = 'Unduh video'; vCtl.hidden = false; el.vidProses.hidden = true;
      if (st.vid === V && !el.vidWrap.hidden) { el.vidEl.currentTime = 0; pantauVideo(); }
    }
  });
  el.vidStop.addEventListener('click', () => { if (st.vid && st.vid.simpan) st.vid.simpan.ya = true; });

  const vPlay = $('#vidPlay'), vSeek = $('#vidSeek'), vCtl = vPlay.parentNode;
  vPlay.addEventListener('click', () => { if (el.vidEl.paused) el.vidEl.play().catch(() => {}); else el.vidEl.pause(); });
  ['play', 'pause', 'ended'].forEach((n) => el.vidEl.addEventListener(n, () => { vPlay.textContent = el.vidEl.paused ? 'Putar' : 'Jeda'; }));
  el.vidEl.addEventListener('timeupdate', () => { if (el.vidEl.duration) vSeek.value = String(Math.round(el.vidEl.currentTime / el.vidEl.duration * 1000)); });
  vSeek.addEventListener('input', () => { el.vidEl.pause(); el.vidEl.currentTime = +vSeek.value / 1000 * (el.vidEl.duration || 0); });
  el.btnBatal.addEventListener('click', () => { if (st.vid && st.vid.batal) { st.vid.batal.ya = true; el.btnRun.textContent = 'Membatalkan'; } });
  [[el.btnVid, el.inVid], [el.btnVid2, el.inVid], [el.btnVidCam, el.inVidCam]].forEach(([b, i]) => b.addEventListener('click', () => i.click()));
  [el.inVid, el.inVidCam].forEach((i) => i.addEventListener('change', () => { loadVideo(i.files[0]); i.value = ''; }));

  el.mlDev.addEventListener('change', () => { if (usesML() && st.work) prepareML().catch(() => {}); });
  el.methods.forEach((r) => {
    r.checked = r.value === st.method;
    r.addEventListener('change', () => {
      if (!r.checked || r.value === st.method) return;
      st.method = r.value;
      hideMsg(); resetResults(false); st.tool = null; st.maskCanvas = null;
      refreshUI(); render();
      if (usesML() && st.work) prepareML().catch(() => {});
    });
  });

  function total() { return st.auto.length - st.removed.size + st.added.length; }

  function updateTally() {
    const n = total(), ubah = [], info = [];
    if (st.counted) {                        // keterangan hanya bila ada yang diubah tangan atau perlu diperiksa
      if (st.added.length) ubah.push('+' + st.added.length + ' ditambah');
      if (st.removed.size) ubah.push('−' + st.removed.size + ' dihapus');
      if (ubah.length) info.push(ubah.join(', '));
      if (st.vid && st.vid.R && st.vid.R.lain >= 5) info.push(st.vid.R.lain + ' pipa di blok lain tidak dihitung');
      if (!usesML() && st.lightFixed === 'kuat') info.push('Warna cahaya dikoreksi kuat, periksa pilihan warnanya');
    }
    el.count.textContent = String(n); el.tally.hidden = !st.counted && !n;
    el.detail.textContent = info.join('. '); el.detail.hidden = !info.length;
    if (!st.counted) { if (!st.busy) el.btnRun.textContent = st.vid ? 'Hitung dari video' : 'Hitung pipa'; return; }
    if (!st.busy) el.btnRun.textContent = 'Hitung ulang';
    if (st.vid && st.vid.R && el.vidEl.paused) gambarPemutar();       // pipa ditambah atau dihapus: kotak di video ikut berubah
  }

  /* ---------- interaksi di foto ---------- */

  // ukuran layar (px CSS) -> piksel foto, mengikuti zoom
  function cssToCanvas(px) {
    const r = el.cv.getBoundingClientRect();
    return r.width ? px * st.w / r.width : px;
  }
  function toCanvas(ev) {
    const r = el.cv.getBoundingClientRect();
    return { x: (ev.clientX - r.left) * st.w / r.width, y: (ev.clientY - r.top) * st.h / r.height };
  }

  /* zoom: s = skala, tx/ty = geseran dalam px CSS. Foto selalu menutupi bingkai. */
  function setZoom(s, tx, ty) {
    const W = el.stage.clientWidth, H = el.cv.offsetHeight || W;
    s = Math.min(8, Math.max(1, s));
    if (s < 1.02) { s = 1; tx = 0; ty = 0; }
    tx = Math.min(0, Math.max(W - W * s, tx));
    ty = Math.min(0, Math.max(H - H * s, ty));
    st.z = { s, tx, ty };
    el.cv.style.transform = s === 1 ? '' : 'translate(' + tx + 'px,' + ty + 'px) scale(' + s + ')';
    el.btnZoomOut.disabled = s === 1;
    el.btnZoomIn.disabled = s >= 8;
    refreshUI(); render();
  }
  // perbesar/perkecil dengan titik (px CSS relatif bingkai) tetap di tempat
  function zoomAt(s, cx, cy) {
    const z = st.z, k = Math.min(8, Math.max(1, s)) / z.s;
    setZoom(z.s * k, cx - (cx - z.tx) * k, cy - (cy - z.ty) * k);
  }
  el.btnZoomIn.addEventListener('click', () => zoomAt(st.z.s * 1.6, el.stage.clientWidth / 2, el.cv.offsetHeight / 2));
  el.btnZoomOut.addEventListener('click', () => zoomAt(st.z.s / 1.6, el.stage.clientWidth / 2, el.cv.offsetHeight / 2));
  window.addEventListener('resize', () => { if (st.work) setZoom(st.z.s, st.z.tx, st.z.ty); });

  const ptrs = new Map();       // jari/penunjuk yang sedang menekan foto
  let g = null;                 // gerakan satu jari yang sedang berjalan
  let pinch = null;             // gerakan dua jari
  let ignoreUntilUp = false;    // setelah dua jari, abaikan sisa jari sampai semua diangkat

  function stagePoint(ev) {
    const r = el.stage.getBoundingClientRect();
    return { x: ev.clientX - r.left - el.stage.clientLeft, y: ev.clientY - r.top - el.stage.clientTop };
  }

  function clampRoi(r) {
    const min = st.w / 12;
    let { x, y, w, h } = r;
    w = Math.max(min, Math.min(st.w, w)); h = Math.max(min, Math.min(st.h, h));
    x = Math.max(0, Math.min(st.w - w, x)); y = Math.max(0, Math.min(st.h - h, y));
    return { x, y, w, h };
  }

  // bagian kotak yang disentuh: sisi/sudut (ubah ukuran), dalam (geser), atau di luar
  function roiHit(p) {
    const r = st.roi; if (!r) return null;
    const t = cssToCanvas(22);
    const inX = p.x > r.x - t && p.x < r.x + r.w + t, inY = p.y > r.y - t && p.y < r.y + r.h + t;
    if (!inX || !inY) return null;
    const e = {
      l: Math.abs(p.x - r.x) < t, r: Math.abs(p.x - (r.x + r.w)) < t,
      t: Math.abs(p.y - r.y) < t, b: Math.abs(p.y - (r.y + r.h)) < t
    };
    if (e.l && e.r) { e.l = p.x < r.x + r.w / 2; e.r = !e.l; }
    if (e.t && e.b) { e.t = p.y < r.y + r.h / 2; e.b = !e.t; }
    if (e.l || e.r || e.t || e.b) return { kind: 'resize', e };
    if (p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h) return { kind: 'move' };
    return null;
  }

  el.cv.addEventListener('pointerdown', (ev) => {
    if (!st.work || st.busy) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    ptrs.set(ev.pointerId, stagePoint(ev));
    try { el.cv.setPointerCapture(ev.pointerId); } catch (e) { /* abaikan */ }

    if (ptrs.size === 2) {                       // jari kedua: batalkan aksi satu jari, mulai cubit
      if (g && g.roi0) { st.roi = g.roi0; render(); }
      if (laso) { laso = null; render(); }
      g = null; ignoreUntilUp = true;
      const [a, b] = Array.from(ptrs.values());
      pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, z0: { ...st.z } };
      return;
    }
    if (ptrs.size > 2 || ignoreUntilUp) return;

    const p = toCanvas(ev), sp = stagePoint(ev);
    g = { p0: p, sp0: sp, moved: false, kind: 'tap' };
    if (st.tool === 'area') {
      const hit = roiHit(p);
      g.roi0 = st.roi ? { ...st.roi } : null;
      g.kind = hit ? hit.kind : 'draw';
      if (hit && hit.e) g.e = hit.e;
    } else if (st.tool === 'del' || st.tool === 'ukur') {
      g.kind = 'laso';                           // seret = melingkari banyak pipa; ketuk tetap mengenai satu
    } else if (st.z.s > 1) {
      g.kind = 'pan'; g.z0 = { ...st.z };       // saat diperbesar, seret = geser foto; ketuk tetap berfungsi
    }
  });

  el.cv.addEventListener('pointermove', (ev) => {
    if (!ptrs.has(ev.pointerId)) return;
    ptrs.set(ev.pointerId, stagePoint(ev));

    if (pinch && ptrs.size >= 2) {
      const [a, b] = Array.from(ptrs.values());
      const d = Math.hypot(a.x - b.x, a.y - b.y), m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const z0 = pinch.z0, s = Math.min(8, Math.max(1, z0.s * d / pinch.d0)), k = s / z0.s;
      setZoom(s, m.x - (pinch.m0.x - z0.tx) * k, m.y - (pinch.m0.y - z0.ty) * k);
      return;
    }
    if (!g || ignoreUntilUp) return;

    const p = toCanvas(ev), sp = stagePoint(ev);
    if (Math.hypot(sp.x - g.sp0.x, sp.y - g.sp0.y) > 8) g.moved = true;
    if (!g.moved) return;
    const dx = p.x - g.p0.x, dy = p.y - g.p0.y;

    if (g.kind === 'draw') {
      st.roi = { x: Math.min(g.p0.x, p.x), y: Math.min(g.p0.y, p.y), w: Math.abs(dx), h: Math.abs(dy) };
      render();
    } else if (g.kind === 'move') {
      st.roi = clampRoi({ x: g.roi0.x + dx, y: g.roi0.y + dy, w: g.roi0.w, h: g.roi0.h });
      render();
    } else if (g.kind === 'resize') {
      const r0 = g.roi0, min = st.w / 12;
      let x0 = r0.x, y0 = r0.y, x1 = r0.x + r0.w, y1 = r0.y + r0.h;
      if (g.e.l) x0 = Math.max(0, Math.min(x1 - min, x0 + dx));
      if (g.e.r) x1 = Math.min(st.w, Math.max(x0 + min, x1 + dx));
      if (g.e.t) y0 = Math.max(0, Math.min(y1 - min, y0 + dy));
      if (g.e.b) y1 = Math.min(st.h, Math.max(y0 + min, y1 + dy));
      st.roi = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      render();
    } else if (g.kind === 'laso') {
      tarikLaso(g.p0, p);
    } else if (g.kind === 'pan') {
      setZoom(g.z0.s, g.z0.tx + sp.x - g.sp0.x, g.z0.ty + sp.y - g.sp0.y);
    }
  });

  function endPointer(ev, cancelled) {
    if (!ptrs.has(ev.pointerId)) return;
    ptrs.delete(ev.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (ptrs.size === 0) ignoreUntilUp = false;
    const d = g; g = null;
    if (!d || ignoreUntilUp && ptrs.size) return;

    if (st.tool === 'area' && d.kind !== 'tap' && d.kind !== 'pan') {
      if (cancelled) { st.roi = d.roi0; render(); return; }
      if (d.kind === 'draw') {
        const r = st.roi;
        // kotak terlalu kecil (atau hanya ketukan) tidak mengganti kotak lama
        st.roi = (d.moved && r && r.w > st.w / 12 && r.h > st.w / 12) ? clampRoi(r) : d.roi0;
      }
      areaChanged(d.roi0);
      return;
    }
    if (d.kind === 'laso' && laso) { lepasLaso(cancelled); return; }
    if (cancelled || d.moved) return;
    const p = toCanvas(ev);
    if (st.vid && !st.vid.R) ketukBlok(p);
    else if (st.tool === 'add') addCircle(p);
    else if (st.tool === 'del') delCircle(p);
    else if (st.tool === 'ukur') { const c = pipaDi(p); if (c) { ubahUkuran([c.auto != null ? st.auto[c.auto] : st.added[c.added]]); render(); } }
    else if (st.colorMode === 'samples' && !st.tool && !usesML()) pickColor(p);
  }
  el.cv.addEventListener('pointerup', (ev) => endPointer(ev, false));
  el.cv.addEventListener('pointercancel', (ev) => endPointer(ev, true));
  el.cv.addEventListener('contextmenu', (ev) => ev.preventDefault());

  const sameRoi = (a, b) => (!a && !b) || (a && b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);
  function areaChanged(before) {
    refreshUI(); render();
    if (sameRoi(before, st.roi)) return;
    if (st.vid) { saringArea(); return; }
    if (st.counted) run();                        // hasil lama tidak berlaku lagi untuk area baru
  }

  el.btnClearArea.addEventListener('click', () => { const b = st.roi; st.roi = null; areaChanged(b); });

  function addCircle(p) {
    // di tumpukan campuran ukurannya berbeda-beda: ikuti pipa terdekat
    let dekat = null, bd = Infinity;
    if (!st.vid) st.auto.forEach((c, i) => { if (st.removed.has(i) || !tampak(c)) return; const d = Math.hypot(c.x - p.x, c.y - p.y) - c.r; if (d < bd) { bd = d; dekat = c; } });
    const r = (dekat && dekat.r) || st.radius || (el.autoSize.checked ? 0.02 * st.w : (+el.size.value / 100) * st.w);
    st.added.push({ x: p.x, y: p.y, r, d: (dekat && dekat.d) || 2 * r, u: st.lihat != null ? st.lihat : (dekat && dekat.u) || 0 });
    st.undo.push({ t: 'add' });
    st.counted = true; updateTally(); refreshUI(); render();
  }

  // pipa yang terkena ketukan: { auto: i } atau { added: i }
  function pipaDi(p) {
    const tol = cssToCanvas(18);               // jari lebih besar dari lingkaran kecil
    let best = null, bd = Infinity;
    st.auto.forEach((c, i) => {
      if (st.removed.has(i) || !tampak(c)) return;
      const d = Math.hypot(c.x - p.x, c.y - p.y);
      if (d < Math.max(c.r * 1.1, tol) && d < bd) { bd = d; best = { auto: i }; }
    });
    st.added.forEach((c, i) => {
      if (!tampak(c)) return;
      const d = Math.hypot(c.x - p.x, c.y - p.y);
      if (d < Math.max(c.r * 1.1, tol) && d < bd) { bd = d; best = { added: i }; }
    });
    return best;
  }
  function delCircle(p) {
    const best = pipaDi(p); if (!best) return;
    if (best.auto != null) { st.removed.add(best.auto); st.undo.push({ t: 'delAuto', i: best.auto }); }
    else { const c = st.added.splice(best.added, 1)[0]; st.undo.push({ t: 'delAdded', c, i: best.added }); }
    updateTally(); refreshUI(); render();
  }

  /* ---------- banyak pipa sekaligus: dilingkari dengan jari, untuk dihapus atau diubah ukurannya ---------- */

  let laso = null;                                 // selama jari menggambar: { P: titik garisnya, auto, added: pipa di dalamnya }
  let jadwalLaso = 0;

  // berapa kali garis P mengelilingi titik (x, y); 0 = di luar. Garis yang bertumpuk atau berputar dua kali tetap terbaca
  function putaran(x, y, P) {
    let n = 0;
    for (let i = 0, a = P[P.length - 1]; i < P.length; a = P[i++]) {
      const b = P[i], sisi = (b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y);
      if (a.y <= y) { if (b.y > y && sisi > 0) n++; } else if (b.y <= y && sisi < 0) n--;
    }
    return n;
  }
  function pilihLaso() {
    const P = laso.P, X = P.map((q) => q.x), Y = P.map((q) => q.y), x0 = Math.min(...X), x1 = Math.max(...X), y0 = Math.min(...Y), y1 = Math.max(...Y);
    const kena = (c) => c.x >= x0 && c.x <= x1 && c.y >= y0 && c.y <= y1 && putaran(c.x, c.y, P) !== 0;
    laso.auto = new Set(); laso.added = new Set();
    st.auto.forEach((c, i) => { if (!st.removed.has(i) && tampak(c) && kena(c)) laso.auto.add(i); });
    st.added.forEach((c, i) => { if (tampak(c) && kena(c)) laso.added.add(i); });
  }
  function tarikLaso(p0, p) {
    if (!laso) laso = { P: [p0], auto: new Set(), added: new Set(), warna: st.tool === 'ukur' ? WARNA[st.tuju % WARNA.length] : '#FF4D4D' };
    const q = laso.P[laso.P.length - 1];
    if (Math.hypot(p.x - q.x, p.y - q.y) < cssToCanvas(3)) return;
    laso.P.push(p);
    if (!jadwalLaso) jadwalLaso = requestAnimationFrame(() => { jadwalLaso = 0; if (laso) { pilihLaso(); lukisFoto(); } });
  }
  function lukisLaso(ctx) {
    ctx.save(); ctx.beginPath(); laso.P.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.closePath();
    ctx.fillStyle = laso.warna + '38'; ctx.fill(); ctx.lineJoin = 'round';
    for (const [c, w] of [['#1B1E21', 4], ['#fff', 2]]) { ctx.strokeStyle = c; ctx.lineWidth = cssToCanvas(w); ctx.stroke(); }
    ctx.restore();
  }
  function lepasLaso(batal) {
    if (!batal) pilihLaso();
    const { auto, added } = laso; laso = null;
    if (!batal && st.tool === 'ukur') ubahUkuran([...auto].map((i) => st.auto[i]).concat([...added].map((i) => st.added[i])));
    else if (!batal) hapusBanyak(auto, added);
    render();
  }
  function hapusBanyak(auto, added) {
    if (!(auto.size + added.size)) return;
    const lepas = [...added].map((i) => ({ i, c: st.added[i] }));
    auto.forEach((i) => st.removed.add(i)); st.added = st.added.filter((c, i) => !added.has(i));
    st.undo.push({ t: 'delBanyak', auto: [...auto], added: lepas });
    updateTally(); refreshUI();
  }
  // semua pipa dari ukuran yang sedang ditampilkan, misalnya tumpukan di belakang yang masuk Lainnya
  el.btnHapusTampil.addEventListener('click', () => {
    const auto = new Set(), added = new Set();
    st.auto.forEach((c, i) => { if (!st.removed.has(i) && tampak(c)) auto.add(i); }); st.added.forEach((c, i) => { if (tampak(c)) added.add(i); });
    st.lihat = null; hideMsg(); hapusBanyak(auto, added); render();
  });

  el.btnUndo.addEventListener('click', () => {
    const u = st.undo.pop(); if (!u) return;
    if (u.t === 'add') st.added.pop();
    else if (u.t === 'ukur') { u.L.forEach(([c, k]) => { c.u = k; }); st.bagian++; }
    else if (u.t === 'delAuto') st.removed.delete(u.i);
    else if (u.t === 'delAdded') st.added.splice(u.i, 0, u.c);
    else if (u.t === 'delBanyak') { u.auto.forEach((i) => st.removed.delete(i)); u.added.forEach((q) => st.added.splice(q.i, 0, q.c)); }
    updateTally(); refreshUI(); render();
  });

  function pickColor(p) {
    if (st.samples.length >= 4) { showMsg('Maksimal 4 warna. Ketuk warna di atas foto untuk menghapusnya.'); return; }
    const id = st.work.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, st.w, st.h);
    const c = PipaDetector.sampleColor(id, Math.round(p.x), Math.round(p.y), 5);
    st.samples.push(c); st.maskCanvas = null;
    renderChips(); render();
  }

  /* Warna diganti setelah menghitung: hasil lama tidak berlaku lagi, jadi langsung dihitung
     ulang (sama seperti saat area diubah). Tanpa ini, lingkaran dari pilihan warna sebelumnya
     tetap tampil walau tombol warnanya sudah berganti. */
  let colorTimer = 0;
  function colorChanged() {
    if (!(st.counted || st.recountOnColor) || usesML()) return;
    clearTimeout(colorTimer);
    const ready = st.colorMode === 'auto' || (st.colorMode === 'preset' && st.presets.length) || (st.colorMode === 'samples' && st.samples.length);
    if (!ready) {
      // belum ada warna: hasil lama dibuang, dan dihitung lagi begitu warna dipilih
      resetResults(false); st.recountOnColor = true; refreshUI(); render(); return;
    }
    st.recountOnColor = false;
    colorTimer = setTimeout(() => { if (!st.busy) run(); }, 350);   // jeda: memilih beberapa warna berturut-turut
  }

  /* tombol warna bawaan, dibuat dari daftar warna di detector.js */
  function buildSwatches() {
    const P = PipaDetector.PRESETS;
    el.swatches.innerHTML = '';
    PipaDetector.PRESET_IDS.forEach((id) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'sw'; b.dataset.c = id;
      const dot = document.createElement('i');
      dot.style.background = 'rgb(' + P[id].rgb.join(',') + ')';
      const t = document.createElement('span'); t.textContent = P[id].nama;
      b.append(dot, t);
      b.addEventListener('click', () => {
        const i = st.presets.indexOf(id);
        if (i >= 0) st.presets.splice(i, 1); else st.presets.push(id);
        st.presets.sort((a, c) => PipaDetector.PRESET_IDS.indexOf(a) - PipaDetector.PRESET_IDS.indexOf(c));
        st.maskCanvas = null; saveColor(); hideMsg(); refreshUI(); render();
        colorChanged();
      });
      el.swatches.appendChild(b);
    });
  }

  function renderChips() {
    el.chips.innerHTML = '';
    el.chips.hidden = !(st.colorMode === 'samples' && st.samples.length);
    st.samples.forEach((s, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'chip';
      b.setAttribute('aria-label', 'Hapus warna ' + (i + 1));
      b.innerHTML = '<i style="background: rgb(' + s.rgb.join(',') + ')"></i><span>Hapus</span>';
      b.addEventListener('click', () => { st.samples.splice(i, 1); st.maskCanvas = null; renderChips(); render(); });
      el.chips.appendChild(b);
    });
  }

  /* ---------- kontrol ---------- */

  function refreshUI() {
    const ml = usesML();             // false = cara cadangan, menurut warna pelindung
    const vid = !!st.vid, peta = vid && !!st.vid.R;
    el.stage.classList.toggle('peta', peta);
    el.vidBox.hidden = el.btnMp4.hidden = !peta; if (!peta) pesanVideo('');
    el.tilesRow.hidden = el.resRow.hidden = vid;
    el.toolsBox.hidden = vid && !peta;
    el.methodBox.hidden = vid;
    el.colorBox.hidden = ml;
    el.ukuranBox.hidden = vid || !ml; if (campur() && st.lihat === st.inci.length && !jumlahUkuran()[st.lihat]) st.lihat = null;
    if (st.tool === 'ukur' && !(campur() && jumlahUkuran().length > 1)) st.tool = null;
    tampilkanUkuran();
    el.btnMask.hidden = ml;
    el.autoSizeRow.hidden = ml;
    el.sizeBox.hidden = ml || el.autoSize.checked;
    el.mlAdv.hidden = !ml;
    el.toolsBox.classList.toggle('three', ml);
    el.mlStatus.hidden = !ml || !el.mlStatus.textContent;
    el.sizeOut.textContent = (+el.size.value).toFixed(1) + '% lebar foto';
    el.sensOut.textContent = el.sens.value + '%';
    if (!st.counted || !total()) st.banding = false;
    el.btnBanding.hidden = !st.counted || !total(); el.btnBanding.setAttribute('aria-pressed', String(st.banding));
    el.tools.forEach((b) => b.setAttribute('aria-pressed', String(st.tool === b.dataset.tool)));
    el.swatches.hidden = st.colorMode !== 'preset';
    el.swatches.querySelectorAll('.sw').forEach((b) => b.setAttribute('aria-pressed', String(st.presets.indexOf(b.dataset.c) >= 0)));
    const pick = st.colorMode === 'samples' && !st.tool && !ml;
    el.cv.className = [
      st.tool === 'area' ? 'drawing' : st.tool === 'add' ? 'addmode' : st.tool === 'del' || st.tool === 'ukur' ? 'delmode' : pick ? 'pick' : st.z.s > 1 ? 'pan' : '',
      (st.tool === 'area' || st.tool === 'del' || st.tool === 'ukur' || st.z.s > 1) ? 'lock' : ''      // jangan menggulir halaman saat menggambar atau menggeser foto
    ].join(' ').trim();
    const needColor = !ml && st.colorMode === 'preset' && !st.presets.length;
    el.hint.textContent = vid && !peta ? (st.vid.titik ? HINTS.vidPilih : HINTS.vid)
      : st.tool === 'area' ? (st.roi ? HINTS.areaEdit : vid ? HINTS.vidArea : HINTS.area)
      : st.tool === 'del' && st.z.s > 1 ? HINTS.delBesar : st.tool ? HINTS[st.tool] : pick ? HINTS.pick : needColor ? HINTS.preset : st.banding ? HINTS.banding : st.noKecil ? HINTS.nomor : '';
    el.btnUndo.hidden = !st.undo.length;
    el.btnClearArea.hidden = !st.roi;
    el.hintRow.hidden = !el.hint.textContent && el.btnUndo.hidden && el.btnClearArea.hidden;
    renderChips();
  }

  document.querySelectorAll('input[name="color"]').forEach((r) => {
    r.checked = r.value === st.colorMode;
    r.addEventListener('change', () => {
      st.colorMode = r.value; st.maskCanvas = null; saveColor(); hideMsg(); refreshUI(); render();
      colorChanged();
    });
  });
  buildSwatches();
  el.tools.forEach((b) => b.addEventListener('click', () => {
    st.tool = st.tool === b.dataset.tool ? null : b.dataset.tool; st.banding = false; refreshUI(); render();
  }));
  el.btnMask.addEventListener('click', () => {
    st.showMask = !st.showMask; el.btnMask.setAttribute('aria-pressed', String(st.showMask)); render();
  });
  el.autoSize.addEventListener('change', refreshUI);
  el.size.addEventListener('input', refreshUI);
  el.sens.addEventListener('input', refreshUI);
  el.res.addEventListener('change', () => {
    if (!st.src) return;
    st.roi = null; st.samples = []; resetResults(false); buildWork(); setZoom(1, 0, 0);
    showMsg('Foto dimuat ulang dengan ketelitian baru. Area dan warna yang dipilih direset.');
  });
  el.btnRun.addEventListener('click', run);

  el.btnCam.addEventListener('click', () => el.inCam.click());
  el.btnGal.addEventListener('click', () => el.inGal.click());
  el.btnNew.addEventListener('click', () => el.inGal.click());
  [el.inCam, el.inGal].forEach((i) => i.addEventListener('change', () => { loadFile(i.files[0]); i.value = ''; }));

  function showMsg(t) { el.msg.textContent = t; el.msg.hidden = false; }
  function hideMsg() { el.msg.hidden = true; }

  /* ---------- simpan, unduh, riwayat ---------- */

  const KEY = 'hitung-pipa-riwayat';
  function loadHist() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return []; } }
  function storeHist(a) { try { localStorage.setItem(KEY, JSON.stringify(a)); return true; } catch (e) { return false; } }

  // "1 inci 100, 2 inci 80", untuk catatan yang pipanya dibagi per ukuran (u: [[inci, jumlah], ...])
  const rincian = (h) => (h.u || []).map(([i, n]) => (i ? PipaUkuran.tulis(i) + ' inci ' : 'lainnya ') + n).join(', ');
  const perUkuran = () => { const n = jumlahUkuran(); return campur() ? n.map((j, k) => [st.inci[k] || 0, j]) : undefined; };

  function renderHist() {
    const a = loadHist();
    el.histList.innerHTML = '';
    a.slice().reverse().forEach((h) => {
      const li = document.createElement('li');
      const n = document.createElement('span'); n.className = 'n'; n.textContent = h.n;
      const t = document.createElement('span'); t.className = 't';
      // catatan lama masih menyimpan jenis pipanya (k); yang baru tidak lagi dibedakan
      t.textContent = [h.k === 'bare' ? 'Polos' : h.k === 'coated' ? 'Berpelindung' : '', h.v ? 'Video' : '', rincian(h), h.note].filter(Boolean).join('. ');
      const m = document.createElement('span'); m.className = 'm';
      m.textContent = new Date(h.t).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
      li.append(n, t, m); el.histList.appendChild(li);
    });
    el.hist.hidden = !a.length;
  }

  el.btnSave.addEventListener('click', () => {
    if (!st.counted) { showMsg('Hitung pipa dulu, lalu simpan hasilnya.'); return; }
    hideMsg();
    const a = loadHist();
    a.push({ t: Date.now(), n: total(), note: el.note.value.trim(), v: st.vid ? 1 : 0, u: perUkuran() });
    if (a.length > 200) a.shift();
    if (!storeHist(a)) showMsg('Riwayat tidak bisa disimpan di browser ini. Unduh gambar hasilnya sebagai catatan.');
    else { el.btnSave.textContent = 'Tersimpan'; setTimeout(() => { el.btnSave.textContent = 'Simpan hasil'; }, 1400); }
    renderHist();
  });

  el.btnCsv.addEventListener('click', () => {
    const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
    const jenis = (k) => k === 'bare' ? 'polos' : k === 'coated' ? 'berpelindung' : '';
    const H = loadHist(), lama = H.some((h) => h.k), bagi = H.some((h) => h.u);       // kolom jenis dan ukuran hanya bila ada catatan yang memilikinya
    const rows = [['waktu', 'jumlah'].concat(lama ? 'jenis' : [], bagi ? 'ukuran' : [], 'catatan').join(',')].concat(H.map((h) =>
      [q(new Date(h.t).toISOString()), h.n].concat(lama ? jenis(h.k) : [], bagi ? q(rincian(h)) : [], q(h.note || '')).join(',')));
    download(new Blob(['\ufeff' + rows.join('\n')], { type: 'text/csv;charset=utf-8' }), 'riwayat-hitung-pipa.csv');
  });
  el.btnClear.addEventListener('click', () => {
    if (confirm('Hapus semua riwayat di HP ini?')) { storeHist([]); renderHist(); }
  });

  // waktu setempat untuk nama berkas, mis. 20261220-1934
  function stamp() {
    const d = new Date(), p = (v) => String(v).padStart(2, '0');
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }

  /* Pecah teks menjadi baris yang muat dalam lebar tertentu. */
  function wrapText(x, text, maxW, maxLines) {
    const words = text.split(/\s+/).filter(Boolean), lines = [];
    let line = '';
    for (const wd of words) {
      const t = line ? line + ' ' + wd : wd;
      if (x.measureText(t).width <= maxW) { line = t; continue; }
      if (line) lines.push(line);
      line = wd;
      while (x.measureText(line).width > maxW) {           // kata yang terlalu panjang dipotong
        let k = line.length - 1;
        while (k > 1 && x.measureText(line.slice(0, k)).width > maxW) k--;
        lines.push(line.slice(0, k)); line = line.slice(k);
      }
    }
    if (line) lines.push(line);
    if (lines.length > maxLines) {
      lines.length = maxLines;
      let last = lines[maxLines - 1];
      while (last && x.measureText(last + '…').width > maxW) last = last.slice(0, -1);
      lines[maxLines - 1] = last + '…';
    }
    return lines;
  }

  // cara menghitung ikut tertulis di gambar, supaya hasil bisa ditelusuri
  function modeLabel() {
    if (st.vid) return 'Dari video, model ML';
    if (st.method === 'ml') return 'Model ML';
    const nm = (k) => PipaDetector.PRESETS[k].nama.replace('\u200B', '');
    if (st.colorMode === 'preset') return 'Warna pelindung: ' + st.presets.map(nm).join(' + ');
    if (st.colorMode === 'samples') return 'Warna pelindung: dari foto';
    return 'Warna pelindung: otomatis';
  }

  // peta video dengan lingkaran dan nomor, tanpa pegangan kotak dan dengan garis ukuran normal
  function petaBersih() {
    const keepTool = st.tool, keepZ = st.z, c = document.createElement('canvas');
    st.tool = null; st.z = { s: 1, tx: 0, ty: 0 }; render(); c.width = st.w; c.height = st.h; c.getContext('2d').drawImage(el.cv, 0, 0);
    st.tool = keepTool; st.z = keepZ; render(); return c;
  }
  const slug = (note) => note ? '-' + note.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) : '';

  /* Gambar yang disimpan: foto dengan lingkaran dan nomor, lalu pita di bawahnya berisi
     jumlah pipa, catatan, dan waktu. Pita di bawah foto supaya tidak menutupi pipa. */
  el.btnPng.addEventListener('click', () => {
    if (!st.work) return;
    const isi = st.vid ? petaBersih() : fotoBernomor();
    const w = isi.width, pad = Math.round(w * 0.03);
    const fsN = Math.round(w / 13), fsT = Math.round(w / 30), fsD = Math.round(w / 42);
    const FONT = 'Bahnschrift, "DIN Alternate", "Roboto Condensed", "Arial Narrow", system-ui, sans-serif';
    const tmp = document.createElement('canvas').getContext('2d');
    tmp.font = '500 ' + fsT + 'px ' + FONT;
    const note = el.note.value.trim(), satu = st.lihat != null, n = satu ? jumlahUkuran()[st.lihat] : total(), bagi = rincian({ u: perUkuran() });
    const lines = (bagi || satu ? wrapText(tmp, (satu ? 'Dari ' + total() + ' pipa' + (bagi ? ': ' : '') : '') + bagi, w - pad * 2, 3) : []).concat(note ? wrapText(tmp, note, w - pad * 2, 4) : []);
    const lh = Math.round(fsT * 1.3);
    const band = pad + fsN + (lines.length ? Math.round(pad * 0.5) + lines.length * lh : 0) + Math.round(pad * 0.5) + fsD + pad;

    const c = document.createElement('canvas'); c.width = w; c.height = isi.height + band;
    const x = c.getContext('2d');
    x.drawImage(isi, 0, 0);

    const y0 = isi.height;
    x.fillStyle = '#2A2E33'; x.fillRect(0, y0, w, band);
    x.fillStyle = '#F5B800'; x.fillRect(0, y0, w, Math.max(4, Math.round(w / 200)));   // garis kuning pemisah
    x.textBaseline = 'top';
    let y = y0 + pad;
    x.font = '700 ' + fsN + 'px ' + FONT; x.fillStyle = '#F5B800';
    x.fillText(n + ' pipa' + (satu ? ' ' + namaUkuran(st.lihat).toLowerCase() : ''), pad, y);
    y += fsN;
    if (lines.length) {
      y += Math.round(pad * 0.5);
      x.font = '500 ' + fsT + 'px ' + FONT; x.fillStyle = '#F1F2F0';
      lines.forEach((ln, i) => x.fillText(ln, pad, y + i * lh));
      y += lines.length * lh;
    }
    y += Math.round(pad * 0.5);
    x.font = '400 ' + fsD + 'px ' + FONT; x.fillStyle = '#A9AEB3';
    x.fillText(new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) + '  ·  ' + modeLabel(), pad, y);

    const nama = 'hitung-pipa-' + n + (satu ? slug(namaUkuran(st.lihat)) : '') + slug(note) + '-' + stamp();
    if (st.vid) c.toBlob((bl) => download(bl, nama + '.png'), 'image/png');
    else c.toBlob((bl) => download(bl, nama + '.jpg'), 'image/jpeg', 0.92);       // foto besar: JPG supaya ringan dikirim
  });

  async function download(blob, name) {
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (ios && navigator.canShare) {
      const f = new File([blob], name, { type: blob.type });
      if (navigator.canShare({ files: [f] })) {
        try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; }
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  /* ---------- mulai ---------- */

  refreshUI(); renderHist();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    /* Model di CPU baru boleh memakai beberapa inti setelah halaman dibuka lewat sw.js. Di kunjungan pertama halaman
       dibuka ulang sekali begitu sw.js aktif; tidak dilakukan kalau foto atau video sudah atau sedang dipilih. */
    const input = [el.inCam, el.inGal, el.inVid, el.inVidCam]; let memilih = false;
    const bukaUlang = () => {
      if (window.crossOriginIsolated || !navigator.serviceWorker.controller || memilih || st.src || st.vid) return;
      try { if (sessionStorage.getItem('dibuka-ulang')) return; sessionStorage.setItem('dibuka-ulang', '1'); } catch (e) { return; }
      location.reload();
    };
    input.forEach((i) => { i.addEventListener('click', () => { memilih = true; }); i.addEventListener('cancel', () => { memilih = false; bukaUlang(); }); });
    navigator.serviceWorker.addEventListener('controllerchange', bukaUlang);
    navigator.serviceWorker.register('sw.js').then(bukaUlang).catch(() => {});
  }
  window.__hitungPipa = { st, run, total, setZoom, prepareML, loadVideo }; // untuk pengujian
})();
