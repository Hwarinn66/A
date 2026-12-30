# Model pipa

Folder ini berisi model machine learning untuk menghitung semua pipa: berpelindung, polos, atau campuran.
Situs memakai berkas **`model/pipa.onnx`**. `pipa-ringan.onnx` adalah versi 8 bit dari berkas yang sama untuk HP yang lambat;
buat ulang dengan `python alat/ringan.py folder_gambar` setiap kali `pipa.onnx` diganti (kalau belum, berkas itu diabaikan).

## Model yang terpasang sekarang

- YOLO11n, satu kelas `pipa`, masukan 960 x 960, keluaran `[1, 5, 18900]` (NMS dikerjakan di `ml.js`).
- Dilatih dari 51 foto dan 142 gambar video (30 Desember 2026), termasuk 14 foto tumpukan tidak rata yang banyak pipanya terlihat setengah.
- Diuji pada 17 foto (3.901 pipa) yang tidak ikut dilatih, potongan otomatis: 68 pipa terlewat, 23 kotak lebih. Model sebelumnya: 141 terlewat, 11 kotak lebih.
- Khusus pipa yang tertutup pipa lain sedikitnya 30%: 34 dari 164 terlewat. Model sebelumnya: 78 dari 164.
- `ml.js` membuang kotak yang bukan pipa (tanah, palang, celah antarpipa, tulisan), tetapi menerima pipa berukuran lain di tumpukan campuran. Aturannya di fungsi `saring`.
- Model dibuat dengan Ultralytics, yang berlisensi AGPL-3.0.

Pipa berpelindung dan polos dilatih bersama dalam satu kelas `pipa`, tidak dipisah. Untuk melatih ulang dengan data baru, gabungkan foto dan label lama dengan yang baru, lalu ikuti langkah di bawah dengan `imgsz=960`.

Model dijalankan di HP pengguna (GPU HP lewat WebGPU, atau CPU HP lewat WebAssembly).
Tidak ada server, dan foto tidak dikirim ke mana pun.

## Langkah singkat

1. Latih model deteksi Ultralytics (YOLO11, YOLO26, atau YOLOv8) dengan dataset pipa.
2. Ekspor ke ONNX:

   ```bash
   yolo export model=runs/detect/train/weights/last.pt format=onnx imgsz=960 max_det=1000
   ```

3. Ganti nama `best.onnx` menjadi **`pipa.onnx`**, lalu unggah ke folder `model/` di repository ini.
4. Naikkan angka `VERSI` di `sw.js` (mis. `hitung-pipa-v8` menjadi `hitung-pipa-v9`), lalu unggah juga.
5. Buka situs di HP dan pilih foto. Tulisan "Model siap" berarti model sudah terpasang.

Tidak perlu mengubah kode. Nama kelas dan ukuran masukan (`imgsz`) dibaca langsung dari berkas ONNX.

## Contoh di Google Colab

```python
!pip install ultralytics

from ultralytics import YOLO

# yolo11n / yolo26n paling ringan untuk HP. Versi "s" lebih teliti tapi lebih lambat.
model = YOLO('yolo11n.pt')
model.train(data='/content/pipa-dataset/data.yaml', imgsz=960, epochs=120, batch=8)

# ekspor model terbaik
best = YOLO('/content/runs/detect/train/weights/best.pt')
best.export(format='onnx', imgsz=960, max_det=1000)
# hasil: /content/runs/detect/train/weights/best.onnx  -> ganti nama jadi pipa.onnx
```

## Hal yang perlu diperhatikan

- **`imgsz` harus sama dengan saat melatih.** Kalau melatih dengan `imgsz=1280`, ekspor juga dengan `imgsz=1280` (lebih teliti untuk pipa kecil, tapi kira-kira 4 kali lebih lambat di HP).
- **`max_det=1000`** penting untuk YOLO26, karena model YOLO26 berhenti di jumlah deteksi ini. Tumpukan berisi ratusan pipa bisa terpotong kalau dibiarkan 300.
- Jangan pakai `half=True` atau `int8=True`. Biarkan `dynamic` dan `nms` bawaan.
- Ukuran berkas: model `n` sekitar 10 MB, model `s` sekitar 36 MB. Unggah lewat halaman GitHub hanya bisa sampai 25 MB per berkas. Berkas yang lebih besar diunggah dengan `git push` atau GitHub Desktop.
- Model diunduh sekali ke HP saat pertama kali menghitung, lalu tersimpan untuk dipakai tanpa sinyal. Kalau `pipa.onnx` diganti, HP mengambil versi baru begitu ada sinyal.

## Format yang dikenali

| Model | Bentuk keluaran |
|---|---|
| YOLOv8, YOLO11, YOLO26 (ekspor biasa) | `[1, 4 + jumlah kelas, N]` |
| YOLO26 end-to-end, atau ekspor `nms=True` | `[1, N, 6]` |
| YOLOv5 | `[1, N, 5 + jumlah kelas]` |

Semua kelas dihitung sebagai pipa. Kalau model punya lebih dari satu kelas dan hanya sebagian yang ingin dihitung,
isi `classes` saat memanggil `PipaML.detect` di `app.js`.

Nama berkas model bisa diganti di bagian atas `ml.js` (`CFG.model`).

## Pengaturan di situs

Di **Pengaturan lanjutan**:

- **Sensitivitas**: 50% sama dengan ambang keyakinan 0,40 (paling pas pada foto uji). Naikkan bila ada pipa yang terlewat, turunkan bila ada deteksi palsu.
- **Potongan foto**: *Otomatis* melihat foto utuh dulu. Bila pipanya kecil di masukan model, foto dihitung ulang dalam 2 × 2 atau 3 × 3 potongan yang saling tumpang-tindih, sehingga pipa terlihat lebih besar oleh model. Hasilnya lebih teliti tapi beberapa kali lebih lama. *Utuh* paling cepat, dan *2 × 2* atau *3 × 3* memaksa jumlah potongan.
- **Prosesor**: *Otomatis* memakai GPU HP bila browser mendukung WebGPU, dan CPU HP bila tidak. Pilih *CPU HP saja* bila hasil di GPU terasa aneh atau lambat.

## Melatih dengan potongan video

Model baru untuk video cukup menggantikan `model/pipa.onnx`; tidak ada kode yang perlu diubah. `video.js` mencoba tiga ukuran frame saat mulai dan memakai yang paling cocok dengan model.

- Ambil 1 frame tiap 0,5 sampai 1 detik, jangan semua frame.
- Campurkan dengan foto lama, dalam satu model dan satu kelas `pipa`, supaya mode foto tidak menurun.
- Pisahkan data uji per tumpukan, bukan per frame.
