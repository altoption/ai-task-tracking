#!/usr/bin/env bun
// Generates Windows app and tray icons into app-win/src-tauri/icons/ from app/Resources/source/*.svg.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'

const ROOT = join(import.meta.dir, '../..')
const SRC_DIR = join(ROOT, 'app/Resources/source')
const OUT_DIR = join(ROOT, 'app-win/src-tauri/icons')
const APP_SVG = join(SRC_DIR, 'app-icon.svg')
const TRAY_SVG = join(SRC_DIR, 'menu-bar.svg')
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256] as const

type Rasterizer = 'rsvg-convert' | 'magick'

function detectRasterizer(): Rasterizer {
  if (Bun.which('rsvg-convert')) return 'rsvg-convert'
  if (Bun.which('magick')) return 'magick'
  throw new Error('Missing SVG rasterizer: install librsvg (rsvg-convert) or ImageMagick (magick)')
}

async function renderSvgToPng(tool: Rasterizer, svgPath: string, size: number, outPath: string): Promise<Uint8Array> {
  const cmd = tool === 'rsvg-convert'
    ? ['rsvg-convert', '-w', String(size), '-h', String(size), '-o', outPath, svgPath]
    : ['magick', '-background', 'none', '-density', '384', svgPath, '-resize', `${size}x${size}`, `PNG32:${outPath}`]
  const proc = Bun.spawnSync(cmd, { stdout: 'pipe', stderr: 'pipe' })
  if (proc.exitCode !== 0) {
    throw new Error(`${cmd[0]} failed (${proc.exitCode}): ${proc.stderr.toString().trim()}`)
  }
  return new Uint8Array(await readFile(outPath))
}

/** Decode an 8-bit RGBA/RGB/Grayscale+Alpha PNG into flat RGBA bytes. */
function decodePngToRgba(png: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  for (let i = 0; i < 8; i++) if (png[i] !== sig[i]) throw new Error('Invalid PNG signature')
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  let width = 0, height = 0, bitDepth = 0, colorType = 0
  const idatParts: Uint8Array[] = []
  let offset = 8
  while (offset + 8 <= png.length) {
    const len = view.getUint32(offset, false)
    const type = String.fromCharCode(png[offset + 4]!, png[offset + 5]!, png[offset + 6]!, png[offset + 7]!)
    const data = png.subarray(offset + 8, offset + 8 + len)
    offset += 12 + len
    if (type === 'IHDR') {
      width = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, false)
      height = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(4, false)
      bitDepth = data[8]!
      colorType = data[9]!
    } else if (type === 'IDAT') {
      idatParts.push(data)
    } else if (type === 'IEND') {
      break
    }
  }
  if (bitDepth !== 8 || ![2, 4, 6].includes(colorType)) {
    throw new Error(`Unsupported PNG format (bitDepth=${bitDepth}, colorType=${colorType})`)
  }
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 2
  const compressed = Buffer.concat(idatParts)
  const raw = inflateSync(compressed)
  const stride = width * bpp
  const recon = new Uint8Array(height * stride)
  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
  }
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!
    const srcOff = y * (stride + 1) + 1
    const dstOff = y * stride
    for (let x = 0; x < stride; x++) {
      const byte = raw[srcOff + x]!
      const a = x >= bpp ? recon[dstOff + x - bpp]! : 0
      const b = y > 0 ? recon[dstOff - stride + x]! : 0
      const c = x >= bpp && y > 0 ? recon[dstOff - stride + x - bpp]! : 0
      let val = byte
      if (filter === 1) val = (byte + a) & 0xff
      else if (filter === 2) val = (byte + b) & 0xff
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 0xff
      else if (filter === 4) val = (byte + paeth(a, b, c)) & 0xff
      recon[dstOff + x] = val
    }
  }
  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    if (colorType === 6) {
      rgba[i * 4] = recon[i * 4]!
      rgba[i * 4 + 1] = recon[i * 4 + 1]!
      rgba[i * 4 + 2] = recon[i * 4 + 2]!
      rgba[i * 4 + 3] = recon[i * 4 + 3]!
    } else if (colorType === 2) {
      rgba[i * 4] = recon[i * 3]!
      rgba[i * 4 + 1] = recon[i * 3 + 1]!
      rgba[i * 4 + 2] = recon[i * 3 + 2]!
      rgba[i * 4 + 3] = 255
    } else {
      const g = recon[i * 2]!
      rgba[i * 4] = g
      rgba[i * 4 + 1] = g
      rgba[i * 4 + 2] = g
      rgba[i * 4 + 3] = recon[i * 2 + 1]!
    }
  }
  return { width, height, rgba }
}

