// JS -> GI argument marshalling: array / GBytes / variant-array / GObject-array IN arguments with
// fuzzed element types, null and invalid values (src/value.cc, src/function.cc).
'use strict'
const { gi, Reader, safe } = require('./common.js')
const GLib = gi.require('GLib')
const Gio = gi.require('Gio')
const GObject = gi.require('GObject')
const GdkPixbuf = gi.require('GdkPixbuf')

function objects(r) {
  return r.array(0, () => (r.byte() & 3) === 0 ? r.value() : new Gio.SimpleAction({ name: 'a' + r.byte() }))
}
function variants(r) {
  return r.array(0, () => {
    switch (r.byte() % 5) {
      case 0: return GLib.Variant.newString(r.str())
      case 1: return GLib.Variant.newInt32(r.int())
      case 2: return GLib.Variant.newStrv(r.array(0, () => r.str()))
      case 3: return GLib.Variant.newBoolean(r.byte() & 1)
      default: return r.value()
    }
  })
}

// g_bytes_new_take / pixbuf data must hold rowstride*(height-1)+width*3 bytes for the declared geometry.
function pixbufFromData(r) {
  const w = (r.byte() & 31) + 1, h = (r.byte() & 31) + 1, stride = w * 3
  const buf = Buffer.alloc(stride * h)
  Buffer.from(r.str(24)).copy(buf)
  return GdkPixbuf.Pixbuf.newFromData(buf, 0, false, 8, w, h, stride)
}

const ops = [
  r => GLib.strjoinv(r.value(), r.array(0, () => r.value())),
  r => GLib.base64Encode(r.value()),
  r => GLib.computeChecksumForData(r.int(), r.value()),
  r => GLib.Variant.newTuple(variants(r)),
  r => GLib.Variant.newStrv(r.array(0, () => r.value())),
  r => GLib.Variant.newArray(r.byte() & 1 ? null : r.value(), variants(r)),
  r => GLib.Variant.newBytestring(r.value()),
  r => GLib.markupEscapeText(r.value(), -1),
  r => new GLib.Bytes(r.value()),
  r => {
    const t = GObject.typeFromName('GSimpleAction')
    const s = new Gio.ListStore({ itemType: t })
    s.splice(r.int() & 7, r.int() & 7, objects(r))
    s.append(r.value())
    return s.getItem(r.int() & 7)
  },
  r => GLib.shellParseArgv(r.value()),
  r => GLib.uriJoinWithUser(r.int(), r.value(), r.value(), r.value(), r.value(), r.int(), r.value(), r.value(), r.value()),
  r => pixbufFromData(r),
  r => {
    const t = r.str()
    if (!GLib.VariantType.stringIsValid(t)) return 0  // g_variant_type_new requires a valid type string
    return GLib.Variant.newFromBytes(GLib.VariantType.new_(t), new GLib.Bytes(r.value()), false).print(true)
  },
  r => GLib.utf8Strlen(r.value(), -1),
  r => GLib.convert(r.value(), -1, r.value(), r.value()),
  r => GLib.filenameDisplayName(r.value()),
  r => GLib.unicharToUtf8(r.int()),
  r => GLib.Variant.newObjectPath(r.value()),
  r => GLib.ascii_strtoll ? GLib.ascii_strtoll(r.value(), null, r.int()) : 0,
]

module.exports = function (data) {
  const r = new Reader(data)
  let n = 0
  while (!r.eof() && n++ < 8) {
    const op = ops[r.byte() % ops.length]
    safe(() => op(r))
  }
}
