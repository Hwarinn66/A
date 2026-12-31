# Hitung pipa

Situs statis untuk menghitung ujung pipa dari foto. Seluruh perhitungan berjalan di browser HP, tanpa server, dan foto tidak dikirim ke mana pun.

## Isi folder

| Berkas | Fungsi |
|---|---|
| `index.html`, `style.css` | Halaman dan tampilan |
| `app.js` | Antarmuka: foto, batasi area, tambah/hapus pipa, riwayat |
| `ml.js` | Deteksi semua pipa (berpelindung, polos, atau campuran) dengan model machine learning, dijalankan di GPU atau CPU HP |
| `ukuran.js` | Membagi pipa campuran menurut ukuran (inci) yang ditulis pengguna |
| `detector.js` | Cara cadangan: mencari pipa berpelindung dari warnanya (JavaScript murni, tanpa library) |
| `video.js`, `peta.js` | Hitung dari video: mengambil frame, menyusun peta tumpukan, memberi nomor tiap pipa |
| `putar.js` | Memutar video dengan kotak bernomor dan menyimpannya jadi MP4 |
| `alat/` | Sumber C untuk hitungan berat di `peta.js` dan skrip pemasangnya, serta pembuat model ringan. Tidak dibuka oleh situs |
| `model/` | Tempat model `pipa.onnx` (lihat `model/README.md`) |
| `vendor/ort/` | ONNX Runtime Web, mesin yang menjalankan model di browser HP |
| `sw.js`, `manifest.webmanifest`, `icon-*.png` | Agar bisa dipasang di layar utama dan dipakai tanpa sinyal |

## Memasang di GitHub Pages

1. Buat repository baru di GitHub (publik, atau privat jika akunmu mendukung Pages privat).
2. Unggah semua berkas di folder ini ke akar repository (`index.html` harus berada di akar, bukan di dalam subfolder).
3. Buka **Settings → Pages**. Di bagian **Build and deployment**, pilih **Deploy from a branch**, lalu pilih branch `main` dan folder `/ (root)`, kemudian **Save**.
4. Tunggu satu sampai dua menit. Alamatnya muncul di halaman yang sama, berbentuk `https://NAMAKAMU.github.io/NAMA-REPO/`.
5. Buka alamat itu di HP. Kamera hanya bisa dipakai lewat HTTPS, dan GitHub Pages sudah memakainya.

Agar muncul sebagai aplikasi: di Chrome Android pilih menu **Tambahkan ke layar utama**, di Safari iPhone pilih **Bagikan → Tambah ke Layar Utama**. Setelah dibuka sekali dengan sinyal, halaman bisa dipakai tanpa sinyal.

## Setelah mengubah berkas

Ubah angka `VERSI` di `sw.js` setiap kali ada berkas yang berubah, supaya salinan untuk pemakaian tanpa sinyal ikut diperbarui. Selama ada sinyal, HP selalu mengambil versi terbaru dari GitHub.

Berkas di `vendor/` dan `model/` disimpan terpisah dan tidak ikut terhapus saat `VERSI` naik, jadi HP tidak perlu mengunduh ulang model setiap kali situs diperbarui.

Berkas `vendor/ort/ort-wasm-simd-threaded.asyncify.wasm` berukuran sekitar 24 MB, mendekati batas unggah lewat halaman GitHub (25 MB). Kalau unggahan lewat halaman ditolak, pakai `git push` atau GitHub Desktop.

## Cara memakai

