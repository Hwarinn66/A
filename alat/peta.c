/* peta.c: hitungan berat untuk peta.js, dikompilasi ke WebAssembly SIMD.
 *
 * Isinya empat hal: titik ciri SIFT (ciri), pencocokan titik ciri (cocok), faktorisasi
 * Cholesky (chol) untuk merapikan letak kamera dan pipa, dan pemasangan kotak ke tepi ujung
 * pipa (tepi). Semua memori diatur dari peta.js.
 *
 * Kompilasi (hasilnya disalin ke peta.js sebagai teks base64):  sh alat/buat.sh
 */
#include <wasm_simd128.h>

typedef unsigned char u8;
typedef unsigned int u32;
#define EKSPOR(n) __attribute__((export_name(n)))
__attribute__((import_module("m"), import_name("exp"))) double m_exp(double);
__attribute__((import_module("m"), import_name("cos"))) double m_cos(double);
__attribute__((import_module("m"), import_name("sin"))) double m_sin(double);
#define AKAR(x) __builtin_sqrt(x)
#define AKARF(x) __builtin_sqrtf(x)
#define MUTLAK(x) __builtin_fabsf(x)
static inline int mini(int a, int b) { return a < b ? a : b; }
static inline int maxi(int a, int b) { return a > b ? a : b; }
static inline int bulat(double x) { return (int)__builtin_floor(x + 0.5); }

/* ---------- mengaburkan gambar: kernel Gauss simetris, 4 piksel sekaligus ---------- */

static void kabur(const float *src, float *dst, float *tmp, float *row, int w, int h, double sg) {
  int r = maxi(1, (int)__builtin_ceil(sg * 3)); float k[64]; double s = 0, kd[64];
  for (int i = 0; i <= r; i++) { kd[i] = m_exp(-0.5 * i * i / sg / sg); s += (i ? 2 : 1) * kd[i]; }
  for (int i = 0; i <= r; i++) k[i] = (float)(kd[i] / s);
  for (int y = 0; y < h; y++) {
    const float *p = src + y * w; float *t = tmp + y * w;
    for (int x = 0; x < r; x++) { row[x] = p[0]; row[w + r + x] = p[w - 1]; }
    __builtin_memcpy(row + r, p, 4 * w);
    int x = 0;
    for (; x + 4 <= w; x += 4) {
      const float *q = row + r + x; v128_t v = wasm_f32x4_mul(wasm_v128_load(q), wasm_f32x4_splat(k[0]));
      for (int i = 1; i <= r; i++) v = wasm_f32x4_add(v, wasm_f32x4_mul(wasm_f32x4_splat(k[i]), wasm_f32x4_add(wasm_v128_load(q - i), wasm_v128_load(q + i))));
      wasm_v128_store(t + x, v);
    }
    for (; x < w; x++) { const float *q = row + r + x; float v = k[0] * q[0]; for (int i = 1; i <= r; i++) v += k[i] * (q[-i] + q[i]); t[x] = v; }
  }
  for (int y = 0; y < h; y++) {
    float *o = dst + y * w; const float *c = tmp + y * w, *a[64], *b[64];
    for (int i = 1; i <= r; i++) { a[i] = tmp + maxi(0, y - i) * w; b[i] = tmp + mini(h - 1, y + i) * w; }
    int x = 0;
    for (; x + 4 <= w; x += 4) {
      v128_t v = wasm_f32x4_mul(wasm_v128_load(c + x), wasm_f32x4_splat(k[0]));
      for (int i = 1; i <= r; i++) v = wasm_f32x4_add(v, wasm_f32x4_mul(wasm_f32x4_splat(k[i]), wasm_f32x4_add(wasm_v128_load(a[i] + x), wasm_v128_load(b[i] + x))));
      wasm_v128_store(o + x, v);
    }
    for (; x < w; x++) { float v = k[0] * c[x]; for (int i = 1; i <= r; i++) v += k[i] * (a[i][x] + b[i][x]); o[x] = v; }
  }
}

