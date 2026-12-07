'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { QzError, checkConnection, thisComputerAddress, type ThisComputerAddress } from '@/lib/qz/client'
import { parsePrintHost, savePrintHost } from '@/lib/qz/printHost'

/**
 * "Where is the printer?" for this browser: on this computer (its own QZ
 * Tray), or on another computer on the spa's network whose QZ Tray prints
 * for this one. Saved per browser; see lib/qz/printHost.ts.
 *
 * Collapsed to one line by default: reception sets it once per computer.
 */
export function PrintServerSetting({
  host,
  onChange,
}: {
  /** '' = this computer. */
  host: string
  onChange: (host: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [elsewhere, setElsewhere] = useState(!!host)
  const [draft, setDraft] = useState(host)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'test' | 'address' | null>(null)
  const [result, setResult] = useState<{ ok: boolean; text: string; unencrypted?: boolean } | null>(null)
  const [address, setAddress] = useState<ThisComputerAddress | null>(null)

  const apply = (next: string) => {
    savePrintHost(next)
    onChange(next)
    setError(null)
    setResult(null)
    setAddress(null)
  }

  const chooseHere = () => {
    setElsewhere(false)
    if (host) apply('')
  }

  const saveElsewhere = () => {
    const parsed = parsePrintHost(draft)
    if (!parsed.ok) return setError(parsed.error)
    setDraft(parsed.host)
    apply(parsed.host)
  }

  const test = async () => {
    setBusy('test')
    setResult(null)
    try {
      const check = await checkConnection()
      const label = check.printers.find((p) => /D520|TSP143/i.test(p))
      const where = check.host ? `QZ Tray ${check.version} en ${check.host}` : `QZ Tray ${check.version} en esta computadora`
      // Only another computer can be reached unencrypted; say so when it is.
      const unencrypted = !!check.host && !check.secure
      setResult(
        label
          ? { ok: true, unencrypted, text: `Conectado a ${where}. Impresora de etiquetas: ${label}.` }
          : {
              ok: false,
              unencrypted,
              text: `Conectado a ${where}, pero no aparece la impresora de etiquetas (D520).${
                check.printers.length ? ` Impresoras que ve: ${check.printers.join(', ')}.` : ''
              }`,
            }
      )
    } catch (e) {
      setResult({ ok: false, text: e instanceof QzError || e instanceof Error ? e.message : 'No se pudo conectar.' })
    } finally {
      setBusy(null)
    }
  }

  const showAddress = async () => {
    setBusy('address')
    setResult(null)
    try {
      setAddress(await thisComputerAddress())
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : 'No se pudo leer la dirección.' })
    } finally {
      setBusy(null)
    }
  }

  // The typed address is the one in effect (so "Probar conexión" tests what will print).
  const parsedDraft = parsePrintHost(draft)
  const draftSaved = elsewhere && !!host && parsedDraft.ok && parsedDraft.host === host
  const canTest = elsewhere ? draftSaved : true

  return (
    <div className="mb-3 rounded-md border border-beige-300 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-dark">
          <span className="font-semibold">Impresora:</span>{' '}
          {host ? <>en otra computadora (<span className="font-mono">{host}</span>)</> : 'en esta computadora'}
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="text-gold-700 hover:underline font-medium"
        >
          {open ? 'Cerrar' : 'Cambiar'}
        </button>
      </div>

      {open && (
        <div className="mt-3 space-y-3">
          <fieldset className="space-y-2">
            <legend className="sr-only">Dónde está la impresora de etiquetas</legend>
            <label className="flex items-start gap-2 cursor-pointer">
              <input type="radio" name="print-server" className="mt-0.5" checked={!elsewhere} onChange={chooseHere} />
              <span>
                <span className="font-medium text-dark">En esta computadora</span>
                <span className="block">La impresora va conectada aquí por USB y aquí corre QZ Tray.</span>
              </span>
            </label>
            <label className="flex items-start gap-2 cursor-pointer">
              <input type="radio" name="print-server" className="mt-0.5" checked={elsewhere} onChange={() => setElsewhere(true)} />
              <span>
                <span className="font-medium text-dark">En otra computadora de esta red</span>
                <span className="block">
                  Esta computadora envía la etiqueta a la que tiene la impresora. Aquí no hace falta QZ Tray ni la impresora.
                </span>
              </span>
            </label>
          </fieldset>

          {elsewhere && (
            <div>
              <label htmlFor="print-server-host" className="block font-medium text-dark mb-1">
                Dirección de la computadora que tiene la impresora
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  id="print-server-host"
                  type="text"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={draft}
                  onChange={(e) => { setDraft(e.target.value); setError(null) }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveElsewhere() } }}
                  placeholder="192.168.1.20 o recepcion-imac.local"
                  className="min-h-[36px] w-64 max-w-full rounded border border-beige-400 bg-white px-2 font-mono text-dark focus:outline-none focus:ring-2 focus:ring-gold-500"
                />
                <button
                  type="button"
                  onClick={saveElsewhere}
                  disabled={draftSaved}
                  className="min-h-[36px] rounded border border-gold px-3 font-medium text-gold-700 hover:bg-gold/10 disabled:opacity-50 disabled:cursor-default"
                >
                  {draftSaved ? 'Guardada' : 'Guardar'}
                </button>
              </div>
              {error && <p className="mt-1 text-red-600" role="alert">{error}</p>}
              <p className="mt-1">
                Para verla, abre esta misma pantalla en la computadora que tiene la impresora y presiona «Ver la dirección de esta computadora».
                La primera vez Chrome pedirá permiso para conectarse a dispositivos de la red local: elige <span className="font-medium text-dark">Permitir</span>.
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void test()}
              disabled={!canTest || busy !== null}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded border border-beige-400 bg-white px-3 font-medium text-dark hover:bg-beige-50 disabled:opacity-50"
            >
              {busy === 'test' && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Probar conexión
            </button>
            {!elsewhere && (
              <button
                type="button"
                onClick={() => void showAddress()}
                disabled={busy !== null}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded border border-beige-400 bg-white px-3 font-medium text-dark hover:bg-beige-50 disabled:opacity-50"
              >
                {busy === 'address' && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Ver la dirección de esta computadora
              </button>
            )}
            {elsewhere && !draftSaved && <span>Guarda la dirección para probarla.</span>}
          </div>

          {result && (
            <p className={result.ok ? 'text-green-700' : 'text-red-600'} role="status">{result.text}</p>
          )}
          {result?.unencrypted && (
            <p className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-800" role="note">
              <span className="font-semibold">Conexión sin cifrar.</span> La etiqueta, con el serial de la tarjeta, viaja por la red del spa
              sin cifrar: alguien conectado a esa misma red y con las herramientas para hacerlo podría leerla. Úsalo solo si los
              clientes no comparten esa red (Wi-Fi de invitados aparte). Para cifrarla hay que instalar un certificado una vez;
              los pasos están en la guía de instalación, sección 7.
            </p>
          )}

          {address && (
            <div className="rounded border border-beige-300 bg-beige-50 p-2" role="status">
              {address.ip || address.name ? (
                <>
                  <div className="text-dark">
                    Para imprimir desde otra computadora, escribe allá:{' '}
                    <span className="font-mono font-semibold">{address.ip ?? address.name}</span>
                  </div>
                  {address.ip && address.name && (
                    <div>Nombre de esta computadora: <span className="font-mono">{address.name}</span></div>
                  )}
                  <div>
                    La dirección IP puede cambiar si se reinicia el router. Si un día deja de imprimir desde la otra computadora, vuelve a mirarla aquí.
                  </div>
                </>
              ) : (
                <div>QZ Tray no informó la dirección. Búscala en Ajustes del Sistema → Red.</div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