1. Ambil foto tumpukan dari depan, tegak lurus ke ujung pipa.
2. Ketuk **Hitung pipa**. Pipa berpelindung dan polos dihitung sekaligus, jadi jenisnya tidak perlu dipilih.
3. Kalau ada benda lain yang ikut terhitung, pakai **Batasi area**: seret di foto untuk membuat kotak. Kotak bisa digeser dari bagian dalamnya, dan ukurannya diubah dari sudut atau sisinya. Hasil dihitung ulang otomatis setiap kotak berubah. **Hapus area** mengembalikan hitungan ke seluruh foto.
4. Periksa lingkaran di foto. Tiap pipa diberi nomor, dibaca per baris dari kiri atas, dan nomor terbesarnya sama dengan jumlah pipa. Nomor pipa yang kecil muncul setelah foto diperbesar. Tombol **Sebelum / sesudah** membelah foto dengan garis yang bisa digeser: kiri foto asli, kanan hasil hitungan, untuk memeriksa apakah sebuah lingkaran memang pipa. Foto bisa diperbesar dengan cubitan dua jari atau tombol **+**. Saat diperbesar, seret satu jari untuk menggeser foto.
5. Perbaiki hasilnya dengan **Tambah pipa** dan **Hapus pipa** (salah hapus bisa dikembalikan dengan **Urungkan**), lalu **Simpan hasil** atau **Unduh gambar**. Nomornya menyesuaikan sendiri. Gambar yang diunduh memakai resolusi foto asli (paling besar 12 megapiksel) supaya semua nomor terbaca. Pipa yang ditambah mengikuti ukuran pipa terdekat.
   Di mode **Hapus pipa**, ketuk untuk menghapus satu pipa, atau seret jari melingkari banyak pipa sekaligus, misalnya tumpukan di belakang yang ikut terhitung. Yang akan terhapus menjadi merah dulu. Saat foto diperbesar, geser dengan dua jari.

## Pipa campuran: jumlah per ukuran

Kalau di satu foto ada beberapa ukuran pipa, tulis semua ukurannya di kolom **Ukuran pipa kalau campur (inci)** sebelum menghitung, misalnya `1, 2, 3, 4` atau `3/4, 1 1/2, 3`. Setelah selesai, di bawah foto muncul tombol **Semua** dan satu tombol untuk tiap ukuran beserta jumlahnya. Ketuk salah satunya untuk menampilkan lingkaran dan nomor ukuran itu saja; gambar yang diunduh mengikuti pilihan tersebut. Kalau kolomnya dikosongkan, hasilnya hanya satu jumlah total, tapi pipa yang beda ukuran tetap diberi warna lingkaran yang berbeda. Kalau semua pipanya sama besar, warnanya satu. Tulisan ukurannya boleh diganti setelah menghitung, pembagiannya langsung menyesuaikan tanpa menghitung ulang.

Cara membaginya: garis tengah tiap pipa diukur di foto, lalu dikelompokkan sebanyak ukuran yang ditulis supaya isi tiap kelompok sama besar. Kelompok paling kecil menjadi ukuran terkecil, yang paling besar menjadi ukuran terbesar. Di foto miring pipa yang jauh tampak lebih kecil, jadi pengaruh jaraknya dihilangkan dulu. Perbandingan garis tengah di daftar pipa baja (pipa 4 inci sekitar 1,9 kali pipa 2 inci) hanya dipakai sebagai penimbang.

Pembagian yang salah dibetulkan dengan **Ubah ukuran**: pilih ukuran yang benar, lalu ketuk pipanya atau lingkari beberapa sekaligus. Yang perlu diperhatikan:

- Tulis semua ukuran yang ada di foto. Ukuran yang tidak ditulis akan bercampur dengan ukuran terdekatnya. Kalau di foto kelihatan lebih banyak ukuran daripada yang ditulis, muncul pesan berisi perkiraan jumlah ukurannya. Pipa yang besarnya jelas berbeda dari semua yang ditulis, misalnya tumpukan kecil di belakang, masuk ke **Lainnya**. Ketuk **Lainnya**, lalu **Hapus ... pipa ini** untuk membuang semuanya sekaligus.
- Tulisan yang terlalu banyak juga diperiksa. Kalau pipanya kelihatan sama besar semua, pipanya tidak dibagi dan muncul pesan untuk menulis satu ukuran saja. Ukuran yang tidak kelihatan di foto diisi 0. Aplikasi tidak bisa mengetahui ukuran sebenarnya dari foto, jadi yang diperiksa hanya banyaknya ukuran.
- Kalau ukurannya terlalu sulit dibedakan, biasanya karena foto miring, pipanya juga tidak dibagi.
- Ukuran yang berdekatan (misalnya 2 dan 2½ inci) dan foto yang sangat miring paling sering tertukar. Kalau banyak pipa meragukan muncul pesan untuk memeriksa warnanya, tapi pesan itu tidak menangkap semua kesalahan.
- Fitur ini hanya untuk foto, belum untuk video.

