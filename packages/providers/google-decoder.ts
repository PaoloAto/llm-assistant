// This profile accepts newline-terminated UTF-8 only. Byte budgets apply before parsing.
const lineBytes = 64 * 1024
const streamBytes = 1024 * 1024
const recordLimit = 1024

// JSON.parse otherwise silently keeps only the last spelling of a duplicate key.
// Inspect bounded tokens before parsing. Let the native parser enforce JSON grammar.
function parseLine(bytes: Uint8Array): unknown {
  const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  const stack: Array<Set<string> | null> = []
  let fields = 0
  let key = ''
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]
    if (ch === '{' || ch === '[') {
      if (stack.length >= 6) throw Error()
      stack.push(ch === '{' ? new Set() : null)
    } else if (ch === '}' || ch === ']') {
      stack.pop()
    } else if (ch === '"') {
      const start = i
      while (++i < source.length && source[i] !== '"') {
        if (source[i] === '\\') i++
      }
      const value: string = JSON.parse(source.slice(start, i + 1))
      if (!value.isWellFormed() || value.includes('\0')) throw Error()
      let next = i + 1
      while (source[next] === ' ' || source[next] === '\t') next++
      if (source[next] === ':') {
        const keys = stack.at(-1)
        if (!keys || ++fields > 48 || keys.has(value) || value === '__proto__') throw Error()
        keys.add(value)
        key = value
      }
    } else if (ch === '-' || (ch && ch >= '0' && ch <= '9')) {
      const start = i
      while (i + 1 < source.length && /[0-9.eE+-]/.test(source[i + 1] ?? '')) i++
      const raw = source.slice(start, i + 1)
      // Keep counts lexical integers, including near the JS rounding boundary.
      if (!/^[0-9]+$/.test(raw) && !(key === 'duration_seconds' && /^[0-9]+\.[0-9]{1,12}$/.test(raw)))
        throw Error()
    }
  }
  return JSON.parse(source)
}

export class GoogleDecoder {
  #buffer = new Uint8Array(lineBytes)
  #used = 0
  #total = 0
  #records = 0
  #closed = false

  feed(bytes: Uint8Array, receive: (record: unknown) => void) {
    try {
      if (this.#closed || !(bytes instanceof Uint8Array)) throw Error()
      this.#total += bytes.byteLength
      if (this.#total > streamBytes) throw Error()
      for (const byte of bytes) {
        if (byte === 10) {
          if (++this.#records > recordLimit) throw Error()
          const end = this.#used - (this.#buffer[this.#used - 1] === 13 ? 1 : 0)
          const line = this.#buffer.subarray(0, end)
          if (!line.length || line.includes(13)) throw Error()
          receive(parseLine(line))
          this.#used = 0
        } else {
          if (this.#used === lineBytes) throw Error()
          this.#buffer[this.#used++] = byte
        }
      }
    } catch {
      this.close()
      throw Error('INVALID_STREAM')
    }
  }

  close() {
    const clean = !this.#closed && this.#used === 0 && this.#records > 0
    this.#closed = true
    this.#buffer.fill(0)
    this.#buffer = new Uint8Array(0)
    this.#used = 0
    return clean
  }
}
