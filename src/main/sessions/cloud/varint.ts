/** Reads the little-endian base-128 integer at `at`; returns it with the position after it. */
export function readVarint(bytes: Buffer, at: number): [value: number, next: number] {
  let value = 0
  let factor = 1
  let next = at
  for (;;) {
    const byte = bytes.readUInt8(next++)
    value += (byte & 127) * factor
    if (byte < 128) return [value, next]
    factor *= 128
    if (factor > Number.MAX_SAFE_INTEGER) throw new Error('varint too long')
  }
}