## Cara cadangan: Warna pelindung

Di **Pengaturan lanjutan → Cara hitung** ada cara lama yang mencari pipa dari warna pelindungnya. Cara ini **tidak menghitung pipa polos**, jadi hanya untuk tumpukan yang semuanya berpelindung. Pilihannya tidak diingat: setiap halaman dibuka, cara hitungnya kembali ke **Model ML**.

- **Pilih warna**: ketuk warna pelindung yang ada di tumpukan, yaitu **Oranye**, **Kuning**, **Hijau**, **Biru**, **Ungu**, atau **Hitam/coklat**. Boleh lebih dari satu untuk tumpukan campuran. Pilihan ini diingat.
- **Otomatis** (bawaan): semua benda berwarna jenuh dianggap pelindung, ditambah bagian pelindung yang lebih pucat (tersinari langit, berembun) asalkan ronanya sama dan menyambung.
- **Dari foto**: ketuk satu pelindung di foto untuk mengambil warnanya, untuk warna di luar keenam warna tadi.
- Kalau latar punya benda berwarna sama (palang kuning, lantai merah), pakai **Batasi area**.
- Garis penuh berarti pipa terdeteksi dari tepinya. Garis putus-putus berarti pipa yang masuk ke dalam, ditemukan dari celah di antara pipa lain. Pipa yang terpotong tepi foto tetap dihitung bila kira-kira separuhnya masuk foto.

### Warna pelindung dan kondisi cahaya

Keenam warna bawaan diukur dari foto pelindung asli di gudang. Supaya tetap terbaca di kondisi yang berbeda,
mode **Pilih warna** melakukan tiga hal di HP sebelum menghitung:

1. **Koreksi warna cahaya.** Cahaya sore, lampu kuning, atau lampu putih kebiruan menggeser warna (ungu jadi kemerahan, biru jadi kecoklatan). Situs mencari koreksi yang membuat pelindung paling cocok dengan warna yang dipilih. Koreksi hanya dipakai bila jelas lebih baik daripada foto apa adanya, jadi foto normal tidak diubah, dan kertas/beton tidak ikut "diwarnai". Bila koreksinya kuat, ada peringatan di bawah angka hasil supaya pilihan warnanya diperiksa lagi.
2. **Kalibrasi per foto.** Rona dan batas saturasi tiap warna disesuaikan dengan foto (di dalam area hitung bila dibatasi), sehingga foto berembun, pucat, gelap, atau terlalu jenuh tetap terbaca. Piksel yang sangat gelap diberi syarat warna lebih ketat karena warnanya tidak stabil (derau kamera).
3. **Pelindung berlubang.** Pelindung yang tengahnya terbuka (memperlihatkan bagian dalam pipa) dinilai dari cincin warnanya, dan jari-jari pipa tidak terkunci ke lubangnya.

**Lihat warna** menampilkan bagian foto yang dianggap pelindung, berguna untuk memeriksa pilihan warna.

Hasil uji (5 foto pelindung asli + 1 oranye buatan, masing-masing diberi 17 kondisi: gelap, sangat gelap, sore, senja, lampu kuning, lampu putih, embun, embun tebal, lensa berembun, terlalu jenuh, kontras tinggi, terlalu terang, bayangan, pucat, kamera HP murah, sore berembun):

| | Pilih warna | Otomatis (lama) |
|---|---|---|
| Ketepatan warna pelindung (F1, rata-rata) | 94,5% | 85,2% |
| Hitungan tumpukan uji 142 pipa, rata-rata meleset | 9 pipa | 23 pipa |
| Hitungan dalam batas ±2% | 123 dari 204 foto | 71 dari 204 foto |

Yang masih lemah:

