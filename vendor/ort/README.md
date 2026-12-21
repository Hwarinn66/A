# ONNX Runtime Web 1.23.2

Salinan berkas dari paket npm [`onnxruntime-web@1.23.2`](https://www.npmjs.com/package/onnxruntime-web) (folder `dist/`),
disimpan di sini supaya situs tidak bergantung pada CDN dan tetap jalan tanpa sinyal.

| Berkas | Dipakai saat |
|---|---|
| `ort.webgpu.min.js`, `ort-wasm-simd-threaded.asyncify.*` | HP mendukung WebGPU (GPU HP, dengan CPU sebagai cadangan) |
| `ort.wasm.min.js`, `ort-wasm-simd-threaded.*` (tanpa `asyncify`) | HP tanpa WebGPU, atau Prosesor diatur ke CPU HP saja |

Masing-masing HP hanya mengunduh salah satu pasangan.

Untuk memperbarui: `npm i onnxruntime-web@VERSI`, lalu salin enam berkas di atas dari `node_modules/onnxruntime-web/dist/`.
Periksa dulu nama berkas `.mjs`/`.wasm` yang dirujuk oleh `ort.webgpu.min.js` dan `ort.wasm.min.js`, karena bisa berubah antarversi.

## Lisensi

MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
