'use client'

// Shared QZ Tray connection + signing, used by both the gift-card label
// printer and the CAFE receipt printer. One websocket per tab: opening a
// second connection from the same page makes QZ drop jobs.
//
// qz-tray 2.2.x signing: setSignaturePromise MUST use the resolver-factory
// form `(toSign) => (resolve) => {…}` — returning a Promise throws "Promise
// resolver #<Promise> is not a function" (@types/qz-tray wrongly allows it).
// A REJECTED cert/signature promise aborts every call client-side, so always
// RESOLVE — resolving empty falls back to QZ's "Allow" prompt instead of
// failing silently.
//
// Signing backend: /api/admin/qz/cert + /sign (QZ_TRAY_CERTIFICATE /
// QZ_TRAY_PRIVATE_KEY env). Silent printing additionally requires the public
// cert installed as ~/Library/Application Support/qz/override.crt on each
// front-desk machine.
//
// A second computer with no printer of its own can print through the QZ Tray
// of the one that has it: see printHost.ts. In that mode every call here
// (printer list, print job, signing check against override.crt) happens on
// that other computer; this one needs neither QZ Tray nor a driver.

import { getPrintHost } from '@/lib/qz/printHost'

export type Qz = typeof import('qz-tray')

export class QzError extends Error {
  kind: 'connect' | 'printer' | 'print'
  /** On kind='printer': every printer QZ can see, for a manual picker. */
  printers?: string[]
  constructor(kind: QzError['kind'], message: string, printers?: string[]) {
    super(message)
    this.kind = kind
    this.printers = printers
  }
}

let qzPromise: Promise<Qz> | null = null

export function getQz(): Promise<Qz> {
  if (!qzPromise) {
    qzPromise = import('qz-tray').then((mod) => {
      const qz = mod.default ?? mod
      qz.security.setCertificatePromise((resolve: (v?: string) => void) => {
        fetch('/api/admin/qz/cert')
          .then((r) => (r.ok ? r.text().then(resolve) : resolve(undefined)))
          .catch(() => resolve(undefined))
      })
      qz.security.setSignatureAlgorithm('SHA512')
      qz.security.setSignaturePromise((toSign: string) => (resolve: (v?: string) => void) => {
        fetch('/api/admin/qz/sign', { method: 'POST', body: toSign })
          .then((r) => (r.ok ? r.text() : ''))
          .then(resolve)
          .catch(() => resolve(''))
      })
      return qz
    })
  }
  return qzPromise
}

// The host the open socket belongs to ('' = this computer), so a changed
// setting reconnects instead of quietly printing through the old one.
let connectedHost: string | null = null

// A computer that is off, asleep or behind a firewall can leave each port
// attempt hanging; give up with a clear message instead of a long spinner.
const REMOTE_CONNECT_TIMEOUT_MS = 10_000

/**
 * Close whatever socket exists without ever waiting on it for long:
 * qz-tray.js never settles disconnect() for a socket that is still connecting.
 */
function closeQuietly(qz: Qz): Promise<void> {
  return Promise.race([
    qz.websocket.disconnect().catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, 2000)),
  ])
}

export async function connect(qz: Qz): Promise<void> {
  const host = getPrintHost()
  if (qz.websocket.isActive()) {
    if (connectedHost === host) return
    await closeQuietly(qz)
  }

  if (!host) {
    try {
      await qz.websocket.connect({ retries: 3, delay: 1 })
      connectedHost = ''
    } catch {
      throw new QzError(
        'connect',
        'No se pudo conectar con QZ Tray. Verifica que esté instalado y ejecutándose (icono junto al reloj).'
      )
    }
    return
  }

  // QZ Tray on another computer (see printHost.ts). `usingSecure: false` is
  // what QZ documents for an https page since Chrome 147: a plain ws:// socket
  // to a private address is allowed once the user grants the "local network"
  // permission, with no certificate to install on this computer.
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      qz.websocket.connect({ host, usingSecure: false }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), REMOTE_CONNECT_TIMEOUT_MS)
      }),
    ])
    connectedHost = host
  } catch {
    // Stop qz-tray.js from cycling through the remaining ports in the
    // background; no need to hold the error back while it winds down.
    void closeQuietly(qz)
    throw new QzError(
      'connect',
      `No se pudo conectar con la computadora de la impresora (${host}). Revisa que esté encendida, con QZ Tray abierto y en la misma red; y que Chrome tenga permiso para este sitio de conectarse a dispositivos de la red local (icono a la izquierda de la dirección).`
    )
  } finally {
    clearTimeout(timer)
  }
}

export async function listPrinters(): Promise<string[]> {
  const qz = await getQz()
  await connect(qz)
  const found = await qz.printers.find()
  return Array.isArray(found) ? found : [found]
}

export interface QzConnectionCheck {
  /** '' = the QZ Tray on this computer. */
  host: string
  version: string
  printers: string[]
}

/** Connects where the setting says and reports what answered. Prints nothing. */
export async function checkConnection(): Promise<QzConnectionCheck> {
  const qz = await getQz()
  await connect(qz)
  const version = String(await qz.api.getVersion())
  let printers: string[] = []
  try {
    const found = await qz.printers.find()
    printers = Array.isArray(found) ? found : [found]
  } catch {
    // connected, but the printer list was refused or empty
  }
  return { host: connectedHost ?? '', version, printers }
}

export interface ThisComputerAddress {
  ip: string | null
  name: string | null
}

/**
 * The address another computer would type to print through this one. Asks
 * the QZ Tray on THIS computer, so it only makes sense in local mode.
 */
export async function thisComputerAddress(): Promise<ThisComputerAddress> {
  const qz = await getQz()
  await connect(qz)
  const device = (await qz.networking.device().catch(() => null)) as { ip?: unknown } | null
  const hostname = await qz.networking.hostname().catch(() => null)
  const ip = typeof device?.ip === 'string' && device.ip ? device.ip : null
  const name = typeof hostname === 'string' && hostname.trim() ? hostname.trim() : null
  return { ip, name }
}