- **Hitam/coklat** hampir abu-abu, jadi warnanya tidak bisa membedakan pelindung dari baja, beton, atau celah gelap. Pada warna ini hitungan lebih banyak bergantung pada bentuk lingkaran; pakai **Batasi area** dan periksa hasilnya.
- Foto yang **buram** (lensa berembun atau goyang) membuat tepi pelindung hilang. Lap lensa dan ambil ulang.
- Foto terlalu terang atau kontras tinggi masih bisa kurang beberapa pipa; tambahkan dengan **Tambah pipa**.

## Hitung dari video (uji coba)

Untuk tumpukan yang tidak muat dalam satu foto, misalnya di tengah gang.

1. Ketuk **Rekam video** atau **Pilih video**. Geser kamera pelan-pelan ke seluruh tumpukan; usahakan sebagian pipa yang sama tetap terlihat saat bergeser. Durasi 5 sampai 25 detik paling pas (paling lama sekitar 37 detik yang diproses).
2. Kalau ada blok lain di sebelahnya, ketuk satu pipa di blok yang mau dihitung (boleh dilewati).
3. Ketuk **Hitung dari video** dan biarkan halaman tetap terbuka.
4. Hasilnya peta tampak depan dengan nomor tiap pipa. **Batasi area**, **Tambah pipa**, dan **Hapus pipa** berlaku di peta. **Putar video dengan kotak** menampilkan nomor yang sama di atas videonya.
5. **Unduh video** menyimpannya sebagai MP4 untuk dokumentasi: kotak dan nomor tiap pipa, jumlah yang terus bertambah, catatan dan tanggal di pita bawah, lalu peta bernomor selama 3 detik di akhir. Videonya tanpa suara. Biarkan halaman tetap terbuka selama menyimpan.

### Cara kerjanya

1. `video.js` mengambil 4 sampai 6 frame per detik dan menjalankan model di tiap frame. Belasan frame dijajar dalam satu masukan model. Di HP yang lambat melompat ke tiap frame, videonya diputar cepat sambil diambil gambarnya.
2. `peta.js` mencari titik ciri di tutup pipa (tulisan, goresan, corak) lalu mencocokkannya antarframe. Dari situ tiap pipa dilacak sebagai satu identitas, termasuk saat kamera kembali dan pipanya terlihat dari arah lain. Di bagian yang gelap atau silau, kotak pipanya ikut dipakai untuk menyambung frame.
3. Semua pipa disusun sebagai lingkaran berukuran sama di satu bidang. Pipa yang terpotong tepi gambar ikut dipakai lewat sisi yang masih terlihat, dan letak kamera diikat ke satu panjang fokus, supaya video yang direkam sangat dekat tetap tersambung. Tiap pipa hanya punya satu tempat, jadi tidak terhitung dua kali. Pipa yang ukurannya lain atau tidak menempel ke blok utama dibuang; di tumpukan yang disusun renggang, batas jaraknya menyesuaikan.
4. Ujung pipa di lapangan maju-mundur, jadi letaknya di peta datar bergeser saat kamera berpindah sudut. Karena itu tiap pipa diberi kedalaman, lalu semua kotak dicocokkan ulang: catatan dobel disatukan, dan kotak yang belum punya pipa (misalnya siluet yang menonjol di tepi) ditambahkan. Dua pipa tidak mungkin saling menembus, jadi jarak antar pusatnya ikut dipakai sebagai pegangan.
5. Pipa yang buktinya lemah dibuang: samar terus, atau sering tidak terdeteksi padahal seharusnya terlihat. Biasanya itu celah kosong, langit, atau badan pipa. Setelah itu model memeriksa gambar petanya sekali lagi; pipa yang ditemukan di sana hanya dihitung bila terbukti juga di frame aslinya.

