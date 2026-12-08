import {
  LABEL_LINE_HEIGHT,
  PICTURE,
  RULE_THICKNESS,
  pictureLayout,
  pictureNote,
  type PictureKind,
  type PictureSource,
} from '@/lib/giftshop/giftPicture'

// The gift card or certificate as a picture: the background image with each
// fitted text field laid over it. Positions and sizes come from giftPicture.ts
// and the colours, line height and italic/dim treatment match the server PNG in
// giftPictureImage.tsx, so the page and the downloaded picture look the same.
// No state and no effects, so it works in the shop (re-rendering on every
// keystroke) and in the server-rendered gift page alike.

const CREAM = '#FDFAF5'
const AMOUNT_GREY = '#555555'
const LABEL_CREAM = '#F1ECE4'
const RULE_CREAM = 'rgba(253,250,245,.55)'
const LINE_HEIGHT = 1.15

const LABELS = {
  es: { para: 'Para', de: 'De', mensaje: 'Mensaje', codigo: 'Código', valido: 'Válida hasta' },
  en: { para: 'To', de: 'From', mensaje: 'Message', codigo: 'Code', valido: 'Valid until' },
} as const

function ariaLabel(kind: PictureKind, recipient: string, locale: 'es' | 'en'): string {
  if (locale === 'en') return `${kind === 'certificate' ? 'Gift certificate' : 'Gift card'} for ${recipient}`
  return `${kind === 'certificate' ? 'Certificado de regalo' : 'Gift card'} para ${recipient}`
}

export default function GiftPicture({
  kind,
  source,
  locale = 'es',
  className,
}: {
  kind: PictureKind
  source: PictureSource
  locale?: 'es' | 'en'
  className?: string
}) {
  const { src, width, height } = PICTURE[kind]
  const { fields, labels: rowLabels, rules } = pictureLayout(kind, source)
  const note = kind === 'giftcard' ? pictureNote(source) : null
  const labels = LABELS[locale]

  return (
    <div className={className}>
      <div
        role="img"
        aria-label={ariaLabel(kind, source.recipientName, locale)}
        className="relative w-full overflow-hidden rounded-xl shadow-lg"
        style={{ aspectRatio: `${width} / ${height}`, containerType: 'size' }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- the container carries the label; the picture is fixed-size art */}
        <img
          src={src}
          alt=""
          width={width}
          height={height}
          loading="eager"
          decoding="async"
          className="absolute inset-0 h-full w-full select-none"
          draggable={false}
        />
        {rules.map((r, i) => (
          <div
            key={`rule-${i}`}
            style={{
              position: 'absolute',
              left: `${r.x * 100}%`,
              top: `${r.y * 100}%`,
              width: `${r.w * 100}%`,
              height: `max(1px, ${RULE_THICKNESS * 100}cqh)`,
              background: RULE_CREAM,
            }}
          />
        ))}
        {rowLabels.map((l) => (
          <div
            key={`label-${l.text}`}
            className="font-body"
            style={{
              position: 'absolute',
              left: `${l.x * 100}%`,
              top: `${l.y * 100}%`,
              fontSize: `${l.size * 100}cqh`,
              lineHeight: LABEL_LINE_HEIGHT,
              fontWeight: 700,
              letterSpacing: '0.24em',
              textTransform: 'uppercase',
              color: LABEL_CREAM,
              whiteSpace: 'nowrap',
            }}
          >
            {l.text}
          </div>
        ))}
        {fields.map((f) =>
          f.lines.map((line, i) => (
            <div
              key={`${f.key}-${i}`}
              className={kind === 'giftcard' ? 'font-body' : 'font-display'}
              style={{
                position: 'absolute',
                left: `${f.x * 100}%`,
                top: `${(f.y + i * f.size * LINE_HEIGHT) * 100}%`,
                width: `${f.w * 100}%`,
                fontSize: `${f.size * 100}cqh`,
                lineHeight: LINE_HEIGHT,
                fontWeight: kind === 'giftcard' ? 700 : 500,
                fontStyle: f.italic ? 'italic' : 'normal',
                color: kind === 'giftcard' ? AMOUNT_GREY : CREAM,
                opacity: f.dim ? 0.7 : 1,
                textAlign: f.align,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
              }}
            >
              {line}
            </div>
          ))
        )}
      </div>

      {note && (
        <dl className="mt-3 space-y-1.5 rounded-xl bg-white p-4 text-sm text-dark shadow-sm">
          <NoteRow label={labels.para} value={note.para} />
          {note.de !== null && <NoteRow label={labels.de} value={note.de} />}
          {note.mensaje !== null && <NoteRow label={labels.mensaje} value={note.mensaje} italic />}
          <NoteRow label={labels.codigo} value={note.codigo} />
          {note.valido !== null && <NoteRow label={labels.valido} value={note.valido} />}
        </dl>
      )}
    </div>
  )
}

function NoteRow({ label, value, italic }: { label: string; value: string; italic?: boolean }) {
  return (
    <div className="flex gap-2">
      <dt className="w-28 shrink-0 text-dark/60">{label}</dt>
      <dd className={italic ? 'font-display text-base italic' : undefined}>{value}</dd>
    </div>
  )
}
