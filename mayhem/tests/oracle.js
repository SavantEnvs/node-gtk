// Known-answer checks of the node-gtk addon (normal-flags build): input -> asserted output.
'use strict'
const root = process.argv[2]
const gi = require(root + '/lib')
const GLib = gi.require('GLib')
const Gio = gi.require('Gio')
const GdkPixbuf = gi.require('GdkPixbuf')
const zlib = require('zlib')
let pass = 0, fail = 0
function eq(name, f, want) {
  let got
  try { got = f() } catch (e) { got = 'EXC ' + e.message }
  if (JSON.stringify(got, (k, v) => typeof v === 'bigint' ? Number(v) : v) === JSON.stringify(want)) pass++
  else { fail++; console.log('FAIL', name, 'got', got, 'want', want) }
}
eq('variant.parse', () => GLib.Variant.parse(null, '(1, "a")', null, null).print(true), "(1, 'a')")
eq('variant.parse2', () => GLib.Variant.parse(null, '[1,2,3]', null, null).print(true), '[1, 2, 3]')
eq('keyfile', () => { const k = new GLib.KeyFile(); k.loadFromData('[a]\nb=c\nn=42\n', -1, 0); return [k.getString('a', 'b'), k.getInteger('a', 'n'), k.getKeys('a')[0]] }, ['c', 42, ['b', 'n']])
eq('uri', () => { const u = GLib.uriParse('http://user@example.com:8080/p/q?x=1#f', 0); return [u.getScheme(), u.getHost(), u.getPort(), u.getPath(), u.getQuery(), u.getFragment()] }, ['http', 'example.com', 8080, '/p/q', 'x=1', 'f'])
eq('b64', () => GLib.base64Encode(Buffer.from('hello')), 'aGVsbG8=')
eq('strjoinv', () => GLib.strjoinv('-', ['a', 'b', 'c']), 'a-b-c')
eq('shell', () => GLib.shellParseArgv('a "b c" d')[1], ['a', 'b c', 'd'])
eq('markup', () => GLib.markupEscapeText('<a&b>', -1), '&lt;a&amp;b&gt;')
eq('datetime', () => { const d = GLib.DateTime.newFromIso8601('2020-02-03T04:05:06Z', null); return [d.getYear(), d.getMonth(), d.getDayOfMonth(), d.getHour()] }, [2020, 2, 3, 4])
eq('checksum', () => GLib.computeChecksumForData(GLib.ChecksumType.MD5, Buffer.from('abc')), '900150983cd24fb0d6963f7d28e17f72')
eq('contenttype', () => Gio.contentTypeGuess('x.png', null)[0], 'image/png')
eq('dbus xml', () => Gio.DBusNodeInfo.newForXml('<node name="/org/x"><interface name="org.x.I"/></node>').path, '/org/x')
eq('union field', () => { const v = new GLib.TokenValue(); v.vInt = 1234; return v.vInt }, 1234)
eq('timeval', () => { const t = new GLib.TimeVal(); t.tvSec = 77; t.tvUsec = 5; return [t.tvSec, t.tvUsec] }, [77, 5])
eq('variant tuple', () => GLib.Variant.newTuple([GLib.Variant.newString('x'), GLib.Variant.newInt32(7)]).print(true), "('x', 7)")
eq('strv', () => GLib.Variant.newStrv(['p', 'q']).print(true), "['p', 'q']")
eq('simple action', () => { const a = new Gio.SimpleAction({ name: 'act' }); let n = 0; a.connect('activate', () => { n++ }); a.activate(null); a.activate(null); return [a.name, n] }, ['act', 2])
function png() {
  const crc = zlib.crc32 || (b => { let c, t = [], r = 0xffffffff; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } for (const x of b) r = t[(r ^ x) & 255] ^ (r >>> 8); return (r ^ 0xffffffff) >>> 0 })
  const ch = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]); const o = Buffer.alloc(4); o.writeUInt32BE(b.length - 4); const c = Buffer.alloc(4); c.writeUInt32BE(crc(b)); return Buffer.concat([o, b, c]) }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(3, 0); ih.writeUInt32BE(2, 4); ih[8] = 8; ih[9] = 2
  const raw = Buffer.concat([0, 1].map(() => Buffer.concat([Buffer.from([0]), Buffer.alloc(9, 0x7f)])))
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), ch('IHDR', ih), ch('IDAT', zlib.deflateSync(raw)), ch('IEND', Buffer.alloc(0))])
}
eq('pixbuf', () => { const l = new GdkPixbuf.PixbufLoader(); l.write(png()); l.close(); const p = l.getPixbuf(); return [p.getWidth(), p.getHeight()] }, [3, 2])
console.log(`ORACLE pass=${pass} fail=${fail}`)
process.exit(0)