/* atan2 dengan polinom, galat sekitar 0,000002 radian */
static inline float atan2c(float y, float x) {
  float ax = MUTLAK(x), ay = MUTLAK(y);
  if (ax == 0 && ay == 0) return 0;
  int f = ay > ax; float a = f ? ax / ay : ay / ax, q = a * a;
  float r = a * (0.99997726f + q * (-0.33262347f + q * (0.19354346f + q * (-0.11643287f + q * (0.05265332f - q * 0.01172120f)))));
  if (f) r = 1.57079633f - r;
  if (x < 0) r = 3.14159265f - r;
  return y < 0 ? -r : r;
}

/* ---------- titik ciri SIFT ---------- */

typedef struct { float x, y, X, Y, c, sg, a; short o, s; int lap; } Titik;      /* 36 bita */
#define S 3
#define MAKSOKT 5

/* urutkan turun menurut kekuatan c (heapsort) */
static void urut(Titik *K, int n) {
  for (int s = n / 2 - 1, e = n; e > 1;) {
    if (s >= 0) { /* bangun heap */ } else { e--; Titik t = K[0]; K[0] = K[e]; K[e] = t; }
    int i = s >= 0 ? s : 0; Titik v = K[i];
    for (;;) { int j = 2 * i + 1; if (j >= e) break; if (j + 1 < e && K[j + 1].c < K[j].c) j++; if (K[j].c >= v.c) break; K[i] = K[j]; i = j; }
    K[i] = v; if (s >= 0) s--;
  }
}

/* gray: w x h; mask (boleh 0): piksel yang boleh dipakai; A: ruang kerja.
   Hasil: xy (2 double per titik, ternormalkan), d (128 bita per titik), lap. */
