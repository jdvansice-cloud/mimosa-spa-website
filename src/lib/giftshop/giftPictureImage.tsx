import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { ImageResponse } from 'next/og'
import {
  LABEL_LINE_HEIGHT,
  PICTURE,
  RULE_THICKNESS,
  pictureLayout,
  type PictureKind,
  type PictureSource,
} from '@/lib/giftshop/giftPicture'

// Draws the gift picture as a PNG: the background image with each fitted text
// field laid over it. Layout comes from giftPicture.ts, the same file the
// browser overlay reads, so the two place a word the same way. This file only
// paints; it knows nothing about the database.

const CREAM = '#FDFAF5'
const AMOUNT_GREY = '#555555'
const LABEL_CREAM = '#F1ECE4'
const RULE_CREAM = 'rgba(253,250,245,.55)'
const LINE_HEIGHT = 1.15

const MIME = { certificate: 'image/png', giftcard: 'image/jpeg' } as const

const root = () => process.cwd()
const fontFile = (name: string) => readFile(path.join(root(), 'src/assets/fonts', name))

// The files do not change while the server runs, so each is read once.
const cache = new Map<string, Promise<Buffer>>()
function once(key: string, read: () => Promise<Buffer>): Promise<Buffer> {
  let hit = cache.get(key)
  if (!hit) {
    hit = read()
    // A failed read must not be remembered, or the route would stay broken.
    hit.catch(() => cache.delete(key))
    cache.set(key, hit)
  }
  return hit
}

const toArrayBuffer = (b: Buffer): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer

export async function giftPictureResponse(
  kind: PictureKind,
  source: PictureSource,
  opts: { download?: boolean } = {}
): Promise<Response> {
  const { src, width, height } = PICTURE[kind]
  const { fields, labels, rules } = pictureLayout(kind, source)

  const [background, serif, serifItalic, sans] = await Promise.all([
    once(src, () => readFile(path.join(root(), 'public', src))),
    once('serif', () => fontFile('cormorant-garamond-latin-500-normal.woff')),
    once('serifItalic', () => fontFile('cormorant-garamond-latin-500-italic.woff')),
    once('sans', () => fontFile('lato-latin-700-normal.woff')),
  ])
  const backgroundUrl = `data:${MIME[kind]};base64,${background.toString('base64')}`

  const name = kind === 'certificate' ? 'certificado' : 'gift-card'
  const disposition = opts.download ? 'attachment' : 'inline'

  return new ImageResponse(
    (
      <div style={{ display: 'flex', position: 'relative', width: '100%', height: '100%' }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- drawn by satori, not shown in a page */}
        <img src={backgroundUrl} width={width} height={height} alt="" style={{ position: 'absolute', left: 0, top: 0 }} />
        {rules.map((r, i) => (
          <div
            key={`rule-${i}`}
            style={{
              display: 'flex',
              position: 'absolute',
              left: r.x * width,
              top: r.y * height,
              width: r.w * width,
              height: Math.max(1, Math.round(RULE_THICKNESS * height)),
              backgroundColor: RULE_CREAM,
            }}
          />
        ))}
        {labels.map((l) => (
          <div
            key={`label-${l.text}`}
            style={{
              display: 'flex',
              position: 'absolute',
              left: l.x * width,
              top: l.y * height,
              fontFamily: 'Lato',
              fontWeight: 700,
              fontSize: l.size * height,
              lineHeight: LABEL_LINE_HEIGHT,
              letterSpacing: l.size * height * 0.24,
              textTransform: 'uppercase',
              color: LABEL_CREAM,
              whiteSpace: 'nowrap',
            }}
          >
            {l.text}
          </div>
        ))}
        {fields.map((f) => (
          <div
            key={f.key}
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: f.align === 'center' ? 'center' : 'flex-start',
              position: 'absolute',
              left: f.x * width,
              top: f.y * height,
              width: f.w * width,
              height: f.h * height,
              fontFamily: kind === 'giftcard' ? 'Lato' : 'Cormorant Garamond',
              fontWeight: kind === 'giftcard' ? 700 : 500,
              fontStyle: f.italic ? 'italic' : 'normal',
              fontSize: f.size * height,
              lineHeight: LINE_HEIGHT,
              color: kind === 'giftcard' ? AMOUNT_GREY : CREAM,
              opacity: f.dim ? 0.7 : 1,
              textAlign: f.align,
            }}
          >
            {f.lines.map((line, i) => (
              <div key={i} style={{ display: 'flex', whiteSpace: 'nowrap' }}>
                {line}
              </div>
            ))}
          </div>
        ))}
      </div>
    ),
    {
      width,
      height,
      fonts: [
        { name: 'Cormorant Garamond', data: toArrayBuffer(serif), weight: 500, style: 'normal' },
        { name: 'Cormorant Garamond', data: toArrayBuffer(serifItalic), weight: 500, style: 'italic' },
        { name: 'Lato', data: toArrayBuffer(sans), weight: 700, style: 'normal' },
      ],
      headers: {
        'Cache-Control': 'private, max-age=300',
        // The picture carries the card's code: the page is noindex, so is this.
        'X-Robots-Tag': 'noindex',
        'Content-Disposition': `${disposition}; filename="mimosa-${name}.png"`,
      },
    }
  )
}
