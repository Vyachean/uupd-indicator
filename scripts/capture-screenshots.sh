#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
OUTPUT_DIR="${SCREENSHOT_OUTPUT_DIR:-$REPO_ROOT/screenshot-artifacts}"
capture_dir="$(mktemp -d "${TMPDIR:-/tmp}/uupd-screenshots.XXXXXX")"
trap 'rm -rf -- "$capture_dir"' EXIT

for tool in gnome-shell-test-tool gnome-shell gnome-extensions dbus-run-session; do
  command -v "$tool" >/dev/null 2>&1 || { echo "ERROR: $tool is required for rendered screenshots" >&2; exit 1; }
done

# CI already built, packaged, and exercised the fixture. Locally, make the
# packaged extension once; the capture harness itself supplies deterministic state.
if [[ "${SCREENSHOT_REUSE_PACKAGE:-0}" != 1 ]]; then
  npm --prefix "$REPO_ROOT" run build
  bash "$SCRIPT_DIR/package-extension.sh"
fi

mkdir -p -- "$capture_dir/png"
SCREENSHOT_CAPTURE_DIR="$capture_dir/png" \
  SMOKE_ARCHIVE="$REPO_ROOT/build-artifacts/uupd-indicator@vyachean.github.io.shell-extension.zip" \
  SMOKE_TEST_SCRIPT=test-artifacts/tests/capture-screenshots.js \
  bash "$SCRIPT_DIR/run-smoke-test.sh"

shopt -s nullglob
images=("$capture_dir/png"/*.png)
expected=(running-indicator.png running-popup.png restart-required-indicator.png restart-required-popup.png failed-popup.png always-idle-indicator.png preferences.png)
[[ ${#images[@]} -eq ${#expected[@]} ]] || { echo "ERROR: expected ${#expected[@]} captures, found ${#images[@]}" >&2; exit 1; }
for name in "${expected[@]}"; do
  [[ -s "$capture_dir/png/$name" ]] || { echo "ERROR: required capture missing: $name" >&2; exit 1; }
done
python3 - "$capture_dir/png" "${expected[@]}" <<'PY'
import pathlib, struct, sys, zlib
root = pathlib.Path(sys.argv[1])
for name in sys.argv[2:]:
    data = (root / name).read_bytes()
    if data[:8] != b'\x89PNG\r\n\x1a\n': raise SystemExit(f'ERROR: invalid PNG signature: {name}')
    pos, chunks, width, height, depth, color = 8, [], 0, 0, 0, 0
    while pos < len(data):
        size = struct.unpack('>I', data[pos:pos+4])[0]; kind = data[pos+4:pos+8]
        payload = data[pos+8:pos+8+size]; crc = struct.unpack('>I', data[pos+8+size:pos+12+size])[0]
        if zlib.crc32(kind + payload) & 0xffffffff != crc: raise SystemExit(f'ERROR: PNG CRC mismatch: {name}')
        if kind == b'IHDR': width, height, depth, color = struct.unpack('>IIBB', payload[:10])
        if kind == b'IDAT': chunks.append(payload)
        pos += size + 12
        if kind == b'IEND': break
    if width < 64 or height < 64: raise SystemExit(f'ERROR: implausible PNG dimensions {width}x{height}: {name}')
    channels = {0:1, 2:3, 4:2, 6:4}.get(color)
    if depth != 8 or channels is None: raise SystemExit(f'ERROR: unsupported PNG pixel format: {name}')
    raw = zlib.decompress(b''.join(chunks)); stride = width * channels
    if len(raw) != height * (stride + 1): raise SystemExit(f'ERROR: truncated PNG pixels: {name}')
    previous = bytearray(stride); samples = set(); offset = 0
    for y in range(height):
        filt = raw[offset]; offset += 1; row = bytearray(raw[offset:offset+stride]); offset += stride
        for x in range(stride):
            a = row[x-channels] if x >= channels else 0; b = previous[x]; c = previous[x-channels] if x >= channels else 0
            if filt == 1: row[x] = (row[x] + a) & 255
            elif filt == 2: row[x] = (row[x] + b) & 255
            elif filt == 3: row[x] = (row[x] + (a+b)//2) & 255
            elif filt == 4:
                p=a+b-c; pa=abs(p-a); pb=abs(p-b); pc=abs(p-c); row[x]=(row[x]+(a if pa<=pb and pa<=pc else b if pb<=pc else c))&255
            elif filt != 0: raise SystemExit(f'ERROR: invalid PNG filter: {name}')
        if y % max(1, height//64) == 0: samples.update(row[::max(1, stride//256)])
        previous = row
    if len(samples) < 3: raise SystemExit(f'ERROR: blank/near-blank PNG: {name}')
    print(f'Validated {name}: {width}x{height}, decoded pixels')
PY
mkdir -p -- "$OUTPUT_DIR"
cp -- "${images[@]}" "$OUTPUT_DIR/"
# Generate a reviewable documentation candidate; never write tracked images here.
if [[ "${SCREENSHOT_PUBLISH_DOCS:-0}" == 1 ]]; then
mkdir -p -- "$OUTPUT_DIR/documentation"
for mapping in \
  "running-indicator.png:screenshot1.png" \
  "running-popup.png:screenshot2.png" \
  "restart-required-popup.png:screenshot3.png" \
  "restart-required-indicator.png:screenshot-reboot-required-indicator.png"; do
  source_name="${mapping%%:*}"
  target_name="${mapping#*:}"
  cp -- "$capture_dir/png/$source_name" "$OUTPUT_DIR/documentation/$target_name"
done
fi
printf 'Captured %d rendered PNG files in %s\n' "${#images[@]}" "$OUTPUT_DIR"