EKSPOR("ciri") int ciri(const u8 *gray, const u8 *mask, int w, int h, int maxN, u8 *A, int maksK, double *xy, u8 *d, u8 *lap) {
  const double s0 = 1.6, kk = 1.2599210498948732; const float thr = 0.01f / S;
  float *row = (float *)A; A += 4 * (w + 256);
  float *tmp = (float *)A; A += 4 * w * h;
  Titik *K = (Titik *)A; A += sizeof(Titik) * maksK; int nk = 0;
  float *G[MAKSOKT][S + 3]; int OW[MAKSOKT], OH[MAKSOKT];
  float *in = (float *)A; A += 4 * w * h;
  for (int i = 0; i < w * h; i++) in[i] = gray[i] / 255.0f;
  float *base = (float *)A; A += 4 * w * h;
  kabur(in, base, tmp, row, w, h, AKAR(s0 * s0 - 0.25));

  for (int o = 0, W = w, H = h; o < MAKSOKT && mini(W, H) >= 32; o++) {
    int n = W * H; float *D[S + 2]; OW[o] = W; OH[o] = H; G[o][0] = base;
    double sp = s0;
    for (int i = 1; i < S + 3; i++) { G[o][i] = (float *)A; A += 4 * n; kabur(G[o][i - 1], G[o][i], tmp, row, W, H, sp * AKAR(kk * kk - 1)); sp *= kk; }
    for (int i = 0; i < S + 2; i++) {
      D[i] = (float *)A; A += 4 * n; const float *a = G[o][i], *b = G[o][i + 1]; float *q = D[i]; int j = 0;
      for (; j + 4 <= n; j += 4) wasm_v128_store(q + j, wasm_f32x4_sub(wasm_v128_load(b + j), wasm_v128_load(a + j)));
      for (; j < n; j++) q[j] = b[j] - a[j];
    }
    const v128_t lim = wasm_f32x4_splat(0.5f * thr); double sg = s0;
    for (int s = 1; s <= S; s++) {
      sg *= kk; const float *q = D[s], *qp = D[s - 1], *qn = D[s + 1];
      for (int y = 6; y < H - 6; y++) for (int x = 6; x < W - 6; x++) {
        const float *p = q + y * W + x;
        if (x + 4 <= W - 6 && !wasm_v128_any_true(wasm_f32x4_ge(wasm_f32x4_abs(wasm_v128_load(p)), lim))) { x += 3; continue; }
        float v = p[0]; if (MUTLAK(v) < 0.5f * thr) continue;
        const float *u = qp + y * W + x, *t = qn + y * W + x; int ok = 1;
        if (v > 0) { for (int a = -W; a <= W && ok; a += W) if ((a && p[a] >= v) || p[a - 1] >= v || p[a + 1] >= v || u[a] >= v || u[a - 1] >= v || u[a + 1] >= v || t[a] >= v || t[a - 1] >= v || t[a + 1] >= v) ok = 0; }
        else { for (int a = -W; a <= W && ok; a += W) if ((a && p[a] <= v) || p[a - 1] <= v || p[a + 1] <= v || u[a] <= v || u[a - 1] <= v || u[a + 1] <= v || t[a] <= v || t[a - 1] <= v || t[a + 1] <= v) ok = 0; }
        if (!ok) continue;
        double gx = ((double)p[1] - p[-1]) / 2, gy = ((double)p[W] - p[-W]) / 2;
        double xx = (double)p[1] + p[-1] - 2.0 * v, yy = (double)p[W] + p[-W] - 2.0 * v, xy_ = ((double)p[W + 1] - p[W - 1] - p[-W + 1] + p[-W - 1]) / 4, det = xx * yy - xy_ * xy_, tr = xx + yy;
        if (det <= 0 || tr * tr * 10 >= 121 * det) continue;                         /* tepi, bukan titik */
        double dx = -(yy * gx - xy_ * gy) / det, dy = -(xx * gy - xy_ * gx) / det;
        dx = dx > 0.6 ? 0.6 : dx < -0.6 ? -0.6 : dx; dy = dy > 0.6 ? 0.6 : dy < -0.6 ? -0.6 : dy;
        double c = v + 0.5 * (gx * dx + gy * dy); if (c < 0) c = -c; if (c < thr) continue;
        double X = (x + dx) * (1 << o), Y = (y + dy) * (1 << o);
        if (mask && !mask[(int)Y * w + (int)X]) continue;
        if (nk >= maksK) continue;
        K[nk++] = (Titik){ (float)(x + dx), (float)(y + dy), (float)X, (float)Y, (float)c, (float)sg, 0, (short)o, (short)s, v > 0 };
      }
    }
    float *g2 = G[o][S]; int W2 = W >> 1, H2 = H >> 1; base = (float *)A; A += 4 * W2 * H2;
    for (int y = 0; y < H2; y++) for (int x = 0; x < W2; x++) base[y * W2 + x] = g2[2 * y * W + 2 * x];
    W = W2; H = H2;
  }
  urut(K, nk); if (nk > maxN) nk = maxN;

  /* bobot Gauss hanya bergantung pada jarak kuadrat (bilangan bulat): cukup satu tabel per lapisan */
  float *TO[S + 1], *TD[S + 1]; int RO[S + 1], RD[S + 1]; double sg = s0;
  for (int s = 1; s <= S; s++) {
    sg *= kk; double sw = 1.5 * sg, hw = 3 * sg; RO[s] = bulat(3 * sw); RD[s] = mini(bulat(hw * 1.4142 * 2.5), 40);
    TO[s] = (float *)A; A += 4 * (2 * RO[s] * RO[s] + 1); for (int i = 0; i <= 2 * RO[s] * RO[s]; i++) TO[s][i] = (float)m_exp(-i / (2 * sw * sw));
    TD[s] = (float *)A; A += 4 * (2 * RD[s] * RD[s] + 1); for (int i = 0; i <= 2 * RD[s] * RD[s]; i++) TD[s][i] = (float)m_exp(-i / (8 * hw * hw));
  }
  int n = 0; const double sc = maxi(w, h) / 2.0;
  for (int q = 0; q < nk; q++) {
    const Titik *k = K + q; const float *im = G[k->o][k->s]; int W = OW[k->o], H = OH[k->o], cx = bulat(k->x), cy = bulat(k->y), r = RO[k->s]; const float *gt = TO[k->s];
    float hist[36] = { 0 }, hs[36], mx = 0;
    int ya = maxi(-r, 1 - cy), yb = mini(r, H - 2 - cy), xa = maxi(-r, 1 - cx), xb = mini(r, W - 2 - cx);
    for (int j = ya; j <= yb; j++) {
      const float *p = im + (cy + j) * W + cx + xa;
      for (int i = xa; i <= xb; i++, p++) {
        float a = p[1] - p[-1], b = p[W] - p[-W], t = atan2c(b, a) * 5.72957795f; if (t < 0) t += 36;
        int z = (int)(t + 0.5f); if (z >= 36) z -= 36; hist[z] += gt[i * i + j * j] * AKARF(a * a + b * b);
      }
    }
    for (int i = 0; i < 36; i++) { hs[i] = (hist[(i + 34) % 36] + hist[(i + 2) % 36]) / 16 + (hist[(i + 35) % 36] + hist[(i + 1) % 36]) / 4 + hist[i] * 0.375f; if (hs[i] > mx) mx = hs[i]; }
    int np = 0;
    for (int e = 0; e < 36 && np < 2; e++) {
      float l = hs[(e + 35) % 36], c = hs[e], u = hs[(e + 1) % 36];
      if (!(c > l && c > u && c >= 0.8f * mx)) continue;
      np++;
      double a = (e + 0.5 * (l - u) / (l - 2.0 * c + u)) * 0.17453292519943295, hw = 3.0 * k->sg; float ct = (float)(m_cos(a) / hw), st = (float)(m_sin(a) / hw), a8 = (float)(a * 1.2732395447351628);
      /* deskriptor: 4x4 sel x 8 arah, dengan bantalan di tepi supaya tidak perlu diperiksa satu-satu */
      float V[6 * 6 * 9] = { 0 }, v[128]; int R = RD[k->s]; const float *gd = TD[k->s];
      int yc = maxi(-R, 1 - cy), yd = mini(R, H - 2 - cy), xc = maxi(-R, 1 - cx), xd = mini(R, W - 2 - cx);
      for (int j = yc; j <= yd; j++) {
        float ju = j * st + 2.5f, jt = j * ct + 2.5f; const float *p = im + (cy + j) * W + cx + xc; int jj = j * j;
        for (int i = xc; i <= xd; i++, p++) {
          float bx = i * ct + ju, by = jt - i * st; if (!(bx > 0 && bx < 5 && by > 0 && by < 5)) continue;
          float gx = p[1] - p[-1], gy = p[W] - p[-W], an = atan2c(gy, gx) * 1.27323954f - a8; if (an < 0) an += 8; if (an < 0) an += 8; if (an >= 8) an -= 8;
          float m = AKARF(gx * gx + gy * gy) * gd[i * i + jj]; int x0 = (int)bx, y0 = (int)by, o0 = mini((int)an, 7);
          float fx = bx - x0, fy = by - y0, fo = an - o0, *z = V + (y0 * 6 + x0) * 9 + o0;
          float m1 = m * fy, m0 = m - m1, m01 = m0 * fx, m00 = m0 - m01, m11 = m1 * fx, m10 = m1 - m11, c0 = m00 * fo, c1 = m01 * fo, c2 = m10 * fo, c3 = m11 * fo;
          z[0] += m00 - c0; z[1] += c0; z[9] += m01 - c1; z[10] += c1; z[54] += m10 - c2; z[55] += c2; z[63] += m11 - c3; z[64] += c3;
        }
      }
      double s = 0; for (int y = 0, b = 0; y < 4; y++) for (int x = 0; x < 4; x++, b += 8) { float *z = V + ((y + 1) * 6 + x + 1) * 9; z[0] += z[8]; for (int i = 0; i < 8; i++) { v[b + i] = z[i]; s += (double)z[i] * z[i]; } }
      float lm = (float)(0.2 * AKAR(s)); s = 0; for (int i = 0; i < 128; i++) { if (v[i] > lm) v[i] = lm; s += (double)v[i] * v[i]; }
      s = AKAR(s); float f = (float)(512 / (s > 1e-9 ? s : 1e-9)); u8 *out = d + n * 128;
      for (int i = 0; i < 128; i++) { float t = v[i] * f; out[i] = t > 255 ? 255 : (u8)t; }
      xy[2 * n] = (k->X - w / 2.0) / sc; xy[2 * n + 1] = (k->Y - h / 2.0) / sc; lap[n] = (u8)k->lap; n++;
    }
  }
  return n;
}

