'use client'

// Gift-card label printing through QZ Tray (https://qz.io) — clean rebuild
// 2026-08-04.
//
// Pipeline: renderLabelCanvas()/renderTestCanvas() rasterize the label at
// the printers' native 203 dpi → the bitmap is (optionally) rotated with a
// lossless pixel permutation → QZ Tray receives it with every scaling step
// disabled → the driver lays dots 1:1 on the media.
//
// Hardware truths this file encodes (verified on the printers — do not
// "simplify" them away):
//
//  · D520: the macOS driver auto-rotates landscape (w > h) pages with a
//    blurry resample. Queue-level Rotate=0 fixes raw `lp` jobs but NOT QZ
//    jobs, and QZ's `orientation: 'portrait'` option prints sideways. The
//    only crisp path is pre-rotating the bitmap 90° CCW client-side and
//    submitting a portrait 2×3 in page (profile.rotateBitmap).
//  · Barcode modules are exact printer-dot multiples; `scaleContent:
//    false` + `density: 203` + nearest-neighbor keep them that way. Any
//    scaling anywhere is the #1 cause of unscannable barcodes.
import { LabelCard, LabelPrinterProfile } from '@/components/admin/giftcards/labels/types'
import { renderLabelCanvas } from '@/components/admin/giftcards/labels/renderLabelCanvas'
import { renderTestCanvas } from '@/components/admin/giftcards/labels/renderTestLabel'
import { Qz, QzError, connect, getQz } from '@/lib/qz/client'
import { resolvePrinter, savePrinter } from '@/lib/qz/labelPrinter'

export { QzError, listPrinters } from '@/lib/qz/client'
export { getSavedPrinter, savePrinter } from '@/lib/qz/labelPrinter'

const DPI = 203

// ---------------------------------------------------------------------------
// Job submission
// ---------------------------------------------------------------------------

/** Lossless 90° CCW rotation — a pixel permutation, no resampling. */
function rotateCCW(src: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement('canvas')
  out.width = src.height
  out.height = src.width
  const ctx = out.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  ctx.translate(out.width / 2, out.height / 2)
  ctx.rotate(-Math.PI / 2)
  ctx.drawImage(src, -src.width / 2, -src.height / 2)
  return out
}

async function submitBitmap(
  qz: Qz,
  printer: string,
  profile: LabelPrinterProfile,
  canvas: HTMLCanvasElement
): Promise<void> {
  let bitmap = canvas
  let size = { width: profile.widthIn, height: profile.pageHeightIn }
  if (profile.rotateBitmap) {
    bitmap = rotateCCW(canvas)
    size = { width: profile.pageHeightIn, height: profile.widthIn }
  }
  const config = qz.configs.create(printer, {
    units: 'in',
    size,
    margins: 0,
    density: DPI,
    colorType: 'blackwhite',
    interpolation: 'nearest-neighbor',
    scaleContent: false,
  })
  const base64 = bitmap.toDataURL('image/png').split(',')[1]
  try {
    await qz.print(config, [{ type: 'pixel', format: 'image', flavor: 'base64', data: base64 }])
  } catch (e) {
    throw new QzError('print', e instanceof Error ? e.message : 'Error al imprimir con QZ Tray.')
  }
}

/** Connect → resolve printer → render at its width → print 1:1 → remember. */
async function printCanvas(
  render: (widthIn: number) => Promise<HTMLCanvasElement>
): Promise<string> {
  const qz = await getQz()
  await connect(qz)
  const { name, profile } = await resolvePrinter(qz)
  const canvas = await render(profile.widthIn)
  await submitBitmap(qz, name, profile, canvas)
  savePrinter(name)
  return name
}

/** Print a gift card label. Returns the printer it went to. */
export function printGiftCardLabel(card: LabelCard): Promise<string> {
  return printCanvas((widthIn) => renderLabelCanvas(card, widthIn))
}

/**
 * Print the calibration test pattern — registration frames, darkness
 * patches, orientation marker, and a real Code128. Use it when loading new
 * media (e.g. the transparent labels) or provisioning a machine.
 */
export function printTestLabel(): Promise<string> {
  return printCanvas((widthIn) => renderTestCanvas(widthIn))
}
