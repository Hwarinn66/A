#!/bin/sh
# Kompilasi alat/peta.c ke WebAssembly lalu sisipkan ke peta.js (perlu clang dan wasm-ld, mis. paket clang + lld).
set -e
cd "$(dirname "$0")"
clang --target=wasm32 -O3 -msimd128 -mbulk-memory -ffast-math -fno-builtin-memset -nostdlib -Wall \
  -Wl,--no-entry -Wl,--export=__heap_base -Wl,--strip-all -Wl,-z,stack-size=65536 -o /tmp/peta.wasm peta.c
python3 - <<'PY'
import base64, re
b = base64.b64encode(open('/tmp/peta.wasm', 'rb').read()).decode()
s = open('../peta.js').read()
s, n = re.subn(r"const WASM = '[^']*';", "const WASM = '" + b + "';", s)
assert n == 1, 'penanda WASM tidak ditemukan di peta.js'
open('../peta.js', 'w').write(s)
print('peta.wasm', len(b) * 3 // 4, 'bita, disisipkan ke peta.js')
PY