/* ---------- mencocokkan titik ciri dua frame (uji rasio, satu lawan satu) ---------- */

static inline int jarak(const u8 *a, const u8 *b, int batas) {
  int s = 0;
  for (int c = 0; c < 128 && s < batas; c += 32) {
    v128_t t = wasm_i32x4_const_splat(0);
    for (int i = c; i < c + 32; i += 16) {
      v128_t x = wasm_v128_load(a + i), y = wasm_v128_load(b + i);
      v128_t l = wasm_i16x8_sub(wasm_u16x8_extend_low_u8x16(x), wasm_u16x8_extend_low_u8x16(y)), h = wasm_i16x8_sub(wasm_u16x8_extend_high_u8x16(x), wasm_u16x8_extend_high_u8x16(y));
      t = wasm_i32x4_add(t, wasm_i32x4_add(wasm_i32x4_dot_i16x8(l, l), wasm_i32x4_dot_i16x8(h, h)));
    }
    s += wasm_i32x4_extract_lane(t, 0) + wasm_i32x4_extract_lane(t, 1) + wasm_i32x4_extract_lane(t, 2) + wasm_i32x4_extract_lane(t, 3);
  }
  return s;
}

/* bj, bd: ruang kerja nb angka; out: pasangan (a, b). Hasil: jumlah pasangan. */
EKSPOR("cocok") int cocok(const u8 *da, const u8 *la, int na, const u8 *db, const u8 *lb, int nb, double rasio2, int *bj, int *bd, int *out) {
  for (int j = 0; j < nb; j++) bj[j] = -1;
  for (int i = 0; i < na; i++) {
    int b1 = 1 << 30, b2 = 1 << 30, bi = -1; const u8 *p = da + i * 128;
    for (int j = 0; j < nb; j++) { if (lb[j] != la[i]) continue; int s = jarak(p, db + j * 128, b2); if (s < b1) { b2 = b1; b1 = s; bi = j; } else if (s < b2) b2 = s; }
    if (bi >= 0 && b1 < rasio2 * b2 && (bj[bi] < 0 || b1 < bd[bi])) { bj[bi] = i; bd[bi] = b1; }
  }
  int n = 0; for (int j = 0; j < nb; j++) if (bj[j] >= 0) { out[2 * n] = bj[j]; out[2 * n + 1] = j; n++; }
  return n;
}

