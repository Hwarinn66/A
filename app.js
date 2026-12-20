/* app.js: antarmuka Hitung pipa. Semua pemrosesan di perangkat, tidak ada permintaan jaringan. */
(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const el = {
    empty: $('#empty'), stage: $('#stage'), cv: $('#cv'), busy: $('#busy'),
    inCam: $('#inCam'), inGal: $('#inGal'), btnCam: $('#btnCam'), btnGal: $('#btnGal'), btnNew: $('#btnNew'),
    panel: $('#panel'), colorBox: $('#colorBox'), chips: $('#chips'),
    tools: Array.from(document.querySelectorAll('.tool[data-tool]')), btnMask: $('#btnMask'), hint: $('#hint'),
    btnRun: $('#btnRun'), msg: $('#msg'), count: $('#count'), detail: $('#detail'),
    note: $('#note'), btnSave: $('#btnSave'), btnPng: $('#btnPng'),
    autoSize: $('#autoSize'), sizeBox: $('#sizeBox'), size: $('#size'), sizeOut: $('#sizeOut'),
    sens: $('#sens'), sensOut: $('#sensOut'), res: $('#res'),
    hist: $('#hist'), histList: $('#histList'), btnCsv: $('#btnCsv'), btnClear: $('#btnClear')
  };

  const st = {
    src: null, srcUrl: null, work: null, w: 0, h: 0,
    mode: 'cap', colorMode: 'auto', samples: [],
    roi: null, draft: null, tool: null,
    auto: [], removed: new Set(), added: [], radius: null, counted: false,
    showMask: false, maskCanvas: null, busy: false
  };

  const HINTS = {
    area: 'Seret di foto untuk memilih area hitung. Ketuk sekali untuk menghapus area.',
    add: 'Ketuk di foto tempat pipa yang terlewat.',
    del: 'Ketuk lingkaran yang salah untuk menghapusnya.',
    pick: 'Ketuk satu pelindung pipa di foto untuk mengambil warnanya. Bisa lebih dari satu warna.'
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
    if (st.srcUrl) URL.revokeObjectURL(st.srcUrl);
    st.src = img; st.srcUrl = url;
    resetResults(true);
    buildWork();
    el.empty.hidden = true; el.stage.hidden = false; el.panel.hidden = false; el.hist.hidden = false;
    refreshUI(); render();
    el.stage.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function buildWork() {
    const W = Math.min(+el.res.value, st.src.naturalWidth);
    const s = W / st.src.naturalWidth;
    const c = document.createElement('canvas');
    c.width = W; c.height = Math.round(st.src.naturalHeight * s);
    c.getContext('2d', { willReadFrequently: true }).drawImage(st.src, 0, 0, c.width, c.height);
    st.work = c; st.w = c.width; st.h = c.height;
    el.cv.width = st.w; el.cv.height = st.h;
    st.maskCanvas = null;
  }

  function resetResults(full) {
    st.auto = []; st.removed = new Set(); st.added = []; st.radius = null; st.counted = false;
    if (full) { st.samples = []; st.roi = null; st.draft = null; st.showMask = false; el.btnMask.setAttribute('aria-pressed', 'false'); }
    updateTally();
  }

  /* ---------- gambar ---------- */

  function render() {
    if (!st.work) return;
    const ctx = el.cv.getContext('2d');
    ctx.drawImage(st.work, 0, 0);

    if (st.showMask) {
      const mc = getMaskCanvas();
      if (mc) ctx.drawImage(mc, 0, 0);
    }

    const roi = st.draft || st.roi;
    if (roi) {
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,.5)';
      ctx.beginPath();
      ctx.rect(0, 0, st.w, st.h);
      ctx.rect(roi.x, roi.y, roi.w, roi.h);
      ctx.fill('evenodd');
      ctx.setLineDash([10, 6]);
      ctx.lineWidth = Math.max(3, st.w / 260);
      ctx.strokeStyle = '#F5B800';
      ctx.strokeRect(roi.x, roi.y, roi.w, roi.h);
      ctx.restore();
    }

    const lw = Math.max(2, st.w / 330);
    ctx.lineWidth = lw;
    ctx.strokeStyle = '#2BE37A';
    st.auto.forEach((c, i) => {
      if (st.removed.has(i)) return;
      ctx.setLineDash(c.fill ? [lw * 2.5, lw * 1.5] : []);   // putus-putus = pipa yang masuk ke dalam
      ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.stroke();
    });
    ctx.setLineDash([]);
    ctx.strokeStyle = '#3AA0FF';
    st.added.forEach((c) => {
      ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.stroke();
    });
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
  function maskKey() { return st.colorMode + '|' + st.samples.map(s => s.h.toFixed(0) + s.s.toFixed(2)).join(',') + '|' + st.w; }

  /* ---------- hitung ---------- */

  function detectOptions() {
    return {
      mode: st.mode,
      colorMode: st.colorMode,
      samples: st.samples,
      roi: st.roi,
      radius: el.autoSize.checked ? null : (+el.size.value / 100) * st.w,
      sens: +el.sens.value / 100
    };
  }

  async function run() {
    if (!st.work || st.busy) return;
    if (st.colorMode === 'samples' && st.mode === 'cap' && !st.samples.length) {
      showMsg('Ketuk satu pelindung di foto dulu untuk mengambil warnanya, atau pilih warna Otomatis.');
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
        st.auto = res.circles; st.removed = new Set(); st.added = [];
        st.radius = res.radius; st.counted = true; st.ms = performance.now() - t0;
        if (!res.circles.length) showMsg('Tidak ada pipa yang terdeteksi. Coba naikkan sensitivitas atau pilih warna pelindung dari foto.');
      }
    } catch (e) {
      showMsg('Perhitungan gagal. Coba turunkan ketelitian foto di Pengaturan lanjutan.');
    }
    setBusy(false); updateTally(); render();
  }

  function setBusy(b) {
    st.busy = b;
    el.busy.classList.toggle('on', b);
    el.btnRun.disabled = b;
    el.btnRun.textContent = b ? 'Menghitung' : (st.counted ? 'Hitung ulang' : 'Hitung pipa');
  }

  function total() { return st.auto.length - st.removed.size + st.added.length; }

  function updateTally() {
    el.count.textContent = String(total());
    if (!st.counted) { el.detail.textContent = 'Belum dihitung'; el.btnRun.textContent = 'Hitung pipa'; return; }
    const dalam = st.auto.filter((c, i) => c.fill && !st.removed.has(i)).length;
    const parts = [st.auto.length + ' terdeteksi' + (dalam ? ' (' + dalam + ' masuk ke dalam)' : '')];
    if (st.added.length) parts.push('+' + st.added.length + ' ditambah');
    if (st.removed.size) parts.push('−' + st.removed.size + ' dihapus');
    el.detail.textContent = parts.join(', ');
    el.btnRun.textContent = 'Hitung ulang';
  }

  /* ---------- interaksi di foto ---------- */

  function toCanvas(ev) {
    const r = el.cv.getBoundingClientRect();
    return { x: (ev.clientX - r.left) * el.cv.width / r.width, y: (ev.clientY - r.top) * el.cv.height / r.height };
  }

  let drag = null;
  el.cv.addEventListener('pointerdown', (ev) => {
    if (!st.work) return;
    const p = toCanvas(ev);
    drag = { x0: p.x, y0: p.y, x: p.x, y: p.y, id: ev.pointerId, moved: false };
    if (st.tool === 'area') { el.cv.setPointerCapture(ev.pointerId); st.draft = { x: p.x, y: p.y, w: 0, h: 0 }; }
  });
  el.cv.addEventListener('pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const p = toCanvas(ev);
    drag.x = p.x; drag.y = p.y;
    if (Math.hypot(p.x - drag.x0, p.y - drag.y0) > st.w / 60) drag.moved = true;
    if (st.tool === 'area') {
      st.draft = { x: Math.min(drag.x0, p.x), y: Math.min(drag.y0, p.y), w: Math.abs(p.x - drag.x0), h: Math.abs(p.y - drag.y0) };
      render();
    }
  });
  el.cv.addEventListener('pointercancel', () => { drag = null; if (st.draft) { st.draft = null; render(); } });
  el.cv.addEventListener('pointerup', (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (st.tool === 'area') {
      const dr = st.draft; st.draft = null;
      st.roi = (d.moved && dr && dr.w > st.w / 12 && dr.h > st.w / 12) ? dr : null;
      st.maskCanvas = null; render(); return;
    }
    if (d.moved) return;
    const p = toCanvas(ev);
    if (st.tool === 'add') addCircle(p);
    else if (st.tool === 'del') delCircle(p);
    else if (st.mode === 'cap' && st.colorMode === 'samples') pickColor(p);
  });

  function addCircle(p) {
    const r = st.radius || (el.autoSize.checked ? 0.02 * st.w : (+el.size.value / 100) * st.w);
    st.added.push({ x: p.x, y: p.y, r });
    st.counted = true; updateTally(); render();
  }

  function delCircle(p) {
    let best = null, bd = Infinity;
    st.auto.forEach((c, i) => {
      if (st.removed.has(i)) return;
      const d = Math.hypot(c.x - p.x, c.y - p.y);
      if (d < c.r * 1.1 && d < bd) { bd = d; best = { auto: i }; }
    });
    st.added.forEach((c, i) => {
      const d = Math.hypot(c.x - p.x, c.y - p.y);
      if (d < c.r * 1.1 && d < bd) { bd = d; best = { added: i }; }
    });
    if (!best) return;
    if (best.auto != null) st.removed.add(best.auto); else st.added.splice(best.added, 1);
    updateTally(); render();
  }

  function pickColor(p) {
    if (st.samples.length >= 4) { showMsg('Maksimal 4 warna. Ketuk warna di atas foto untuk menghapusnya.'); return; }
    const id = st.work.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, st.w, st.h);
    const c = PipaDetector.sampleColor(id, Math.round(p.x), Math.round(p.y), 5);
    st.samples.push(c); st.maskCanvas = null;
    renderChips(); render();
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
    el.sizeBox.hidden = el.autoSize.checked;
    el.sizeOut.textContent = (+el.size.value).toFixed(1) + '% lebar foto';
    el.sensOut.textContent = el.sens.value + '%';
    el.tools.forEach((b) => b.setAttribute('aria-pressed', String(st.tool === b.dataset.tool)));
    el.cv.className = st.tool === 'area' ? 'drawing' : st.tool === 'add' ? 'addmode' : st.tool === 'del' ? 'delmode'
      : (st.mode === 'cap' && st.colorMode === 'samples') ? 'pick' : '';
    el.hint.textContent = st.tool ? HINTS[st.tool] : (st.mode === 'cap' && st.colorMode === 'samples') ? HINTS.pick : '';
    renderChips();
  }

  document.querySelectorAll('input[name="color"]').forEach((r) => r.addEventListener('change', () => {
    st.colorMode = r.value; st.maskCanvas = null; refreshUI(); render();
  }));
  el.tools.forEach((b) => b.addEventListener('click', () => {
    st.tool = st.tool === b.dataset.tool ? null : b.dataset.tool; refreshUI();
  }));
  el.btnMask.addEventListener('click', () => {
    st.showMask = !st.showMask; el.btnMask.setAttribute('aria-pressed', String(st.showMask)); render();
  });
  el.autoSize.addEventListener('change', refreshUI);
  el.size.addEventListener('input', refreshUI);
  el.sens.addEventListener('input', refreshUI);
  el.res.addEventListener('change', () => {
    if (!st.src) return;
    st.roi = null; st.samples = []; resetResults(false); buildWork(); refreshUI(); render();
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
      const t = document.createElement('span'); t.className = 't'; t.textContent = h.note || 'Tanpa catatan';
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
    a.push({ t: Date.now(), n: total(), note: el.note.value.trim() });
    if (a.length > 200) a.shift();
    if (!storeHist(a)) showMsg('Riwayat tidak bisa disimpan di browser ini. Unduh gambar hasilnya sebagai catatan.');
    else { el.btnSave.textContent = 'Tersimpan'; setTimeout(() => { el.btnSave.textContent = 'Simpan hasil'; }, 1400); }
    renderHist();
  });

  el.btnCsv.addEventListener('click', () => {
    const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
    const rows = [['waktu', 'jumlah', 'catatan'].join(',')].concat(loadHist().map((h) =>
      [q(new Date(h.t).toISOString()), h.n, q(h.note || '')].join(',')));
    download(new Blob(['\ufeff' + rows.join('\n')], { type: 'text/csv;charset=utf-8' }), 'riwayat-hitung-pipa.csv');
  });
  el.btnClear.addEventListener('click', () => {
    if (confirm('Hapus semua riwayat di HP ini?')) { storeHist([]); renderHist(); }
  });

  el.btnPng.addEventListener('click', () => {
    if (!st.work) return;
    const c = document.createElement('canvas'); c.width = st.w; c.height = st.h;
    const x = c.getContext('2d'); x.drawImage(el.cv, 0, 0);
    const label = total() + ' pipa', fs = Math.round(st.w / 14);
    x.font = '700 ' + fs + 'px Bahnschrift, "Arial Narrow", system-ui, sans-serif';
    const tw = x.measureText(label).width, pad = fs * 0.3;
    x.fillStyle = '#2A2E33'; x.fillRect(0, 0, tw + pad * 2, fs + pad * 1.6);
    x.fillStyle = '#F5B800'; x.textBaseline = 'top'; x.fillText(label, pad, pad * 0.8);
    c.toBlob((b) => download(b, 'hitung-pipa-' + total() + '-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '') + '.png'), 'image/png');
  });

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  /* ---------- mulai ---------- */

  refreshUI(); renderHist(); el.hist.hidden = false;
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  window.__hitungPipa = { st, run, total }; // untuk pengujian
})();
