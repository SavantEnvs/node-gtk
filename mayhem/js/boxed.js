// Boxed/union struct construction, field get/set and copy through the JS wrappers (src/boxed.cc,
// field accessors in src/value.cc; upstream fix d210a5e: union fields read/written at offset 0).
'use strict'
const { gi, Reader, safe } = require('./common.js')
const GLib = gi.require('GLib')

// Only plain-data structs: a zeroed `new T()` is a valid value for them. Types that need g_mutex_init,
// g_string_new, g_checksum_new, g_scanner_new, ... (Mutex, Cond, Once, Private, String, Scanner, Checksum,
// Bytes, KeyFile, Variant) are left out: their methods have documented preconditions on how the
// struct was created, and calling them on a zeroed one is harness misuse, not a binding bug.
// Only the field getters/setters are exercised (never the methods).
const types = [GLib.TokenValue, GLib.TimeVal, GLib.Date, GLib.ScannerConfig, GLib.MarkupParser,
  GLib.DebugKey, GLib.PollFD, GLib.OptionEntry, GLib.SourceFuncs].filter(Boolean)

module.exports = function (data) {
  const r = new Reader(data)
  for (let n = 0; !r.eof() && n < 8; n++) {
    const T = types[r.byte() % types.length]
    const o = safe(() => new T())
    if (!o) continue
    const proto = Object.getPrototypeOf(o)
    const names = Object.getOwnPropertyNames(proto).filter(k => {
      if (k === 'constructor') return false
      const d = Object.getOwnPropertyDescriptor(proto, k)
      return !(typeof d.value === 'function')  // fields only: no method calls on uninitialised structs
    })
    for (let k = 0; k < 4 && !r.eof() && names.length; k++) {
      const name = names[r.byte() % names.length]
      if (r.byte() & 1) safe(() => { o[name] = r.value() })
      else safe(() => o[name])
    }
  }
}
