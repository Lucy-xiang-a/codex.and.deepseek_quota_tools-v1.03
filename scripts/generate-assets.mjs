import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const strokes = [[78, 88, 118, 128], [118, 128, 78, 168], [142, 168, 180, 168]]

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const kind = Buffer.from(type)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(Buffer.concat([kind, data])), 0)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  return Buffer.concat([length, kind, data, checksum])
}

function roundedRect(x, y, width, height, radius, px, py) {
  if (px >= x + radius && px <= x + width - radius) return py >= y && py <= y + height
  if (py >= y + radius && py <= y + height - radius) return px >= x && px <= x + width
  const cx = px < x + radius ? x + radius : x + width - radius
  const cy = py < y + radius ? y + radius : y + height - radius
  return (px - cx) ** 2 + (py - cy) ** 2 <= radius ** 2
}

function distanceToStroke(x, y, [ax, ay, bx, by]) {
  const dx = bx - ax
  const dy = by - ay
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(x - ax - t * dx, y - ay - t * dy)
}

function makePng(size) {
  const pixels = Buffer.alloc(size * size * 4)
  const samples = 4
  const strokeRadius = size <= 32 ? 10 : 8
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = (y * size + x) * 4
      let coverage = 0
      let brightness = 0
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const px = (x + (sx + 0.5) / samples) * 256 / size
          const py = (y + (sy + 0.5) / samples) * 256 / size
          if (!roundedRect(8, 8, 240, 240, 55, px, py)) continue
          coverage += 1
          const ink = strokes.some((stroke) => distanceToStroke(px, py, stroke) <= strokeRadius)
          const interior = roundedRect(10, 10, 236, 236, 53, px, py)
          brightness += ink ? 24 : interior ? 255 : 217
        }
      }
      const value = coverage ? Math.round(brightness / coverage) : 0
      pixels[offset] = value
      pixels[offset + 1] = value
      pixels[offset + 2] = value
      pixels[offset + 3] = Math.round(coverage * 255 / (samples * samples))
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(0x89504e47, 0)
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const rows = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y += 1) {
    rows[y * (size * 4 + 1)] = 0
    pixels.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function makeIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  const entries = []
  let offset = 6 + images.length * 16
  for (const [size, data] of images) {
    const entry = Buffer.alloc(16)
    entry[0] = size === 256 ? 0 : size
    entry[1] = size === 256 ? 0 : size
    entry[2] = 0
    entry[3] = 0
    entry.writeUInt16LE(1, 4)
    entry.writeUInt16LE(32, 6)
    entry.writeUInt32LE(data.length, 8)
    entry.writeUInt32LE(offset, 12)
    entries.push(entry)
    offset += data.length
  }
  return Buffer.concat([header, ...entries, ...images.map(([, data]) => data)])
}

await mkdir(join(root, 'assets'), { recursive: true })
await mkdir(join(root, 'build'), { recursive: true })
const tray16 = makePng(16)
const tray32 = makePng(32)
await writeFile(join(root, 'assets', 'tray.png'), tray16)
await writeFile(join(root, 'assets', 'tray@2x.png'), tray32)
await writeFile(join(root, 'assets', 'codex.png'), makePng(512))
await writeFile(join(root, 'assets', 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><rect x="9" y="9" width="238" height="238" rx="54" fill="white" stroke="#d9d9d9" stroke-width="2"/><path d="M78 88 118 128 78 168M142 168H180" fill="none" stroke="#181818" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"/></svg>')
const sizes = [16, 24, 32, 48, 64, 128, 256]
await writeFile(join(root, 'build', 'icon.ico'), makeIco(sizes.map((size) => [size, makePng(size)])))
