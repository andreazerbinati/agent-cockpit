// Reads one value from the files of a LevelDB database that another program has open. It never opens the
// database as such, which would take its lock: it only reads the files. Checksums are not verified.
// https://github.com/google/leveldb/blob/main/doc/log_format.md and table_format.md
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { unsnappy } from './snappy'
import { readVarint } from './varint'

const LOG_BLOCK = 32 * 1024
const LOG_HEADER = 7
const TABLE_FOOTER = 48
const TABLE_MAGIC = Buffer.from('57fb808b247547db', 'hex')
/** Sequence number and type at the end of each key of a table. */
const KEY_TRAILER = 8

type KeyMatch = (key: Buffer) => boolean

/** A write of the wanted key; `value` is null when the write deleted it. */
interface Write {
  sequence: bigint
  value: Buffer | null
}

function newer(a: Write | null, b: Write | null): Write | null {
  if (a === null) return b
  if (b === null) return a
  return b.sequence > a.sequence ? b : a
}

function slice(bytes: Buffer, from: number, length: number): Buffer {
  if (from + length > bytes.length) throw new Error('leveldb: out of range')
  return bytes.subarray(from, from + length)
}

/** The complete records of a log. The last one can be cut while the other program writes it: it is left out. */
function logRecords(log: Buffer): Buffer[] {
  const records: Buffer[] = []
  let parts: Buffer[] = []
  for (let block = 0; block < log.length; block += LOG_BLOCK) {
    const end = Math.min(block + LOG_BLOCK, log.length)
    let at = block
    while (at + LOG_HEADER <= end) {
      const length = log.readUInt16LE(at + 4)
      const type = log.readUInt8(at + 6)
      const from = at + LOG_HEADER
      if (type === 0 || from + length > end) break
      const part = log.subarray(from, from + length)
      at = from + length
      if (type === 1) records.push(part)
      else if (type === 2) parts = [part]
      else {
        parts.push(part)
        if (type === 4) {
          records.push(Buffer.concat(parts))
          parts = []
        }
      }
    }
  }
  return records
}

/** Each record of a log is a batch of writes with consecutive sequence numbers. */
export function newestInLog(log: Buffer, matches: KeyMatch): Write | null {
  let newest: Write | null = null
  for (const record of logRecords(log)) {
    const first = record.readBigUInt64LE(0)
    const count = record.readUInt32LE(8)
    let at = 12
    for (let i = 0; i < count; i++) {
      const isPut = record.readUInt8(at) === 1
      let length: number
      ;[length, at] = readVarint(record, at + 1)
      const key = slice(record, at, length)
      at += length
      let value: Buffer | null = null
      if (isPut) {
        ;[length, at] = readVarint(record, at)
        value = slice(record, at, length)
        at += length
      }
      if (matches(key)) newest = newer(newest, { sequence: first + BigInt(i), value })
    }
  }
  return newest
}

function tableBlock(table: Buffer, handle: Buffer): Buffer {
  const [offset, next] = readVarint(handle, 0)
  const [size] = readVarint(handle, next)
  const block = slice(table, offset, size)
  const compression = table.readUInt8(offset + size)
  if (compression === 0) return block
  if (compression === 1) return unsnappy(block)
  throw new Error('leveldb: unknown block compression')
}

function* blockEntries(block: Buffer): Generator<[key: Buffer, value: Buffer]> {
  const restarts = block.readUInt32LE(block.length - 4)
  const end = block.length - 4 - 4 * restarts
  let at = 0
  let key: Buffer = Buffer.alloc(0)
  while (at < end) {
    let shared: number, rest: number, length: number
    ;[shared, at] = readVarint(block, at)
    ;[rest, at] = readVarint(block, at)
    ;[length, at] = readVarint(block, at)
    key = Buffer.concat([key.subarray(0, shared), slice(block, at, rest)])
    at += rest
    yield [key, slice(block, at, length)]
    at += length
  }
}

export function newestInTable(table: Buffer, matches: KeyMatch): Write | null {
  const footer = slice(table, table.length - TABLE_FOOTER, TABLE_FOOTER)
  if (!footer.subarray(-TABLE_MAGIC.length).equals(TABLE_MAGIC)) throw new Error('leveldb: not a table')
  // Two block handles: the meta index, not needed, then the index of the data blocks.
  let at = 0
  ;[, at] = readVarint(footer, at)
  ;[, at] = readVarint(footer, at)
  let newest: Write | null = null
  for (const [, handle] of blockEntries(tableBlock(table, footer.subarray(at)))) {
    for (const [key, value] of blockEntries(tableBlock(table, handle))) {
      if (!matches(key.subarray(0, -KEY_TRAILER))) continue
      const trailer = key.readBigUInt64LE(key.length - KEY_TRAILER)
      const isPut = (trailer & 255n) === 1n
      // A copy, not a view: the table can be let go.
      newest = newer(newest, { sequence: trailer >> 8n, value: isPut ? Buffer.from(value) : null })
    }
  }
  return newest
}

/**
 * Finds the newest value of one key. Tables never change once written, so what each one holds is kept
 * between reads; the logs hold newer writes than any table, so the tables are read only when no log has the key.
 */
export function createNewestValueReader(
  dir: string,
  matches: KeyMatch
): { stamp(): Promise<string | null>; read(): Promise<Buffer | null> } {
  const tables = new Map<string, Write | null>()

  async function files(extension: string): Promise<string[]> {
    return (await readdir(dir)).filter((name) => name.endsWith(extension)).sort()
  }

  return {
    /** Changes whenever the database is written; null when it does not exist. */
    async stamp() {
      let logs: string[]
      try {
        logs = await files('.log')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
      const infos = await Promise.all(logs.map((name) => stat(join(dir, name))))
      return JSON.stringify(logs.map((name, i) => [name, infos[i]!.size, infos[i]!.mtimeMs]))
    },

    async read() {
      let newest: Write | null = null
      for (const name of await files('.log')) {
        newest = newer(newest, newestInLog(await readFile(join(dir, name)), matches))
      }
      if (newest !== null) return newest.value
      const names = await files('.ldb')
      for (const known of tables.keys()) if (!names.includes(known)) tables.delete(known)
      for (const name of names) {
        if (!tables.has(name)) tables.set(name, newestInTable(await readFile(join(dir, name)), matches))
        newest = newer(newest, tables.get(name) ?? null)
      }
      return newest?.value ?? null
    }
  }
}