/* ---------- Cholesky: A (segitiga bawah, n x n) -> L, di tempat ---------- */

static inline double titik(const double *a, const double *b, int n) {
  v128_t s = wasm_f64x2_const_splat(0), t = s, u = s, v = s; int k = 0;
  for (; k + 8 <= n; k += 8) {
    s = wasm_f64x2_add(s, wasm_f64x2_mul(wasm_v128_load(a + k), wasm_v128_load(b + k))); t = wasm_f64x2_add(t, wasm_f64x2_mul(wasm_v128_load(a + k + 2), wasm_v128_load(b + k + 2)));
    u = wasm_f64x2_add(u, wasm_f64x2_mul(wasm_v128_load(a + k + 4), wasm_v128_load(b + k + 4))); v = wasm_f64x2_add(v, wasm_f64x2_mul(wasm_v128_load(a + k + 6), wasm_v128_load(b + k + 6)));
  }
  s = wasm_f64x2_add(wasm_f64x2_add(s, t), wasm_f64x2_add(u, v)); double r = wasm_f64x2_extract_lane(s, 0) + wasm_f64x2_extract_lane(s, 1);
  for (; k < n; k++) r += a[k] * b[k];
  return r;
}

#define BLOK 48
EKSPOR("chol") int chol(double *A, int n) {
  for (int J = 0; J < n; J += BLOK) {
    int e = mini(n, J + BLOK);
    /* kurangi sumbangan kolom sebelum J, baris demi baris supaya data tetap di cache */
    if (J) for (int i = J; i < n; i++) { double *a = A + (long)i * n; for (int j = J; j < e && j <= i; j++) a[j] -= titik(a, A + (long)j * n, J); }
    for (int i = J; i < n; i++) {
      double *a = A + (long)i * n; int m = mini(e - 1, i);
      for (int j = J; j <= m; j++) {
        const double *b = A + (long)j * n; double s = a[j] - titik(a + J, b + J, j - J);
        if (i == j) { if (!(s > 1e-14)) return 0; a[i] = AKAR(s); } else a[j] = s / b[j];
      }
    }
  }
  return 1;
}