Kotak di video diambil langsung dari hasil model di tiap frame, bukan dihitung dari peta. Peta hanya dipakai untuk mengetahui kotak mana milik pipa mana, dan menaksir kotak pipa yang terlewat oleh model di sebagian frame, asal tidak tertutup pipa lain. Di antara dua frame yang dihitung, `putar.js` mencocokkan gambar video yang sedang tampil dengan frame sebelum dan sesudahnya, lalu membawa kotaknya mengikuti gerak itu, supaya tidak bergeser ketika tangan goyang. Penyimpanan memakai pengode video bawaan browser (WebCodecs); browser yang belum punya memakai MediaRecorder.

Supaya cepat, pembacaan video, model, dan pencocokan frame berjalan bersamaan di inti prosesor yang berbeda. Hitungan terberat di `peta.js` ditulis dalam C dan dikompilasi ke WebAssembly. Kalau `alat/peta.c` diubah, jalankan `sh alat/buat.sh` (perlu clang dan wasm-ld) untuk memasangnya ke `peta.js`. Lama tiap tahap bisa dilihat di konsol browser: `__hitungPipa.st.vid.R.waktu`.

Ukuran frame yang lebih besar (lebih lambat) hanya dipakai kalau pipanya terlalu kecil di beberapa frame pertama.

HP yang lambat (memori 4 GB ke bawah, prosesor 4 inti ke bawah, atau pernah tercatat lambat) memakai `model/pipa-ringan.onnx`: model yang sama dalam bilangan 8 bit, sekitar 1,5 kali lebih cepat dan sepertiga ukuran unduhannya. Di 50 foto berlabel (21.613 pipa) hasilnya setara: terlewat 290 dan salah 67, dibanding 281 dan 63 dengan `pipa.onnx`. Setelah `pipa.onnx` diganti, buat ulang dengan `python alat/ringan.py folder_gambar`; kalau belum, model ringan yang lama diabaikan sendiri.

Banyak inti prosesor baru bisa dipakai setelah halaman dibuka lewat `sw.js`. Karena itu, di kunjungan pertama halaman membuka ulang dirinya sekali.

### Hasil uji

Kotak di video dibandingkan dengan 86 frame berlabel tangan dari 16 video (5.433 pipa yang terlihat utuh): 170 pipa tidak berkotak dan 41 kotak tidak menutup ujung pipa. Versi sebelum pipa diberi kedalaman: 217 dan 98. Dengan model ringan: 176 dan 43. Kebanyakan video itu ikut dilatih ke model, jadi di tumpukan baru hasilnya bisa lebih rendah.

Letak kotak diuji di 12 video: kotak digambar hanya dari frame genap, lalu dibandingkan dengan kotak model di frame ganjil. Kotak yang meleset jauh paling banyak 1,4%, kecuali di video pipa karat yang sebagian silau (4,9%).

| Video | Jumlah sebenarnya | Hasil |
|---|---|---|
| Pelindung oranye, 15,6 detik | 86 | 86 |
| Pelindung oranye, 8,3 detik | 139 (dihitung mata dari gambar petanya) | 139 |
| Pipa hitam besar tanpa pelindung, 6,9 detik | 36 | 36 |
| Pipa besar yang direkam sangat dekat, 9,3 detik | belum dihitung di lapangan; baris paling bawah di tengah tidak terekam utuh | 107 sampai 108 |
| Dua video pelindung oranye itu (dengan versi sebelumnya) dicerminkan, dibalik, digelapkan, dikaburkan, atau diambil di saat lain | 86 dan 139 | 85 sampai 86, dan 137 sampai 139 |
| 7 video tiruan dari foto berlabel, 112 sampai 565 pipa (dengan versi sebelumnya) | sesuai label | tidak ada pipa yang tercatat dua kali; di 6 video selisihnya paling banyak 3, satu video terlalu pendek untuk menampilkan seluruh tumpukan. Ini menguji penyambungan frame saja, karena fotonya ikut dilatih ke model |

Batasannya: aturan di `peta.js` disetel memakai video-video di atas, dan jumlah sebenarnya baru diketahui untuk tiga di antaranya. Tumpukan baru bisa meleset lebih banyak. Pipa di baris paling atas dan paling pinggir paling rawan terlewat, jadi cocokkan dulu dengan tumpukannya.

