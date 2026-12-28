// Decoder of the raw snappy format (no framing), which LevelDB blocks and large IndexedDB values use.
// https://github.com/google/snappy/blob/main/format_description.txt
import { readVarint } from './varint'

/** Nothing the cockpit reads comes near this size; a larger one means the bytes are not snappy. */
const MAX_LENGTH = 256 * 1024 * 1024

export function unsnappy(input: Buffer): Buffer {
  const [length, start] = readVarint(input, 0)
  if (length > MAX_LENGTH) throw new Error('snappy: implausible length')
  const output = Buffer.alloc(length)
  let from = start
  let to = 0
  while (from < input.length) {
    const tag = input.readUInt8(from++)
    const kind = tag & 3
    if (kind === 0) {
      let size = tag >> 2
      if (size >= 60) {
        const bytes = size - 59
        size = input.readUIntLE(from, bytes)
        from += bytes
      }
      size += 1
      if (from + size > input.length || to + size > length) throw new Error('snappy: literal out of range')
      input.copy(output, to, from, from + size)
      from += size
      to += size
      continue
    }
    let size: number
    let distance: number
    if (kind === 1) {
      size = ((tag >> 2) & 7) + 4
      distance = ((tag >> 5) << 8) | input.readUInt8(from)
      from += 1
    } else {
      size = (tag >> 2) + 1
      distance = kind === 2 ? input.readUInt16LE(from) : input.readUInt32LE(from)
      from += kind === 2 ? 2 : 4
    }
    if (distance === 0 || distance > to || to + size > length) throw new Error('snappy: copy out of range')
    // Byte by byte: a copy may overlap what it is writing.
    for (let i = 0; i < size; i++, to++) output[to] = output[to - distance]!
  }
  if (to !== length) throw new Error('snappy: truncated')
  return output
}
