'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, Printer, Loader2, RefreshCw, FileText, Crosshair, Pencil, BookOpen } from 'lucide-react'
import { Button } from '@/components/ui'
import {
  GiftCardLabelPreview,
  LABEL_WIDTH_IN,
  LABEL_HEIGHT_IN,
  LabelCard,
  formatLabelMoney,
} from '@/components/admin/giftcards/labels'
import type { CardAction } from '@/lib/giftcards/cardAccess'
import { PRINT_SWITCHES, type PrintKey } from '@/lib/giftcards/printSwitches'
import { printGiftCardLabel, printTestLabel, savePrinter, QzError } from '@/lib/qz/qzPrint'
import { getPrintHost } from '@/lib/qz/printHost'
import { PrintServerSetting } from '@/components/admin/giftcards/PrintServerSetting'

interface GiftCard extends LabelCard {
  id: string
  buyer_email: string | null
  recipient_email: string | null
  base_amount_cents: number | null
  tax_cents: number | null
  issued_at: string
  sold_at: string | null
  redeemed_at?: string | null
  voided_at?: string | null
  mindbody_remaining_balance_cents: number | null
  mindbody_synced_at: string | null
}

const PREVIEW_SCALE = 1 // 1 logical px per dot ≈ 2× physical size on screen

export default function GiftCardPrintPage() {
  const params = useParams<{ id: string }>()
  const id = params?.id
  const [card, setCard] = useState<GiftCard | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [may, setMay] = useState<Partial<Record<CardAction, boolean>>>({})
  const [origin, setOrigin] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [syncMessage, setSyncMessage] = useState<string | null>(null)
  const [printing, setPrinting] = useState(false)
  const [printMessage, setPrintMessage] = useState<string | null>(null)
  const [printerChoices, setPrinterChoices] = useState<string[] | null>(null)
  const [savingOption, setSavingOption] = useState<PrintKey | null>(null)
  const [optionMessage, setOptionMessage] = useState<string | null>(null)
  // Which computer's QZ Tray prints for this browser: '' = this one. It lives
  // in localStorage; nothing that shows it renders before the card has loaded
  // in the browser, so reading it here causes no server/client mismatch.
  const [printHost, setPrintHost] = useState(() => getPrintHost())

  useEffect(() => {
    if (!id) return
    (async () => {
      try {
        const res = await fetch(`/api/admin/giftcards/issued/${id}`)
        const data = await res.json()
        if (!res.ok) throw new Error(data?.error || 'No encontrada')
        setCard(data.data)
        setMay(data.may ?? {})
        setOrigin(data.origin ?? null)
      } catch (e) {
        setError(e instanceof Error ? e.message : 'No encontrada')
      }
    })()
  }, [id])

  const handleSync = async () => {
    if (!id) return
    setSyncing(true)
    setSyncMessage(null)
    try {
      const res = await fetch(`/api/admin/giftcards/issued/${id}/sync`, { method: 'POST' })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Error al sincronizar')
      if (data.status === 'not_found_in_mindbody') {
        setSyncMessage(data.message || 'No encontrada en Mindbody todavía.')
      } else {
        setSyncMessage('Sincronizada con Mindbody.')
        setCard(prev => (prev ? { ...prev, ...data.data } : data.data))
      }
    } catch (e) {
      setSyncMessage(e instanceof Error ? e.message : 'Error al sincronizar')
    } finally {
      setSyncing(false)
      setTimeout(() => setSyncMessage(null), 4000)
    }
  }

  // One switch at a time: the body holds only that print option.
  const handlePrintOption = async (key: PrintKey, value: boolean) => {
    if (!id || savingOption) return
    setSavingOption(key)
    setOptionMessage(null)
    try {
      const res = await fetch(`/api/admin/giftcards/issued/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: value }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || 'No se pudo guardar.')
      setCard(prev => (prev ? { ...prev, [key]: value } : prev))
    } catch (e) {
      setOptionMessage(e instanceof Error ? e.message : 'No se pudo guardar.')
    } finally {
      setSavingOption(null)
    }
  }

  // Remembered so the printer picker retries the job that actually failed
  // (label vs. test pattern).
  const lastJobRef = useRef<(() => void) | null>(null)

  const runPrintJob = async (job: () => Promise<string>, done: (printer: string) => string) => {
    if (printing) return
    setPrinting(true)
    setPrintMessage(null)
    setPrinterChoices(null)
    try {
      const printer = await job()
      setPrintMessage(done(printer))
    } catch (e) {
      if (e instanceof QzError) {
        setPrintMessage(e.message)
        if (e.kind === 'printer' && e.printers?.length) setPrinterChoices(e.printers)
      } else {
        setPrintMessage(e instanceof Error ? e.message : 'Error al imprimir.')
      }
    } finally {
      setPrinting(false)
    }
  }

  const handleQzPrint = () => {
    if (!card) return
    lastJobRef.current = handleQzPrint
    void runPrintJob(() => printGiftCardLabel(card), (p) => `Etiqueta enviada a ${p}.`)
  }

  const handleTestPrint = () => {
    lastJobRef.current = handleTestPrint
    void runPrintJob(() => printTestLabel(), (p) => `Prueba de calibración enviada a ${p}.`)
  }

  const handlePickPrinter = (name: string) => {
    savePrinter(name)
    setPrinterChoices(null)
    lastJobRef.current?.()
  }

  if (error) {
    return <div className="p-8 text-red-600">{error}</div>
  }

  if (!card) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-gold" />
      </div>
    )
  }

  return (
    <div>
      {(origin || may.edit === false) && (
        <div className="mb-4 no-print text-sm text-warm-gray">
          {origin && <span>Origen: <span className="font-medium text-dark">{origin}</span></span>}
          {may.edit === false && (
            <span className="ml-3 text-amber-700">Tarjeta de otra sede: solo consulta</span>
          )}
        </div>
      )}

      {/* Mindbody sync status */}
      <div className="mb-4 no-print">
        <div className="rounded-lg border border-beige-300 bg-white p-4 flex flex-wrap items-center gap-4">
          <div className="flex-1 min-w-[200px]">
            <div className="text-xs uppercase tracking-widest text-warm-gray">Estado en Mindbody</div>
            {card.sold_at ? (
              <div className="text-dark">
                Vendida · Saldo{' '}
                <span className="font-medium">
                  {card.mindbody_remaining_balance_cents != null
                    ? formatLabelMoney(card.mindbody_remaining_balance_cents, card.currency)
                    : '—'}
                </span>
              </div>
            ) : (
              <div className="text-amber-700">Pendiente — aún no aparece en Mindbody</div>
            )}
            {card.mindbody_synced_at && (
              <div className="text-xs text-warm-gray mt-1">
                Última sincronización: {new Date(card.mindbody_synced_at).toLocaleString('es-PA')}
              </div>
            )}
            {syncMessage && <div className="text-xs text-dark mt-1">{syncMessage}</div>}
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={handleSync}
            isLoading={syncing}
            leftIcon={syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          >
            Sincronizar con Mindbody
          </Button>
        </div>
      </div>

      {/* Toolbar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 no-print">
        <Link
          href="/admin/giftcards/issued"
          className="inline-flex items-center gap-1 text-sm text-warm-gray hover:text-dark"
        >
          <ArrowLeft className="h-4 w-4" /> Volver a Emitidas
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/admin/giftcards/manual">
            <Button variant="outline" leftIcon={<BookOpen className="h-4 w-4" />}>Manual</Button>
          </Link>
          {may.edit !== false && !card.sold_at && !card.redeemed_at && !card.voided_at && (
            <Link href={`/admin/giftcards/issued/${card.id}/edit`}>
              <Button variant="outline" leftIcon={<Pencil className="h-4 w-4" />}>Editar</Button>
            </Link>
          )}
          <Button
            variant="outline"
            onClick={() => window.print()}
            leftIcon={<FileText className="h-4 w-4" />}
          >
            Diálogo del navegador
          </Button>
          <Button
            variant="outline"
            onClick={handleTestPrint}
            isLoading={printing}
            leftIcon={<Crosshair className="h-4 w-4" />}
          >
            Prueba
          </Button>
          <Button
            onClick={handleQzPrint}
            isLoading={printing}
            leftIcon={printing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
          >
            Imprimir Etiqueta
          </Button>
        </div>
      </div>

      {/* What prints: the pick-up spa's desk (or a full admin) decides before printing. */}
      {may.print_options && (
        <div className="mb-4 no-print rounded-lg border border-beige-300 bg-white p-4">
          <div className="text-xs uppercase tracking-widest text-warm-gray mb-2">Qué se imprime</div>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {PRINT_SWITCHES.map(({ key, label }) => (
              <label key={key} className="flex items-center gap-2 cursor-pointer min-h-[44px]">
                <input
                  type="checkbox"
                  className="w-4 h-4 text-gold focus:ring-gold rounded"
                  checked={!!card[key]}
                  disabled={savingOption !== null}
                  onChange={e => void handlePrintOption(key, e.target.checked)}
                />
                <span className="text-dark">{label}</span>
                {savingOption === key && <Loader2 className="h-4 w-4 animate-spin text-gold" />}
              </label>
            ))}
          </div>
          {optionMessage && <div className="mt-2 text-sm text-red-600">{optionMessage}</div>}
        </div>
      )}

      {/* QZ print feedback */}
      {(printMessage || printerChoices) && (
        <div className="mb-4 no-print rounded-lg border border-beige-300 bg-white p-3 text-sm text-dark space-y-2">
          {printMessage && <div>{printMessage}</div>}
          {printerChoices && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-warm-gray">Impresoras detectadas:</span>
              {printerChoices.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => handlePickPrinter(p)}
                  className="rounded border border-beige-300 px-2 py-1 text-xs hover:bg-beige-50"
                >
                  {p}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Preview heading */}
      <div className="mb-3 no-print">
        <div className="text-xs uppercase tracking-widest text-warm-gray">
          Vista previa (≈2× tamaño real · etiqueta 3&quot; × 2&quot; con línea negra) — así se imprime
        </div>
      </div>

      {/* On-screen preview: the exact 203 dpi bitmap QZ sends, at 2×. */}
      <div className="no-print inline-block" style={{ border: '1px dashed #c8b78c' }}>
        <GiftCardLabelPreview card={card} scale={PREVIEW_SCALE} />
      </div>

      {/* Browser-print fallback copy at 1:1 — offscreen until @media print. */}
      <div className="print-label print-only">
        <GiftCardLabelPreview card={card} scale={1} physical />
      </div>

      {/* Printer settings reminder */}
      <div className="mt-5 no-print max-w-xl rounded-lg border border-beige-300 bg-beige-50 p-4 text-xs text-warm-gray leading-relaxed">
        <div className="flex items-center justify-between gap-3 mb-1">
          <div className="font-semibold text-dark">Impresión directa (QZ Tray · Omezizy D520)</div>
          <Link href="/admin/giftcards/manual" className="inline-flex items-center gap-1 text-gold-700 hover:underline">
            <BookOpen className="h-3.5 w-3.5" /> Manual del personal
          </Link>
        </div>
        <PrintServerSetting host={printHost} onChange={setPrintHost} />
        <ul className="list-disc pl-4 space-y-0.5">
          {printHost ? (
            <li>Esta computadora imprime a través de <span className="font-mono text-dark">{printHost}</span>: allá deben estar encendida la computadora, abierto <span className="font-medium text-dark">QZ Tray</span> y conectada la D520 por <span className="font-medium text-dark">USB</span>. Los avisos de QZ Tray, si aparecen, salen en esa pantalla.</li>
          ) : (
            <li><span className="font-medium text-dark">QZ Tray</span> debe estar instalado y ejecutándose en esta computadora (qz.io/download). La D520 va conectada por <span className="font-medium text-dark">USB</span>.</li>
          )}
          <li>Al cargar un rollo nuevo: con el USB desconectado, <span className="font-medium text-dark">mantén presionado feed 3–6 s</span> para que la impresora calibre la etiqueta; reconecta y usa &quot;Prueba&quot; — el marco impreso debe coincidir con el borde de la etiqueta.</li>
          <li>&quot;Imprimir Etiqueta&quot; envía la imagen a 203 dpi directo a la impresora, sin diálogo. &quot;Diálogo del navegador&quot; es el respaldo: tamaño 3&quot; × 2&quot;, márgenes 0, escala 100%.</li>
          <li>Las etiquetas <span className="font-medium text-dark">transparentes</span> necesitan más calor que el papel: si la impresión sale clara, sube <span className="font-medium text-dark">Darkness</span> (los parches 100/50/25% de la prueba sirven de referencia).</li>
        </ul>
      </div>

      <style jsx global>{`
        @page {
          size: ${LABEL_WIDTH_IN}in ${LABEL_HEIGHT_IN}in;
          margin: 0;
        }
        .print-only {
          position: absolute;
          left: -9999px;
          top: 0;
        }
        @media print {
          html, body {
            background: white !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          /* Hide every element on the page by default… */
          body * { visibility: hidden; }
          /* …then bring back the label and everything inside it. */
          .print-label, .print-label * { visibility: visible; }
          .print-label {
            position: absolute;
            top: 0;
            left: 0;
          }
        }
      `}</style>
    </div>
  )
}
