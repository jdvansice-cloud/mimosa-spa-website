'use client'

import { useEffect, useRef, useState } from 'react'
import { Search, Loader2, GripVertical, ImagePlus, X, Plus } from 'lucide-react'
import { Button, Card } from '@/components/ui'
import { cn } from '@/lib/utils'

const MAX_PICKS = 6

interface Treatment {
  id: number
  name: string
  category: string
  durationMinutes: number
  priceCents: number
}
interface Pick {
  id: number
  name: string
  imageUrl: string | null
}

/** "$109" when whole, "$84.53" otherwise. */
function price(cents: number): string {
  const dollars = cents / 100
  return `$${Number.isInteger(dollars) ? dollars : dollars.toFixed(2)}`
}

export default function AdminHomeStripPage() {
  const [treatments, setTreatments] = useState<Treatment[]>([])
  const [picks, setPicks] = useState<Pick[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [uploadingId, setUploadingId] = useState<number | null>(null)
  const [dragged, setDragged] = useState<number | null>(null)
  const [dropTarget, setDropTarget] = useState<number | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const uploadFor = useRef<number | null>(null)

  useEffect(() => {
    ;(async () => {
      try {
        const res = await fetch('/api/admin/home-strip')
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || 'No se pudo cargar')
        setTreatments(data.treatments)
        setPicks(data.picks)
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Error de conexión')
      } finally {
        setIsLoading(false)
      }
    })()
  }, [])

  const byId = new Map(treatments.map(t => [t.id, t]))
  const pickedIds = new Set(picks.map(p => p.id))
  const full = picks.length >= MAX_PICKS
  const q = query.trim().toLowerCase()
  const matches = treatments.filter(
    t => !pickedIds.has(t.id) && (q === '' || t.name.toLowerCase().includes(q) || t.category.toLowerCase().includes(q))
  )

  const edit = (next: Pick[]) => { setPicks(next); setStatus(null) }
  const add = (t: Treatment) => { if (!full) edit([...picks, { id: t.id, name: t.name, imageUrl: null }]) }
  const remove = (id: number) => edit(picks.filter(p => p.id !== id))
  const setImage = (id: number, imageUrl: string | null) => edit(picks.map(p => (p.id === id ? { ...p, imageUrl } : p)))

  const drop = (targetId: number) => {
    const from = picks.findIndex(p => p.id === dragged)
    const to = picks.findIndex(p => p.id === targetId)
    setDragged(null); setDropTarget(null)
    if (from === -1 || to === -1 || from === to) return
    const next = [...picks]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    edit(next)
  }

  async function upload(file: File, id: number) {
    setUploadingId(id)
    setStatus(null)
    try {
      const form = new FormData()
      form.append('file', file)
      form.append('key', `home_strip_${id}`)
      const res = await fetch('/api/admin/site-images/upload', { method: 'POST', body: form })
      const data = await res.json()
      if (!res.ok || !data.url) throw new Error(data.error || 'No se pudo subir la foto')
      setImage(id, data.url)
    } catch (err) {
      setStatus({ ok: false, text: err instanceof Error ? err.message : 'No se pudo subir la foto' })
    } finally {
      setUploadingId(null)
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  async function save() {
    setIsSaving(true)
    setStatus(null)
    try {
      const res = await fetch('/api/admin/home-strip', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ picks: picks.map(p => ({ id: p.id, imageUrl: p.imageUrl })) }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'No se pudo guardar')
      setStatus({ ok: true, text: 'Guardado' })
    } catch (err) {
      setStatus({ ok: false, text: err instanceof Error ? err.message : 'No se pudo guardar' })
    } finally {
      setIsSaving(false)
    }
  }

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-24">
        <Loader2 className="w-10 h-10 text-gold animate-spin mb-4" />
        <p className="text-warm-gray-500">Cargando...</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl text-dark">Inicio · Reserva directo</h1>
        <p className="text-warm-gray-500 mt-1">
          Hasta 6 tratamientos, en este orden. Sin selección, se muestran los más reservados.
        </p>
      </div>

      {loadError ? (
        <Card className="p-6 text-red-700">{loadError}</Card>
      ) : (
        <>
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            className="hidden"
            onChange={e => {
              const file = e.target.files?.[0]
              if (file && uploadFor.current !== null) upload(file, uploadFor.current)
            }}
          />

          <Card className="p-4 space-y-3">
            <h2 className="font-medium text-dark">En el inicio ({picks.length}/{MAX_PICKS})</h2>
            {picks.length === 0 && <p className="text-sm text-warm-gray-500">Ninguno elegido todavía.</p>}
            <ul className="space-y-2">
              {picks.map((p, i) => {
                const t = byId.get(p.id)
                return (
                  <li
                    key={p.id}
                    draggable
                    onDragStart={() => setDragged(p.id)}
                    onDragOver={e => { if (dragged !== null) { e.preventDefault(); setDropTarget(p.id) } }}
                    onDrop={() => drop(p.id)}
                    onDragEnd={() => { setDragged(null); setDropTarget(null) }}
                    className={cn(
                      'flex items-center gap-3 rounded-lg border border-beige p-2 bg-white',
                      dragged === p.id && 'opacity-30',
                      dropTarget === p.id && dragged !== p.id && 'border-t-2 border-t-gold'
                    )}
                  >
                    <GripVertical className="w-4 h-4 text-warm-gray-500 shrink-0 cursor-grab" aria-hidden="true" />
                    <span className="w-5 text-sm text-warm-gray-500">{i + 1}</span>
                    <div className="w-24 h-16 rounded-md bg-beige overflow-hidden shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {p.imageUrl && <img src={p.imageUrl} alt="" className="w-full h-full object-cover" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-dark truncate">{p.name}</p>
                      <p className="text-sm text-warm-gray-500">
                        {t ? `${t.durationMinutes} min · ${price(t.priceCents)}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={uploadingId === p.id}
                      onClick={() => { uploadFor.current = p.id; fileInput.current?.click() }}
                      className="inline-flex items-center gap-1 text-sm text-dark hover:text-gold disabled:opacity-50"
                    >
                      {uploadingId === p.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImagePlus className="w-4 h-4" />}
                      {p.imageUrl ? 'Cambiar foto' : 'Subir foto'}
                    </button>
                    {p.imageUrl && (
                      <button type="button" onClick={() => setImage(p.id, null)} className="text-sm text-warm-gray-500 hover:text-dark">
                        Sin foto
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => remove(p.id)}
                      aria-label={`Quitar ${p.name}`}
                      className="inline-flex items-center gap-1 text-sm text-red-700 hover:underline"
                    >
                      <X className="w-4 h-4" /> Quitar
                    </button>
                  </li>
                )
              })}
            </ul>
            <div className="flex items-center gap-3 pt-1">
              <Button onClick={save} disabled={isSaving || uploadingId !== null}>
                {isSaving ? 'Guardando...' : 'Guardar'}
              </Button>
              {status && <span className={cn('text-sm', status.ok ? 'text-green-700' : 'text-red-700')}>{status.text}</span>}
            </div>
          </Card>

          <Card className="p-4 space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-warm-gray-500" aria-hidden="true" />
              <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Buscar tratamiento"
                className="w-full rounded-lg border border-beige pl-9 pr-3 py-2 text-sm"
              />
            </div>
            <ul className="max-h-96 overflow-y-auto divide-y divide-beige">
              {matches.map(t => (
                <li key={t.id} className="flex items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-dark truncate">{t.name}</p>
                    <p className="text-sm text-warm-gray-500">
                      {t.category} · {t.durationMinutes} min · {price(t.priceCents)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => add(t)}
                    disabled={full}
                    className="inline-flex items-center gap-1 text-sm text-dark hover:text-gold disabled:opacity-40"
                  >
                    <Plus className="w-4 h-4" /> Añadir
                  </button>
                </li>
              ))}
              {matches.length === 0 && <li className="py-2 text-sm text-warm-gray-500">Sin resultados.</li>}
            </ul>
          </Card>
        </>
      )}
    </div>
  )
}
