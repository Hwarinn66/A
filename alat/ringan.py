"""Buat model/pipa-ringan.onnx (8 bit, untuk HP yang lambat) dari model/pipa.onnx.

    pip install onnx onnxruntime opencv-python-headless
    python alat/ringan.py folder_gambar        # beberapa puluh foto pipa, untuk menentukan rentang angkanya

Jalankan lagi setiap kali model/pipa.onnx diganti. Kalau lupa, situsnya tetap jalan: model ringan yang tidak cocok
dengan pipa.onnx diabaikan, dan HP yang lambat memakai pipa.onnx.
"""
import glob
import os
import sys
import tempfile

import cv2
import numpy as np
import onnx
from onnxruntime.quantization import CalibrationDataReader, QuantFormat, QuantType, quantize_static
from onnxruntime.quantization.shape_inference import quant_pre_process

AKAR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'model')
ASAL, HASIL = os.path.join(AKAR, 'pipa.onnx'), os.path.join(AKAR, 'pipa-ringan.onnx')
acak = np.random.default_rng(1)


def kotak(im, sisi):
    r = sisi / max(im.shape[:2])
    im = cv2.resize(im, None, fx=r, fy=r, interpolation=cv2.INTER_AREA)[:sisi, :sisi]
    o = np.full((sisi, sisi, 3), 114, np.uint8)
    o[:im.shape[0], :im.shape[1]] = im
    return o


def potong(im, n):
    h, w = im.shape[0] // n, im.shape[1] // n
    y, x = acak.integers(0, im.shape[0] - h + 1), acak.integers(0, im.shape[1] - w + 1)
    return im[y:y + h, x:x + w]


def deret(daftar, sisi):
    """Belasan gambar dalam satu masukan, seperti saat menghitung dari video."""
    o, b = np.full((sisi, sisi, 3), 114, np.uint8), sisi // 4
    for i, im in enumerate(daftar[:16]):
        o[i // 4 * b:(i // 4 + 1) * b, i % 4 * b:(i % 4 + 1) * b] = kotak(im, b)
    return o


class Contoh(CalibrationDataReader):
    def __init__(self, gambar, nama):
        self.isi, self.nama = iter(gambar), nama

    def get_next(self):
        im = next(self.isi, None)
        return None if im is None else {self.nama: (im[:, :, ::-1].transpose(2, 0, 1)[None] / 255).astype(np.float32)}


def main(folder):
    berkas = sorted(f for f in glob.glob(os.path.join(folder, '**', '*'), recursive=True) if f.lower().endswith(('.jpg', '.jpeg', '.png')))
    if len(berkas) < 10:
        sys.exit('Perlu minimal 10 gambar di ' + folder)
    model = onnx.load(ASAL)
    masukan = model.graph.input[0]
    sisi = masukan.type.tensor_type.shape.dim[2].dim_value
    data = []
    for f in acak.choice(berkas, min(30, len(berkas)), replace=False):
        im = cv2.imread(f)
        data += [kotak(im, sisi), kotak(potong(im, 2), sisi), kotak(potong(im, 3), sisi)]
    data += [deret([cv2.imread(f) for f in acak.choice(berkas, 16)], sisi) for _ in range(20)]

    with tempfile.TemporaryDirectory() as t:
        pra, kecil = os.path.join(t, 'pra.onnx'), os.path.join(t, 'kecil.onnx')
        quant_pre_process(ASAL, pra, skip_symbolic_shape=True)
        simpul = onnx.load(pra).graph.node
        kepala = '/' + [n.name for n in simpul if '/dfl/' in n.name][0].split('/')[1] + '/'      # lapisan penentu hasil
        # skor dan letak akhir dibiarkan presisi penuh, supaya ketelitiannya tidak turun
        utuh = [n.name for n in simpul if kepala in n.name and (n.op_type != 'Conv' or '/cv3' in n.name or '/dfl' in n.name)]
        quantize_static(pra, kecil, Contoh(data, masukan.name), quant_format=QuantFormat.QDQ, per_channel=True,
                        op_types_to_quantize=['Conv', 'Mul', 'Sigmoid', 'Concat', 'Add', 'MaxPool', 'Resize', 'Split'],
                        nodes_to_exclude=utuh, weight_type=QuantType.QInt8, activation_type=QuantType.QUInt8)
        hasil = onnx.load(kecil)

    # tanda asal: harus sama dengan hitungan ekor() di ml.js
    h = 2166136261
    with open(ASAL, 'rb') as f:
        for v in f.read()[-4096:]:
            h = ((h ^ v) * 16777619) & 0xffffffff
    del hasil.metadata_props[:]
    onnx.helper.set_model_props(hasil, {**{p.key: p.value for p in model.metadata_props}, 'asal': '%x' % h})
    onnx.save(hasil, HASIL)
    print('%s: %.1f MB (asalnya %.1f MB)' % (os.path.basename(HASIL), os.path.getsize(HASIL) / 1e6, os.path.getsize(ASAL) / 1e6))


if __name__ == '__main__':
    main(sys.argv[1]) if len(sys.argv) == 2 else sys.exit(__doc__)
