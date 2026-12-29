// Image decoding through GdkPixbuf.PixbufLoader.write/close (byte-array + length IN arguments)
// and Pixbuf.newFromStreamAtScale.
'use strict'
const { gi, Reader, safe } = require('./common.js')
const GdkPixbuf = gi.require('GdkPixbuf')
const Gio = gi.require('Gio')
const GLib = gi.require('GLib')

// Decoders allocate width*height*channels from the image header and gdk-pixbuf has no limit of its own
// (it only fails when the allocation does), so an 8-byte header can ask for gigabytes and Mayhem
// reports that as an excessive allocation. The library's documented way to bound this is
// gdk_pixbuf_loader_set_size(), called from the "size-prepared" signal (see its docs: "This function
// is useful if you want to scale an image down"), and newFromStreamAtScale does the same internally.
const MAX_DIM = 512

// That cap is not enough: the PNG and GIF loaders call gdk_pixbuf_new(width, height) for the full
// header size before "size-prepared" fires, so a 30000x30000 PNG or a 65535x65535 GIF screen makes
// calloc ask for 3-16 GB (reproduced locally with ASAN_OPTIONS=max_allocation_size_mb=64: calloc <-
// gdk_pixbuf_new). gdk-pixbuf has no limit of its own to cite, so the harness rejects inputs whose
// header declares more than MAX_PIXELS pixels (1 Mpixel = 4 MB of RGBA). Only PNG, GIF and BMP are
// accepted; their headers are parsed below, other formats are rejected because their sizes are not.
const MAX_PIXELS = 1 << 20

// gdk_pixbuf_calculate_rowstride asserts width > 0 (a CRITICAL), so inputs declaring a zero width or
// height anywhere (PNG, BMP, GIF screen or any frame) are rejected: declaredPixels() returns <= 0 for them.
// Objects are released with a forced GC after every input: node-gtk frees native GObjects from weak
// callbacks, and without a GC the loaders/pixbufs pile up (about 60 KB per input) until Mayhem's memory limit.
require('v8').setFlagsFromString('--expose-gc')
const gc = require('vm').runInNewContext('gc')

// Returns the largest width*height the header(s) declare, or -1 if the format is not PNG/GIF/BMP.
function declaredPixels (b) {
  const u16 = (o) => b[o] | (b[o + 1] << 8)
  const u32be = (o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
  const i32 = (o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24))
  const str = (o, n) => String.fromCharCode(...b.subarray(o, o + n))
  if (b.length >= 24 && str(0, 8) === '\x89PNG\r\n\x1a\n') return u32be(16) * u32be(20) // 0 if either is 0
  if (b.length >= 13 && (str(0, 6) === 'GIF87a' || str(0, 6) === 'GIF89a')) {
    let max = u16(6) * u16(8)
    let zero = max === 0
    let o = 13
    if (b[10] & 0x80) o += 3 * (2 << (b[10] & 7))
    while (o < b.length) {
      if (b[o] === 0x21) { // extension: skip its sub-blocks
        o += 2
        while (o < b.length && b[o] !== 0) o += b[o] + 1
        o++
      } else if (b[o] === 0x2c) { // image descriptor
        if (o + 10 > b.length) break
        // the loader grows the canvas to the frame's offset plus size
        if (u16(o + 5) === 0 || u16(o + 7) === 0) zero = true
        max = Math.max(max, (u16(o + 1) + u16(o + 5)) * (u16(o + 3) + u16(o + 7)))
        const flags = b[o + 9]
        o += 10
        if (flags & 0x80) o += 3 * (2 << (flags & 7))
        o++ // LZW minimum code size
        while (o < b.length && b[o] !== 0) o += b[o] + 1
        o++
      } else o++ // padding or unknown byte: the decoder skips these too
    }
    return zero ? 0 : max
  }
  if (b.length >= 26 && str(0, 2) === 'BM') {
    const hs = u16(14) | (u16(16) << 16)
    if (hs === 12) return u16(18) * u16(20)
    if (b.length >= 26 && hs >= 40) return Math.abs(i32(18)) * Math.abs(i32(22))
    return -1
  }
  return -1
}

module.exports = function (data) {
  try { return run(data) } finally { gc() }
}

function run (data) {
  const r = new Reader(data)
  const mode = r.byte() % 3
  const buf = r.rest()
  // gdk_pixbuf_loader_write() requires buf != NULL and count > 0 (it asserts `buf != NULL`);
  // an empty JS buffer reaches it as NULL, so reject it.
  if (buf.length === 0) return -1
  const px = declaredPixels(buf)
  if (px <= 0 || px > MAX_PIXELS) return -1
  if (mode !== 2) {
    const l = new GdkPixbuf.PixbufLoader()
    l.on('size-prepared', (w, h) => {
      if (w > MAX_DIM || h > MAX_DIM) {
        const k = Math.max(w, h) / MAX_DIM
        l.setSize(Math.max(1, Math.floor(w / k)), Math.max(1, Math.floor(h / k)))
      }
    })
    safe(() => l.write(buf))
    safe(() => l.close())
    const p = safe(() => l.getPixbuf())
    if (p) safe(() => [p.getWidth(), p.getHeight(), p.getPixels().length, p.scaleSimple(4, 4, 1)])
  }
  if (mode !== 0) {
    safe(() => GdkPixbuf.Pixbuf.newFromStreamAtScale(
      Gio.MemoryInputStream.newFromBytes(new GLib.Bytes(buf)), MAX_DIM, MAX_DIM, true, null).getWidth())
  }
}
