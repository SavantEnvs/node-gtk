// GLib/Gio text parsers reached through the binding's string, GError and out-argument conversion.
'use strict'
const { gi, Reader, safe } = require('./common.js')
const GLib = gi.require('GLib')
const Gio = gi.require('Gio')

const ops = [
  s => GLib.Variant.parse(null, s, null, null).print(true),
  s => { const k = new GLib.KeyFile(); k.loadFromData(s, -1, 0); return k.getGroups().concat(k.toData()) },
  s => GLib.markupEscapeText(s, -1),
  s => GLib.uriParse(s, 0).getHost(),
  s => GLib.uriParse(s, 1 << 3).toString(),
  s => Gio.contentTypeGuess(s, Buffer.from(s)),
  s => Gio.DBusNodeInfo.newForXml(s).generateXml(0, GLib.String.new_('')),  // GString from g_string_new, never zeroed
  s => { const b = new GLib.BookmarkFile(); b.loadFromData(s, Buffer.byteLength(s.split('\0')[0], 'utf8'))  /* length must match the C string the binding passes */; return b.toData() },
  s => GLib.DateTime.newFromIso8601(s, null).format('%c'),
  s => GLib.shellParseArgv(s),
  s => GLib.shellUnquote(s),
  s => GLib.VariantType.stringIsValid(s),
  s => GLib.Variant.parseErrorPrintContext ? 0 : GLib.uriUnescapeString(s, null),
  s => GLib.uriSplit(s, 0),
  s => Gio.DBusAddress ? 0 : 0,
  s => GLib.pathGetBasename(s) + GLib.filenameToUri('/' + s, null),
  s => Gio.dbusIsAddress(s),
  s => Gio.dbusIsGuid(s),
  s => GLib.Variant.newParsed ? 0 : 0,
  s => { const k = new GLib.KeyFile(); k.loadFromData('[g]\nk=' + s + '\n', -1, 0); return [k.getStringList('g', 'k'), k.getInteger('g', 'k'), k.getBoolean('g', 'k'), k.getDouble('g', 'k')] },
]

module.exports = function (data) {
  const r = new Reader(data)
  const op = ops[r.byte() % ops.length]
  const s = r.rest().toString('latin1')
  safe(() => op(s))
}
