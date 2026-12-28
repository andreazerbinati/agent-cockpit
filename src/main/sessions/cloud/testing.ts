// Writes the files the cloud session reader reads, as LevelDB and Chromium do. For tests only.
import { serialize } from 'node:v8'

export interface TestWrite {
  key: Buffer
  value: Buffer | null
}

export function varint(value: number): Buffer {
  const bytes: number[] = []
  let rest = value
  while (rest > 127) {
    bytes.push((rest % 128) | 128)
    rest = Math.floor(rest / 128)
  }
  return Buffer.from([...bytes, rest])
}

/** Snappy with literals only: valid, though it compresses nothing. */
export function snappyLiterals(bytes: Buffer): Buffer {
  const parts = [varint(bytes.length)]
  for (let at = 0; at < bytes.length; at += 60) {
    const part = bytes.subarray(at, at + 60)
    parts.push(Buffer.from([(part.length - 1) << 2]), part)
  }
  return Buffer.concat(parts)
}

/** The key of a string in index `index` of an object store. */
export function storeKey(text: string, index = 1): Buffer {
  const utf16 = Buffer.from(text, 'utf16le').swap16()
  return Buffer.concat([Buffer.from([0, 1, 1, index, 1]), varint(text.length), utf16])
}

export function storedValue(value: unknown, compress = true): Buffer {
  const envelope = Buffer.concat([Buffer.from([0xff, 0x15, 0xfe]), Buffer.alloc(12), serialize(value)])
  const bytes = compress ? Buffer.concat([Buffer.from([0xff, 0x11, 2]), snappyLiterals(envelope)]) : envelope
  return Buffer.concat([varint(300), bytes])
}

function batch(sequence: number, writes: TestWrite[]): Buffer {
  const head = Buffer.alloc(12)
  head.writeBigUInt64LE(BigInt(sequence), 0)
  head.writeUInt32LE(writes.length, 8)
  const parts = writes.flatMap(({ key, value }) =>
    value === null
      ? [Buffer.from([0]), varint(key.length), key]
      : [Buffer.from([1]), varint(key.length), key, varint(value.length), value]
  )
  return Buffer.concat([head, ...parts])
}

/** A log with one batch per item, split over blocks of 32 KiB as the format asks. */
export function logFile(batches: { sequence: number; writes: TestWrite[] }[]): Buffer {
  const out: Buffer[] = []
  let used = 0
  for (const { sequence, writes } of batches) {
    let rest = batch(sequence, writes)
    let isFirst = true
    do {
      let room = 32768 - (used % 32768)
      if (room < 7) {
        out.push(Buffer.alloc(room))
        used += room
        room = 32768
      }
      const part = rest.subarray(0, room - 7)
      rest = rest.subarray(part.length)
      const isLast = rest.length === 0
      const head = Buffer.alloc(7)
      head.writeUInt16LE(part.length, 4)
      head.writeUInt8(isFirst ? (isLast ? 1 : 2) : isLast ? 4 : 3, 6)
      out.push(head, part)
      used += 7 + part.length
      isFirst = false
    } while (rest.length > 0)
  }
  return Buffer.concat(out)
}

function block(entries: [Buffer, Buffer][]): Buffer {
  const parts: Buffer[] = []
  let previous = Buffer.alloc(0)
  for (const [key, value] of entries) {
    let shared = 0
    while (shared < key.length && shared < previous.length && key[shared] === previous[shared]) shared++
    parts.push(varint(shared), varint(key.length - shared), varint(value.length), key.subarray(shared), value)
    previous = Buffer.from(key)
  }
  const restarts = Buffer.alloc(8)
  restarts.writeUInt32LE(1, 4)
  return Buffer.concat([...parts, restarts])
}

/** A table with one compressed data block. */
export function tableFile(writes: (TestWrite & { sequence: number })[]): Buffer {
  const data = snappyLiterals(
    block(
      writes.map(({ key, value, sequence }) => {
        const trailer = Buffer.alloc(8)
        trailer.writeBigUInt64LE((BigInt(sequence) << 8n) | (value === null ? 0n : 1n))
        return [Buffer.concat([key, trailer]), value ?? Buffer.alloc(0)]
      })
    )
  )
  const index = block([[Buffer.from('z'), Buffer.concat([varint(0), varint(data.length)])]])
  const footer = Buffer.alloc(48)
  Buffer.concat([varint(0), varint(0), varint(data.length + 5), varint(index.length)]).copy(footer)
  Buffer.from('57fb808b247547db', 'hex').copy(footer, 40)
  return Buffer.concat([data, Buffer.from([1, 0, 0, 0, 0]), index, Buffer.alloc(5), footer])
}