/* ---------- memasang kotak ke tepi luar ujung pipa ---------- */

/* Kemiringan terang (gx, gy berselang-seling) pada tiga tingkat kehalusan, ke A; ruang kerja di T. */
EKSPOR("miring") void miring(const u8 *V, int w, int h, u8 *T, float *A) {
  static const float SG[3] = { 4, 2, 1 };
  float *row = (float *)T; T += 4 * (w + 256); float *tmp = (float *)T; T += 4 * w * h; float *in = (float *)T; T += 4 * w * h; float *bl = (float *)T;
  for (int i = 0; i < w * h; i++) in[i] = V[i];
  __builtin_memset(A, 0, 24 * w * h);
  for (int l = 0; l < 3; l++, A += 2 * w * h) {
    const float f = 4 * SG[l] / 3; const v128_t F = wasm_f32x4_splat(f); kabur(in, bl, tmp, row, w, h, SG[l]);
    for (int y = 1; y < h - 1; y++) {
      const float *p = bl + y * w; float *g = A + 2 * y * w; int x = 1;
      for (; x + 4 < w; x += 4) {
        v128_t a = wasm_f32x4_mul(F, wasm_f32x4_sub(wasm_v128_load(p + x + 1), wasm_v128_load(p + x - 1))), b = wasm_f32x4_mul(F, wasm_f32x4_sub(wasm_v128_load(p + x + w), wasm_v128_load(p + x - w)));
        wasm_v128_store(g + 2 * x, wasm_i32x4_shuffle(a, b, 0, 4, 1, 5)); wasm_v128_store(g + 2 * x + 4, wasm_i32x4_shuffle(a, b, 2, 6, 3, 7));
      }
      for (; x < w - 1; x++) { g[2 * x] = f * (p[x + 1] - p[x - 1]); g[2 * x + 1] = f * (p[x + w] - p[x - w]); }
    }
  }
}

#define NT 48
typedef struct { const float *G; int w, h; float cx, cy, hx, hy, kb, kg, ks, ux[NT], uy[NT], nx[NT], ny[NT]; } Elips;

/* rata-rata beda terang searah garis normal pada elips berukuran ro kali; positif bila makin gelap ke luar */
static inline float rata(const Elips *e, const float *X, float ro, int loncat) {
  const float ax = e->cx + e->hx * X[0] + 0.5f, ay = e->cy + e->hy * X[1] + 0.5f, bx = e->hx * ro * X[2], by = e->hy * ro * X[3]; float t = 0;
  for (int i = 0; i < NT; i += loncat) {
    int x = (int)(ax + bx * e->ux[i]), y = (int)(ay + by * e->uy[i]); if ((unsigned)x >= (unsigned)e->w || (unsigned)y >= (unsigned)e->h) continue;
    const float *g = e->G + 2 * (y * e->w + x); float v = -(g[0] * e->nx[i] + g[1] * e->ny[i]); t += v < -90 ? -90 : v > 90 ? 90 : v;
  }
  return t * loncat / NT;
}
static inline float atas(float v, float b) { return v < b ? b : v; }
/* Bibir pipa lebih terang daripada celah di luarnya dan daripada bagian dalamnya. */
static float nilai(const Elips *e, const float *X, int teliti) {
  float o = rata(e, X, 1, teliti ? 1 : 3), d = -rata(e, X, 0.86f, teliti ? 1 : 3);
  if (teliti) { d = atas(d, -rata(e, X, 0.82f, 1)); d = atas(d, -rata(e, X, 0.90f, 1)); }
  return o + 0.7f * d - e->kb * MUTLAK(X[2] - X[3]) - e->kg * (MUTLAK(X[0]) + MUTLAK(X[1])) - e->ks * MUTLAK(X[2] + X[3] - 2);
}

