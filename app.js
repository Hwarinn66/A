/* app.js: antarmuka Hitung pipa. Semua pemrosesan di perangkat, tidak ada permintaan jaringan. */
(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const el = {
    empty: $('#empty'), stage: $('#stage'), cv: $('#cv'), busy: $('#busy'),
    inCam: $('#inCam'), inGal: $('#inGal'), btnCam: $('#btnCam'), btnGal: $('#btnGal'), btnNew: $('#btnNew'),
    panel: $('#panel'), colorBox: $('#colorBox'), chips: $('#chips'), swatches: $('#swatches'),
    tools: Array.from(document.querySelectorAll('.tool[data-tool]')), btnMask: $('#btnMask'), hint: $('#hint'),
    btnUndo: $('#btnUndo'), btnClearArea: $('#btnClearArea'), btnZoomIn: $('#btnZoomIn'), btnZoomOut: $('#btnZoomOut'),
    btnRun: $('#btnRun'), msg: $('#msg'), count: $('#count'), detail: $('#detail'),
    note: $('#note'), btnSave: $('#btnSave'), btnPng: $('#btnPng'),
    autoSize: $('#autoSize'), sizeBox: $('#sizeBox'), size: $('#size'), sizeOut: $('#sizeOut'),
    sens: $('#sens'), sensOut: $('#sensOut'), res: $('#res'),
    hist: $('#hist'), histList: $('#histList'), btnCsv: $('#btnCsv'), btnClear: $('#btnClear'),
    kinds: Array.from(document.querySelectorAll('input[name="kind"]')), mlStatus: $('#mlStatus'),
    toolsBox: $('.tools'), mlAdv: $('#mlAdv'), methodBox: $('#methodBox'),
    methods: Array.from(document.querySelectorAll('input[name="method"]')), mlTiles: $('#mlTiles'), mlDev: $('#mlDev'), autoSizeRow: $('#autoSizeRow'),
    inVid: $('#inVid'), inVidCam: $('#inVidCam'), btnVid: $('#btnVid'), btnVidCam: $('#btnVidCam'), btnVid2: $('#btnVid2'), btnBatal: $('#btnBatal'),
    vidNote: $('#vidNote'), waktu: $('#waktu'), vidBox: $('#vidBox'), vidOpen: $('#vidOpen'), vidWrap: $('#vidWrap'), vidEl: $('#vidEl'), vidCv: $('#vidCv'), vidN: $('#vidN'),
    btnMp4: $('#btnMp4'), vidMsg: $('#vidMsg'), vidProses: $('#vidProses'), vidMaju: $('#vidMaju'), vidStop: $('#vidStop'),
    tilesRow: $('#tilesRow'), resRow: $('#resRow')
  };

  const KIND_KEY = 'hitung-pipa-jenis';
  const METHOD_KEY = 'hitung-pipa-cara';
  function savedMethod() { try { return localStorage.getItem(METHOD_KEY) === 'warna' ? 'warna' : 'ml'; } catch (e) { return 'ml'; } }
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
  function savedKind() { try { return localStorage.getItem(KIND_KEY) === 'bare' ? 'bare' : 'coated'; } catch (e) { return 'coated'; } }

  const st = {
    kind: savedKind(),            // 'coated' = berpelindung, 'bare' = polos
    method: savedMethod(),        // berpelindung: 'ml' = model ML, 'warna' = algoritma klasik berdasarkan warna
    src: null, srcUrl: null, work: null, w: 0, h: 0,
    colorMode: color0.mode, presets: color0.presets, samples: [],
    roi: null, tool: null,
    auto: [], removed: new Set(), added: [], radius: null, counted: false,
    showMask: false, maskCanvas: null, busy: false,
    undo: [], z: { s: 1, tx: 0, ty: 0 },
    vid: null                     // hitung dari video: { v, R (hasil), titik, batal }
  };

  const HINTS = {
    area: 'Seret di foto untuk membuat kotak area hitung.',
    areaEdit: 'Geser kotak dari bagian dalamnya. Tarik sudut atau sisinya untuk mengubah ukuran.',
    add: 'Ketuk di foto tempat pipa yang terlewat.',
    del: 'Ketuk lingkaran yang salah untuk menghapusnya.',
    pick: 'Ketuk satu pelindung pipa di foto untuk mengambil warnanya. Bisa lebih dari satu warna.',
    preset: 'Ketuk warna pelindung yang ada di tumpukan. Boleh lebih dari satu.',
    vid: 'Kalau ada blok lain di sebelahnya, ketuk satu pipa di blok yang mau dihitung. Boleh dilewati.',
    vidPilih: 'Blok dipilih. Ketuk pipa lain untuk mengganti.',
    vidArea: 'Seret di peta untuk membuat kotak. Hanya pipa di dalam kotak yang dihitung.',
    idle: 'Cubit foto dengan dua jari, atau pakai tombol +, untuk memperbesar.'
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
    el.empty.hidden = true; el.stage.hidden = false; el.panel.hidden = false; el.hist.hidden = false;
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
    st.auto = []; st.removed = new Set(); st.added = []; st.radius = null; st.counted = false; st.undo = [];
    if (full) { st.recountOnColor = false; st.samples = []; st.roi = null; st.showMask = false; el.btnMask.setAttribute('aria-pressed', 'false'); }
    updateTally();
  }

  /* ---------- gambar ---------- */

  function render() {
    if (!st.work) return;
    const ctx = el.cv.getContext('2d');
    ctx.drawImage(st.work, 0, 0);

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

    const lw = Math.max(1, Math.max(2, st.w / 330) / Math.sqrt(z));
    ctx.lineWidth = lw;
    ctx.strokeStyle = '#2BE37A';
    st.auto.forEach((c, i) => {
      if (st.removed.has(i)) return;
      ctx.setLineDash(c.fill ? [lw * 2.5, lw * 1.5] : []);   // putus-putus = pipa yang masuk ke dalam
      ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.stroke();
    });
    ctx.setLineDash([]);
    if (st.vid) nomorPeta(ctx, z);
    ctx.strokeStyle = '#3AA0FF';
    st.added.forEach((c) => {
      ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.stroke();
    });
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
      const t0 = performance.now();
      const res = PipaDetector.detect(id, detectOptions());
      if (res.error) {
        showMsg('Ukuran pipa tidak terdeteksi. Buka Pengaturan lanjutan, matikan ukuran otomatis, dan atur ukuran pipa.');
      } else {
        st.auto = res.circles; st.removed = new Set(); st.added = []; st.undo = [];
        st.radius = res.radius; st.counted = true; st.ms = performance.now() - t0;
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

  /* ---------- pipa polos: model machine learning di HP ---------- */

  // Pipa polos selalu memakai model; pipa berpelindung memakai model kecuali dipilih "Warna"
  function usesML() { return !!st.vid || st.kind === 'bare' || st.method === 'ml'; }

  // sensitivitas 0..100% -> ambang keyakinan model. 50% = 0,40: pada foto uji yang tidak ikut
  // dilatih, ambang 0,35-0,45 memberi hitungan paling dekat dengan jumlah sebenarnya.
  function mlConf() { return Math.max(0.05, 0.8 * (1 - +el.sens.value / 100)); }

  function backendLabel(i) {
    if (!i) return '';
    if (i.backend === 'webgpu') return 'GPU HP';
    return i.threads > 1 ? 'CPU HP, ' + i.threads + ' inti' : 'CPU HP';
  }

  function mlErrorText(e) {
    const c = e && e.code;
    if (c === 'missing') return 'Model belum dipasang. Taruh berkas pipa.onnx di folder model (lihat model/README.md), lalu buka ulang halaman ini.' + (st.kind === 'coated' ? ' Sementara itu pilih Cara hitung: Warna.' : '');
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

  // muat model di latar belakang begitu mode polos dipilih, supaya Hitung pipa langsung jalan
  let mlPrep = null;
  function prepareML() {
    const dev = el.mlDev.value;
    if (PipaML.loaded && PipaML.info.want === dev) { mlReady(); return Promise.resolve(PipaML.info); }
    if (mlPrep && mlPrep.dev === dev) return mlPrep.p;
    setMlStatus('Menyiapkan model');
    const p = PipaML.load({
      device: dev,
      onProgress: (f) => setMlStatus('Mengunduh model ' + Math.round(f * 100) + '%')
    }).then((i) => { mlReady(); return i; }, (e) => { setMlStatus(mlShortError(e), 'bad'); throw e; })
      .finally(() => { if (mlPrep && mlPrep.p === p) mlPrep = null; });
    mlPrep = { dev, p };
    return p;
  }
  function mlReady() {
    const i = PipaML.info;
    setMlStatus('Model siap, berjalan di ' + backendLabel(i) + '. Foto tidak dikirim ke mana pun.', 'ok');
  }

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
      st.auto = res.boxes.map((b) => ({
        x: (b.x1 + b.x2) / 2 / k, y: (b.y1 + b.y2) / 2 / k,
        r: ((b.x2 - b.x1) + (b.y2 - b.y1)) / 4 / k, score: b.score
      }));
      st.removed = new Set(); st.added = []; st.undo = [];
      const rs = st.auto.map((c) => c.r).sort((a, b) => a - b);
      st.radius = rs.length ? rs[rs.length >> 1] : null;
      st.counted = true; st.ms = res.ms; st.mlUsed = backendLabel(PipaML.info);
      if (!st.auto.length) {
        showMsg('Tidak ada pipa yang terdeteksi. Coba naikkan sensitivitas, atau pilih potongan foto 2 × 2 bila pipanya kecil.');
      }
    } catch (e) {
      showMsg(mlErrorText(e));
    }
    setBusy(false); updateTally(); refreshUI(); render();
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

  function rincianWaktu(R) {
    const d = (ms) => (ms / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 }), w = R.waktu;
    return 'Rincian waktu (detik): menyiapkan ' + d(w.pilih) + ', model ' + d(w.model) + ', menunggu video ' + d(w.baca) + ', menyusun peta ' + d(w.peta) + ', memeriksa peta ' + d(w.periksa) +
      (w.kotak ? ', merapikan kotak ' + d(w.kotak) : '') + (w.simpan ? ', membuat video ' + d(w.simpan) : '') + '. ' + R.frames.length + ' potongan video.';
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
      st.counted = true; st.ms = R.ms; st.mlUsed = backendLabel(PipaML.info);
      el.vidEl.src = V.v.url; el.waktu.textContent = rincianWaktu(R); R.rapi.then(() => { if (st.vid === V && V.R === R) el.waktu.textContent = rincianWaktu(R); });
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
    const n = total(), note = el.note.value.trim(), kunci = JSON.stringify([daftarPipa(), note, st.kind]), mb = (b) => (b.size / 1048576).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' MB';
    const unduh = (h) => { download(h.blob, 'hitung-pipa-' + n + slug(note) + '-' + stamp() + '.' + h.ext); pesanVideo('Video tersimpan (' + mb(h.blob) + '). Cari di folder Download atau galeri HP.'); };
    if (V.hasilVideo && V.hasilVideo.kunci === kunci) { unduh(V.hasilVideo); return; }       // belum ada yang berubah: tidak perlu dibuat lagi
    pesanVideo(''); if (!await tungguKotak(el.btnMp4) || st.busy) return;
    const batal = V.simpan = { ya: false }; st.busy = true; el.btnRun.disabled = el.vidOpen.disabled = el.btnMp4.disabled = true;
    berhentiPantau(); el.vidEl.pause(); bukaPemutar(); vCtl.hidden = true; el.vidProses.hidden = false; el.vidMaju.value = 0; ukurKanvas(el.vidEl.videoWidth || V.v.w, el.vidEl.videoHeight || V.v.h);
    pesanVideo('Biarkan halaman ini terbuka sampai selesai.');
    let kunciLayar = null; try { kunciLayar = await navigator.wakeLock.request('screen'); } catch (e) { /* layar boleh padam, abaikan */ }
    try {
      const x = el.vidCv.getContext('2d'), D = daftarPipa(), jenis = st.kind === 'bare' ? 'Polos' : 'Berpelindung';
      const h = await Putar.simpan({
        el: el.vidEl, R: V.R, daftar: D, total: n, peta: petaBersih(), batal,
        baris: [note || jenis, new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) + (note ? '  ·  ' + jenis : '')],
        onProgress: (f) => { const p = Math.round(f * 100); el.vidMaju.value = p; el.btnMp4.textContent = 'Menyimpan ' + p + '%'; },
        onGambar: (c, w, h2, m) => { x.drawImage(c, 0, 0, w, h2, 0, 0, el.vidCv.width, el.vidCv.height); el.vidN.textContent = m + ' pipa'; }
      });
      V.hasilVideo = { blob: h.blob, ext: h.ext, kunci }; V.R.waktu.simpan = h.ms; el.waktu.textContent = rincianWaktu(V.R); unduh(V.hasilVideo);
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

  function setKind(k) {
    if (k === st.kind) return;
    st.kind = k;
    try { localStorage.setItem(KIND_KEY, k); } catch (e) { /* abaikan */ }
    el.kinds.forEach((r) => { r.checked = r.value === k; });
    if (st.vid) { refreshUI(); return; }          // dari video: modelnya sama, hanya catatan jenisnya yang berubah
    hideMsg(); resetResults(false); st.tool = null;
    refreshUI(); render();
    if (usesML() && st.work) prepareML().catch(() => {});
  }
  el.kinds.forEach((r) => r.addEventListener('change', () => { if (r.checked) setKind(r.value); }));
  el.mlDev.addEventListener('change', () => { if (usesML() && st.work) prepareML().catch(() => {}); });
  el.methods.forEach((r) => {
    r.checked = r.value === st.method;
    r.addEventListener('change', () => {
      if (!r.checked || r.value === st.method) return;
      st.method = r.value;
      try { localStorage.setItem(METHOD_KEY, st.method); } catch (e) { /* abaikan */ }
      hideMsg(); resetResults(false); st.tool = null; st.maskCanvas = null;
      refreshUI(); render();
      if (usesML() && st.work) prepareML().catch(() => {});
    });
  });

  function total() { return st.auto.length - st.removed.size + st.added.length; }

  function updateTally() {
    el.count.textContent = String(total());
    if (!st.counted) { el.detail.textContent = 'Belum dihitung'; if (!st.busy) el.btnRun.textContent = st.vid ? 'Hitung dari video' : 'Hitung pipa'; return; }
    const dalam = st.auto.filter((c, i) => c.fill && !st.removed.has(i)).length;
    const parts = [st.auto.length + (st.vid ? ' di peta' : ' terdeteksi') + (dalam ? ' (' + dalam + ' masuk ke dalam)' : '')];
    if (st.added.length) parts.push('+' + st.added.length + ' ditambah');
    if (st.removed.size) parts.push('−' + st.removed.size + ' dihapus');
    let txt = parts.join(', ');
    if (!usesML() && st.lightFixed) {
      txt += st.lightFixed === 'kuat' ? '. Warna cahaya dikoreksi kuat, pastikan warna yang dipilih benar' : '. Warna cahaya dikoreksi';
    }
    if (usesML() && st.mlUsed && st.ms != null) {
      txt += '. ' + (st.ms / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' detik di ' + st.mlUsed;
    }
    if (st.vid && st.vid.R && st.vid.R.lain) txt += '. ' + st.vid.R.lain + ' pipa di blok lain tidak dihitung';
    if (st.vid) txt += '. Cocokkan nomor di peta dengan tumpukannya';
    el.detail.textContent = txt;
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
    if (cancelled || d.moved) return;
    const p = toCanvas(ev);
    if (st.vid && !st.vid.R) ketukBlok(p);
    else if (st.tool === 'add') addCircle(p);
    else if (st.tool === 'del') delCircle(p);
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
    const r = st.radius || (el.autoSize.checked ? 0.02 * st.w : (+el.size.value / 100) * st.w);
    st.added.push({ x: p.x, y: p.y, r });
    st.undo.push({ t: 'add' });
    st.counted = true; updateTally(); refreshUI(); render();
  }

  function delCircle(p) {
    const tol = cssToCanvas(18);               // jari lebih besar dari lingkaran kecil
    let best = null, bd = Infinity;
    st.auto.forEach((c, i) => {
      if (st.removed.has(i)) return;
      const d = Math.hypot(c.x - p.x, c.y - p.y);
      if (d < Math.max(c.r * 1.1, tol) && d < bd) { bd = d; best = { auto: i }; }
    });
    st.added.forEach((c, i) => {
      const d = Math.hypot(c.x - p.x, c.y - p.y);
      if (d < Math.max(c.r * 1.1, tol) && d < bd) { bd = d; best = { added: i }; }
    });
    if (!best) return;
    if (best.auto != null) { st.removed.add(best.auto); st.undo.push({ t: 'delAuto', i: best.auto }); }
    else { const c = st.added.splice(best.added, 1)[0]; st.undo.push({ t: 'delAdded', c, i: best.added }); }
    updateTally(); refreshUI(); render();
  }

  el.btnUndo.addEventListener('click', () => {
    const u = st.undo.pop(); if (!u) return;
    if (u.t === 'add') st.added.pop();
    else if (u.t === 'delAuto') st.removed.delete(u.i);
    else if (u.t === 'delAdded') st.added.splice(u.i, 0, u.c);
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
    const bare = usesML();           // tampilan untuk model ML (pipa polos, atau berpelindung cara Model ML)
    const vid = !!st.vid, peta = vid && !!st.vid.R;
    el.stage.classList.toggle('peta', peta);
    el.vidNote.hidden = !vid || peta; el.vidBox.hidden = !peta; el.waktu.hidden = el.btnMp4.hidden = !peta; if (!peta) pesanVideo('');
    el.tilesRow.hidden = el.resRow.hidden = vid;
    el.toolsBox.hidden = vid && !peta;
    el.methodBox.hidden = st.kind !== 'coated' || vid;
    el.colorBox.hidden = bare;
    el.btnMask.hidden = bare;
    el.autoSizeRow.hidden = bare;
    el.sizeBox.hidden = bare || el.autoSize.checked;
    el.mlAdv.hidden = !bare;
    el.toolsBox.classList.toggle('three', bare);
    el.mlStatus.hidden = !bare || !el.mlStatus.textContent;
    el.sizeOut.textContent = (+el.size.value).toFixed(1) + '% lebar foto';
    el.sensOut.textContent = el.sens.value + '%';
    el.tools.forEach((b) => b.setAttribute('aria-pressed', String(st.tool === b.dataset.tool)));
    el.swatches.hidden = st.colorMode !== 'preset';
    el.swatches.querySelectorAll('.sw').forEach((b) => b.setAttribute('aria-pressed', String(st.presets.indexOf(b.dataset.c) >= 0)));
    const pick = st.colorMode === 'samples' && !st.tool && !bare;
    el.cv.className = [
      st.tool === 'area' ? 'drawing' : st.tool === 'add' ? 'addmode' : st.tool === 'del' ? 'delmode' : pick ? 'pick' : st.z.s > 1 ? 'pan' : '',
      (st.tool === 'area' || st.z.s > 1) ? 'lock' : ''      // jangan menggulir halaman saat menggambar atau menggeser foto
    ].join(' ').trim();
    const needColor = !bare && st.colorMode === 'preset' && !st.presets.length;
    el.hint.textContent = vid && !peta ? (st.vid.titik ? HINTS.vidPilih : HINTS.vid)
      : st.tool === 'area' ? (st.roi ? HINTS.areaEdit : vid ? HINTS.vidArea : HINTS.area)
      : st.tool ? HINTS[st.tool] : pick ? HINTS.pick : needColor ? HINTS.preset : st.work ? HINTS.idle : '';
    el.btnUndo.hidden = !st.undo.length;
    el.btnClearArea.hidden = !st.roi;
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
    st.tool = st.tool === b.dataset.tool ? null : b.dataset.tool; refreshUI(); render();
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

  function renderHist() {
    const a = loadHist();
    el.histList.innerHTML = '';
    a.slice().reverse().forEach((h) => {
      const li = document.createElement('li');
      const n = document.createElement('span'); n.className = 'n'; n.textContent = h.n;
      const t = document.createElement('span'); t.className = 't';
      t.textContent = (h.k === 'bare' ? 'Polos. ' : h.k === 'coated' ? 'Berpelindung. ' : '') + (h.v ? 'Video. ' : '') + (h.note || 'Tanpa catatan');
      const m = document.createElement('span'); m.className = 'm';
      m.textContent = new Date(h.t).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
      li.append(n, t, m); el.histList.appendChild(li);
    });
    el.btnCsv.hidden = el.btnClear.hidden = !a.length;
    if (!a.length) { const li = document.createElement('li'); li.textContent = 'Belum ada hasil tersimpan.'; el.histList.appendChild(li); }
  }

  el.btnSave.addEventListener('click', () => {
    if (!st.counted) { showMsg('Hitung pipa dulu, lalu simpan hasilnya.'); return; }
    hideMsg();
    const a = loadHist();
    a.push({ t: Date.now(), n: total(), note: el.note.value.trim(), k: st.kind, v: st.vid ? 1 : 0 });
    if (a.length > 200) a.shift();
    if (!storeHist(a)) showMsg('Riwayat tidak bisa disimpan di browser ini. Unduh gambar hasilnya sebagai catatan.');
    else { el.btnSave.textContent = 'Tersimpan'; setTimeout(() => { el.btnSave.textContent = 'Simpan hasil'; }, 1400); }
    renderHist();
  });

  el.btnCsv.addEventListener('click', () => {
    const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
    const jenis = (k) => k === 'bare' ? 'polos' : k === 'coated' ? 'berpelindung' : '';
    const rows = [['waktu', 'jumlah', 'jenis', 'catatan'].join(',')].concat(loadHist().map((h) =>
      [q(new Date(h.t).toISOString()), h.n, jenis(h.k), q(h.note || '')].join(',')));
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
    if (st.vid) return (st.kind === 'bare' ? 'Polos' : 'Berpelindung') + ' (dari video, model ML)';
    if (st.kind === 'bare') return 'Polos (model ML)';
    if (st.method === 'ml') return 'Berpelindung (model ML)';
    const nm = (k) => PipaDetector.PRESETS[k].nama.replace('\u200B', '');
    if (st.colorMode === 'preset') return 'Berpelindung, warna ' + st.presets.map(nm).join(' + ');
    if (st.colorMode === 'samples') return 'Berpelindung, warna dari foto';
    return 'Berpelindung, warna Otomatis';
  }

  // foto atau peta dengan lingkaran dan nomor, tanpa pegangan kotak dan dengan garis ukuran normal
  function petaBersih() {
    const keepTool = st.tool, keepZ = st.z, c = document.createElement('canvas');
    st.tool = null; st.z = { s: 1, tx: 0, ty: 0 }; render(); c.width = st.w; c.height = st.h; c.getContext('2d').drawImage(el.cv, 0, 0);
    st.tool = keepTool; st.z = keepZ; render(); return c;
  }
  const slug = (note) => note ? '-' + note.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) : '';

  /* Gambar yang disimpan: foto dengan lingkaran, lalu pita di bawahnya berisi
     jumlah pipa, catatan, dan waktu. Pita di bawah foto supaya tidak menutupi pipa. */
  el.btnPng.addEventListener('click', () => {
    if (!st.work) return;
    const w = st.w, pad = Math.round(w * 0.03);
    const fsN = Math.round(w / 13), fsT = Math.round(w / 30), fsD = Math.round(w / 42);
    const FONT = 'Bahnschrift, "DIN Alternate", "Roboto Condensed", "Arial Narrow", system-ui, sans-serif';
    const tmp = document.createElement('canvas').getContext('2d');
    tmp.font = '500 ' + fsT + 'px ' + FONT;
    const note = el.note.value.trim();
    const lines = note ? wrapText(tmp, note, w - pad * 2, 4) : [];
    const lh = Math.round(fsT * 1.3);
    const band = pad + fsN + (lines.length ? Math.round(pad * 0.5) + lines.length * lh : 0) + Math.round(pad * 0.5) + fsD + pad;

    const c = document.createElement('canvas'); c.width = w; c.height = st.h + band;
    const x = c.getContext('2d');
    x.drawImage(petaBersih(), 0, 0);

    const y0 = st.h;
    x.fillStyle = '#2A2E33'; x.fillRect(0, y0, w, band);
    x.fillStyle = '#F5B800'; x.fillRect(0, y0, w, Math.max(4, Math.round(w / 200)));   // garis kuning pemisah
    x.textBaseline = 'top';
    let y = y0 + pad;
    x.font = '700 ' + fsN + 'px ' + FONT; x.fillStyle = '#F5B800';
    x.fillText(total() + ' pipa', pad, y);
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

    c.toBlob((bl) => download(bl, 'hitung-pipa-' + total() + slug(note) + '-' + stamp() + '.png'), 'image/png');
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

  el.kinds.forEach((r) => { r.checked = r.value === st.kind; });
  refreshUI(); renderHist(); el.hist.hidden = false;
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  window.__hitungPipa = { st, run, total, setZoom, setKind, prepareML, loadVideo }; // untuk pengujian
})();