## Model machine learning

Semua pipa dihitung dengan satu model YOLO11n (`model/pipa.onnx`) yang dijalankan di HP pengguna:

- **GPU HP** lewat WebGPU bila browser mendukung (Chrome Android versi baru, Safari iOS 26).
- **CPU HP** lewat WebAssembly bila tidak, di latar belakang supaya halaman tidak macet. `sw.js` menambahkan header isolasi supaya CPU boleh memakai beberapa inti sekaligus (berlaku mulai kunjungan kedua).

Model dilatih dari 7 foto tumpukan (3 berpelindung oranye, 4 polos; 1.817 kotak), satu kelas `pipa`, ukuran masukan 960 px.
Uji jujur sebelum model akhir dilatih: 2 foto disisihkan dan tidak ikut dilatih, lalu dihitung di halaman ini:

| Foto uji (tidak ikut dilatih) | Jumlah sebenarnya | Model ML |
|---|---|---|
| Berpelindung oranye | 140 | 140 |
| Polos | 170 | 168 |

Sensitivitas 50% sama dengan ambang keyakinan 0,40. Status model tampil di bawah foto; prosesor yang dipakai bisa dilihat di konsol browser: `PipaML.info`.
Area hitung, tambah/hapus pipa, simpan hasil, dan unduh gambar bekerja sama di semua cara hitung.

### Tumpukan campuran

Dulu kotak yang ukurannya di luar 0,5 sampai 1,8 kali ukuran umum selalu dibuang, sehingga pipa kecil atau besar di tumpukan campuran ikut hilang. Sekarang kotak seperti itu diterima bila berperilaku seperti pipa: bulat, ada sedikitnya 3 yang seukuran dan salah satunya bersebelahan, tidak saling menumpuk, dan menyambung ke tumpukan. Hasil di 16 foto berlabel, sensitivitas 50%, foto utuh:

| | Saringan lama | Saringan baru |
|---|---|---|
| 7 foto seragam (1.817 pipa): pipa benar / deteksi salah | 1.811 / 30 | 1.813 / 30 |
| 9 foto campuran (4.717 pipa): pipa benar / deteksi salah | 2.142 / 219 | 2.274 / 227 |

Aturan itu masih membuang pipa besar di foto miring dari dekat, pipa yang terpotong tepi foto, dan pipa di dalam pipa. Sekarang ukuran boleh berubah sedikit demi sedikit dari pipa ke pipa sebelahnya, pipa di tepi foto cukup terlihat sepertiganya, dan pipa kecil di dalam pipa besar ikut dihitung. Hasilnya dengan `pipa.onnx`:

| | Sebelum | Sesudah |
|---|---|---|
| 50 foto tumpukan (21.613 pipa): terlewat / deteksi salah | 281 / 63 | 270 / 67 |
| 79 frame jarak dekat (3.097 pipa): terlewat / deteksi salah | 243 / 26 | 131 / 32 |

Yang masih paling sering terlewat adalah pipa yang separuh tertutup pipa di depannya. Di 50 foto itu, pipa yang terlihat penuh terlewat 0,6%, sedangkan yang lebih dari 15% ujungnya tertutup terlewat 9%. Itu batas modelnya, jadi perlu dilatih ulang dengan contoh yang lebih banyak.

Tujuh foto seragam itu ikut dilatih ke model, sembilan foto campuran tidak. Saringan bukan lagi penghambat utama di foto campuran; sisanya terlewat karena modelnya belum pernah dilatih dengan pipa sekecil atau sewarna itu. Hitungan dari **video** masih menganggap semua pipa satu ukuran, jadi tumpukan beda ukuran dihitung lewat foto.

Batasan model sekarang: datanya baru 7 foto yang diambil lurus dari depan dengan jarak sedang. Foto yang sangat dekat, sangat miring, warna pelindung selain oranye, atau cahaya sore belum pernah dilihat model; untuk itu tambah data dan latih ulang (lihat [`model/README.md`](model/README.md)). Cara **Warna pelindung** tetap tersedia sebagai cadangan.