/* Cari geseran dan ukuran elips yang paling pas dengan bibir pipa.
   G: hasil miring(); el: tengah dan setengah ukuran kotak awal (4 angka per pipa); u: bentuk elipsnya, NT titik (x, y)
   ternormalkan ke -1..1; luas: 1 = ukuran elipsnya boleh jauh berubah, 0 = hampir tetap; out: x1, y1, x2, y2, nilai (5 angka per pipa). */
EKSPOR("tepi") void tepi(const float *G, int w, int h, int n, const float *el, const float *u, int luas, float *out) {
  for (int k = 0; k < n; k++) {
    Elips e = { G, w, h, el[4 * k], el[4 * k + 1], el[4 * k + 2], el[4 * k + 3], luas ? 14 : 60, 10, luas ? 0 : 20 }; const float *U = u + 2 * NT * k;
    for (int i = 0; i < NT; i++) { float a = U[2 * i] * e.hy, b = U[2 * i + 1] * e.hx, l = AKARF(a * a + b * b) + 1e-9f; e.ux[i] = U[2 * i]; e.uy[i] = U[2 * i + 1]; e.nx[i] = a / l; e.ny[i] = b / l; }
    float q[4] = { 0, 0, 1, 1 }, bs = -1e9f; const int lv = 2 * e.hy > 113 ? 0 : 1, m = 4, r = luas ? 5 : 3; const float st = 0.06f, s0 = luas ? 0.8f : 0.94f, ds = 0.06f;
    e.G = G + 2 * lv * w * h;
    for (int a = -m; a <= m; a++) for (int b = -m; b <= m; b++) for (int c = 0; c < r; c++) for (int d = maxi(0, c - 2); d <= mini(r - 1, c + 2); d++) {
      float X[4] = { a * st, b * st, s0 + ds * c, s0 + ds * d }, v = nilai(&e, X, 0); if (v > bs) { bs = v; for (int i = 0; i < 4; i++) q[i] = X[i]; }
    }
    /* perhalus: geser satu angka setiap kali, langkahnya diperkecil bila sudah tidak membaik */
    e.G = G + 2 * w * h; bs = nilai(&e, q, 1);
    for (float t = 0.03f; t > 0.003f; t *= 0.5f) {
      if (t < 0.012f && e.G < G + 4 * w * h) { e.G = G + 4 * w * h; bs = nilai(&e, q, 1); }
      for (int it = 0; it < 6; it++) {
        float b = bs, z[4];
        for (int i = 0; i < 12; i++) {                       /* 4 angka satu-satu, lalu sisi kiri/kanan/atas/bawah saja */
          float X[4] = { q[0], q[1], q[2], q[3] }, g = i & 1 ? t : -t; int j = i >> 1;
          if (j < 4) X[j] += g; else { X[j - 4] += g / 2; X[j - 2] += g / 2; }
          float v = nilai(&e, X, 1); if (v > b) { b = v; for (int a = 0; a < 4; a++) z[a] = X[a]; }
        }
        for (int j = 0; j < 2; j++) for (int g = -1; g < 2; g += 2) { float X[4] = { q[0], q[1], q[2], q[3] }; X[j] += g * t / 2; X[j + 2] -= g * t / 2; float v = nilai(&e, X, 1); if (v > b) { b = v; for (int a = 0; a < 4; a++) z[a] = X[a]; } }
        if (b <= bs + 1e-4f) break; bs = b; for (int a = 0; a < 4; a++) q[a] = z[a];
      }
    }
    float *o = out + 5 * k; o[0] = e.cx + e.hx * (q[0] - q[2]); o[1] = e.cy + e.hy * (q[1] - q[3]); o[2] = e.cx + e.hx * (q[0] + q[2]); o[3] = e.cy + e.hy * (q[1] + q[3]); o[4] = bs;
  }
}