/** Encode RGBA pixels into an ICO 32-bit BGRA BITMAPINFOHEADER + bottom-up XOR + 1-bit AND mask. */
function encodeBmpDib(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const andRowBytes = Math.ceil(width / 32) * 4
  const xorSize = width * height * 4
  const andSize = andRowBytes * height
  const buf = new Uint8Array(40 + xorSize + andSize)
  const view = new DataView(buf.buffer)
  view.setUint32(0, 40, true)
  view.setInt32(4, width, true)
  view.setInt32(8, height * 2, true)
  view.setUint16(12, 1, true)
  view.setUint16(14, 32, true)
  view.setUint32(16, 0, true)
  view.setUint32(20, xorSize + andSize, true)
  let dst = 40
  for (let y = height - 1; y >= 0; y--) {
    for (let x = 0; x < width; x++) {
      const src = (y * width + x) * 4
      buf[dst++] = rgba[src + 2]!
      buf[dst++] = rgba[src + 1]!
      buf[dst++] = rgba[src]!
      buf[dst++] = rgba[src + 3]!
    }
  }
  const andBase = 40 + xorSize
  for (let y = height - 1; y >= 0; y--) {
    const rowOff = andBase + (height - 1 - y) * andRowBytes
    for (let x = 0; x < width; x++) {
      const a = rgba[(y * width + x) * 4 + 3]!
      if (a < 128) buf[rowOff + (x >> 3)]! |= 0x80 >> (x & 7)
    }
  }
  return buf
}

/** Pack multi-resolution Windows .ico (BMP DIBs for <= 128 px, PNG for 256 px). */
function packIco(frames: { size: number; png: Uint8Array }[]): Uint8Array {
  const payloads = frames.map((f) => {
    if (f.size >= 256) return { size: f.size, data: f.png }
    const { width, height, rgba } = decodePngToRgba(f.png)
    return { size: f.size, data: encodeBmpDib(width, height, rgba) }
  })
  const headerSize = 6 + payloads.length * 16
  const totalSize = headerSize + payloads.reduce((sum, p) => sum + p.data.length, 0)
  const out = new Uint8Array(totalSize)
  const view = new DataView(out.buffer)
  view.setUint16(0, 0, true)
  view.setUint16(2, 1, true)
  view.setUint16(4, payloads.length, true)
  let dataOffset = headerSize
  payloads.forEach((p, i) => {
    const entry = 6 + i * 16
    out[entry] = p.size >= 256 ? 0 : p.size
    out[entry + 1] = p.size >= 256 ? 0 : p.size
    out[entry + 2] = 0
    out[entry + 3] = 0
    view.setUint16(entry + 4, 1, true)
    view.setUint16(entry + 6, 32, true)
    view.setUint32(entry + 8, p.data.length, true)
    view.setUint32(entry + 12, dataOffset, true)
    out.set(p.data, dataOffset)
    dataOffset += p.data.length
  })
  return out
}

async function main() {
  const tool = detectRasterizer()
  await mkdir(OUT_DIR, { recursive: true })
  const work = join(tmpdir(), `aitt-win-icons-${process.pid}`)
  await mkdir(work, { recursive: true })
  try {
    const frames: { size: number; png: Uint8Array }[] = []
    for (const size of ICO_SIZES) {
      const png = await renderSvgToPng(tool, APP_SVG, size, join(work, `app-${size}.png`))
      frames.push({ size, png })
      if (size === 32) await writeFile(join(OUT_DIR, '32x32.png'), png)
      if (size === 128) await writeFile(join(OUT_DIR, '128x128.png'), png)
      if (size === 256) await writeFile(join(OUT_DIR, '128x128@2x.png'), png)
    }
    const icon512 = await renderSvgToPng(tool, APP_SVG, 512, join(work, 'app-512.png'))
    await writeFile(join(OUT_DIR, 'icon.png'), icon512)

    const ico = packIco(frames)
    await writeFile(join(OUT_DIR, 'icon.ico'), ico)

    const traySvgText = await readFile(TRAY_SVG, 'utf8')
    const lightSvgPath = join(work, 'tray-light.svg')
    const darkSvgPath = join(work, 'tray-dark.svg')
    await writeFile(lightSvgPath, traySvgText.replace(/stroke="#000000"/g, 'stroke="#FFFFFF"'))
    await writeFile(darkSvgPath, traySvgText.replace(/stroke="#000000"/g, 'stroke="#181818"'))
    const trayLight = await renderSvgToPng(tool, lightSvgPath, 32, join(work, 'tray-light.png'))
    const trayDark = await renderSvgToPng(tool, darkSvgPath, 32, join(work, 'tray-dark.png'))
    await writeFile(join(OUT_DIR, 'tray-light.png'), trayLight)
    await writeFile(join(OUT_DIR, 'tray-dark.png'), trayDark)

    console.log(`Generated Windows icons in ${OUT_DIR} using ${tool}:`)
    for (const name of ['32x32.png', '128x128.png', '128x128@2x.png', 'icon.png', 'icon.ico', 'tray-light.png', 'tray-dark.png']) {
      const bytes = (await readFile(join(OUT_DIR, name))).length
      console.log(`  ${name} (${bytes} bytes)`)
    }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

await main()
