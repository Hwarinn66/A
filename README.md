# Hitung pipa

Situs statis untuk menghitung ujung pipa dari foto. Seluruh perhitungan berjalan di browser HP, tanpa server, dan foto tidak dikirim ke mana pun.

## Isi folder

| Berkas | Fungsi |
|---|---|
| `index.html`, `style.css` | Halaman dan tampilan |
| `app.js` | Antarmuka: foto, pilih warna, batasi area, tambah/hapus pipa, riwayat |
| `detector.js` | Algoritma deteksi (JavaScript murni, tanpa library) |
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

## Cara memakai

1. Ambil foto tumpukan dari depan, tegak lurus ke ujung pipa.
2. Situs ini khusus pipa **berpelindung** (ujung pipa bertutup warna).
3. Biarkan warna **Otomatis**. Kalau latar punya benda berwarna lain (rumput, palang kuning), pakai **Batasi area** atau pilih **Pilih dari foto** lalu ketuk satu pelindung.
   - **Batasi area**: seret di foto untuk membuat kotak. Kotak bisa digeser dari bagian dalamnya, dan ukurannya diubah dari sudut atau sisinya. Hasil dihitung ulang otomatis setiap kotak berubah. **Hapus area** mengembalikan hitungan ke seluruh foto.
   - Foto bisa diperbesar dengan cubitan dua jari atau tombol **+**. Saat diperbesar, seret satu jari untuk menggeser foto.
4. Ketuk **Hitung pipa**.
5. Periksa lingkaran di foto. Garis penuh berarti pipa terdeteksi dari tepinya. Garis putus-putus berarti pipa yang masuk ke dalam, ditemukan dari celah di antara pipa lain. Pipa yang terpotong tepi foto tetap dihitung bila kira-kira separuhnya masuk foto.
6. Perbaiki hasilnya dengan **Tambah pipa** dan **Hapus pipa** (salah ketuk bisa dibatalkan dengan **Urungkan**), lalu **Simpan hasil** atau **Unduh gambar**.

## Yang belum ada

- Pipa polos (tanpa pelindung). Rencananya memakai model machine learning (YOLO kecil, dijalankan di HP), jadi deteksi klasik untuk pipa polos sudah dihapus dari situs ini.
