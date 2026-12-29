// GObject construction, property set/get, GValue autoboxing and signal connect/emit with fuzzed JS
// values, including invalid objects (src/gobject.cc, src/closure.cc, src/param_spec.cc, src/value.cc).
'use strict'
const { gi, Reader, safe } = require('./common.js')
const GLib = gi.require('GLib')
const Gio = gi.require('Gio')
const GObject = gi.require('GObject')

module.exports = function (data) {
  const r = new Reader(data)
  const props = safe(() => ({ name: r.str(8) || 'x', enabled: r.value(), state: r.value(), parameterType: r.value() })) || { name: 'x' }
  const a = safe(() => new Gio.SimpleAction(props)) || new Gio.SimpleAction({ name: 'fallback' })
  const objs = [a, new Gio.Menu(), new Gio.MemoryInputStream(), r.value(), {}, Object.create(a)]
  for (let n = 0; !r.eof() && n < 12; n++) {
    const target = objs[r.byte() % objs.length]
    switch (r.byte() % 9) {
      case 0: safe(() => { a.enabled = r.value() }); break
      case 1: safe(() => { a.state = r.value() }); break
      case 2: safe(() => a.connect(r.str(8), () => r.value())); break
      case 3: safe(() => a.activate(r.value())); break
      case 4: safe(() => a.changeState(r.value())); break
      case 5: safe(() => GObject.Object.prototype.getProperty.call(target, r.str(8))); break
      case 6: safe(() => GObject.Object.prototype.setProperty.call(target, r.str(8), r.value())); break
      case 7: safe(() => GObject.signalEmitByName(target, r.str(8), r.value())); break
      default: safe(() => { const m = objs[1]; m.append(r.value(), r.value()); m.insertItem(r.int() & 3, r.value()) }); break
    }
  }
}
