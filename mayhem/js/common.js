// Shared helpers for the fuzz harness modules: load node-gtk from the sanitized build and decode
// fuzz bytes into JS values. Each harness exports one function(Uint8Array) called per input.
'use strict'
const gi = require('/mayhem/build/fuzz-root/lib')

class Reader {
  constructor(buf) { this.b = buf; this.i = 0 }
  byte() { return this.i < this.b.length ? this.b[this.i++] : 0 }
  eof() { return this.i >= this.b.length }
  int() { return (this.byte() << 24 | this.byte() << 16 | this.byte() << 8 | this.byte()) }
  str(max = 24) {
    const n = Math.min(this.byte() % (max + 1), this.b.length - this.i)
    const s = Buffer.from(this.b.subarray(this.i, this.i + n)).toString('latin1')
    this.i += n
    return s
  }
  rest() { const s = Buffer.from(this.b.subarray(this.i)); this.i = this.b.length; return s }
  // an arbitrary JS value: valid, null-ish, or of the wrong type
  value(depth = 0) {
    switch (this.byte() % 12) {
      case 0: return null
      case 1: return undefined
      case 2: return this.int()
      case 3: return this.int() * 4294967296 + this.int()
      case 4: return this.str()
      case 5: return (this.byte() & 1) === 1
      case 6: return {}
      case 7: return depth < 2 ? this.array(depth + 1) : []
      case 8: return Buffer.from(this.str())
      case 9: return NaN
      case 10: return BigInt(this.int())
      default: return () => this.value(depth + 1)
    }
  }
  array(depth = 0, gen) {
    const n = this.byte() % 6
    const out = []
    for (let k = 0; k < n && !this.eof(); k++) out.push(gen ? gen() : this.value(depth))
    return out
  }
}

function safe(f) { try { return f() } catch (e) { return undefined } }

module.exports = { gi, Reader, safe }
