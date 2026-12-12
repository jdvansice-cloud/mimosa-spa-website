'use client'

import { createContext, useCallback, useContext, useEffect, useState } from 'react'

// ===========================================
// Lightweight EN/ES toggle for the Mobile Manager section.
// Spanish literals are the keys; missing entries fall back to Spanish,
// so an untranslated string can never render blank. Default: English.
// ===========================================

export type Lang = 'en' | 'es'

const STORAGE_KEY = 'mm_lang'

const EN: Record<string, string> = {
  // shared
  'sin dato': 'no data',
  'Cargando': 'Loading',
  'Toca el gráfico para ver valores': 'Tap the chart to see values',
  'Día': 'Day',
  'Ene': 'Jan', 'Feb': 'Feb', 'Mar': 'Mar', 'Abr': 'Apr', 'May': 'May', 'Jun': 'Jun',
  'Jul': 'Jul', 'Ago': 'Aug', 'Sep': 'Sep', 'Oct': 'Oct', 'Nov': 'Nov', 'Dic': 'Dec',
  // capacidad
  'Capacidad': 'Capacity',
  'capacidad': 'capacity',
  'Espacios de tratamiento ocupados vs techo físico (camas + sillas), bloques de 30 min':
    'Treatment spots occupied vs physical ceiling (beds + chairs), 30-min blocks',
  'Pico del día': "Day's peak",
  'Pico promedio por día (últimas 4 semanas)': 'Average peak by weekday (last 4 weeks)',
  '≥90% = al tope físico: solo crece con combos, horario extendido o llenando valles':
    '≥90% = at the physical ceiling: growth only via combos, extended hours or filling valleys',
  'Hoy': 'Today',
  // filters
  'Ayer': 'Yesterday', 'Mes': 'Month', 'Mes pasado': 'Last month', 'Año': 'Year',
  'Este mes': 'This month', 'Este año': 'This year', 'Rango': 'Range',
  'Todas': 'All', 'Uso de gift cards': 'Gift card usage',
  // dashboard
  'Ventas netas sin ITBMS, método de caja · comparado con las mismas fechas del año pasado':
    'Net sales excl. ITBMS, cash method · compared to the same dates last year',
  'Solo días completos — datos hasta el': 'Complete days only — data through',
  'Actualizar': 'Refresh', 'Sincronizando…': 'Syncing…',
  'No se pudo cargar': 'Could not load',
  'La sincronización falló': 'Sync failed',
  'Ventas netas · sin ITBMS': 'Net sales · excl. ITBMS',
  'Gift cards redimidas · neto sin ITBMS': 'Gift cards redeemed · net excl. ITBMS',
  'en las mismas fechas de': 'on the same dates of',
  'sin datos de': 'no data from',
  'para comparar': 'to compare against',
  'Meta —': 'Goal —',
  'Presupuesto': 'Budget',
  'esperado a la fecha': 'expected to date',
  'ritmo': 'pace',
  'aprox. 1/12': 'approx. 1/12',
  'completo': 'full',
  'usos': 'redemptions',
  'promedio': 'avg',
  'por uso': 'per redemption',
  'por día': 'by day', 'por mes': 'by month',
  'Ticket promedio': 'Average ticket',
  'Visitas': 'Visits',
  'Primeras visitas': 'First visits',
  'No-shows + canc. tardías': 'No-shows + late cancels',
  'Por mes': 'By month',
  'Retención · clientes nuevos': 'Retention · new clients',
  'De': 'Of', 'clientes nuevos': 'new clients', 'en': 'in',
  'regresaron': 'returned', 'dentro de 90 días.': 'within 90 days.',
  'regresaron dentro de': 'returned within',
  '90 días · cohorte de': '90 days · cohort of',
  'mismo cohorte de': 'same cohort of',
  'de': 'of',
  'sin cohorte comparable en': 'no comparable cohort in',
  'Industria 35%': 'Industry 35%', 'Meta 50%': 'Goal 50%', 'Meta ≥50%': 'Goal ≥50%',
  'Aún no hay datos del cohorte.': 'No cohort data yet.',
  'Ya reagendados': 'Pre-booked',
  'clientes del período': 'clients this period',
  'ya tienen su próxima cita': 'already have their next appointment',
  'Adquisición · primeras visitas por mes': 'Acquisition · first visits by month',
  'Mezcla de ingresos': 'Revenue mix',
  'Servicios': 'Services', 'Retail': 'Retail', 'Gift cards': 'Gift cards',
  'Sin ventas en el período.': 'No sales in this period.',
  'Por sucursal': 'By location',
  'Top servicios · neto del período': 'Top services · period net',
  'Top servicios pagados con gift card': 'Top services paid with gift card',
  'Sin servicios en el período.': 'No services in this period.',
  'Ver top 25': 'Show top 25', 'Ver top 10': 'Show top 10', 'Ver top 5': 'Show top 5',
  'Top clientes · neto del período': 'Top clients · period net',
  'Top clientes · gift cards redimidas': 'Top clients · gift cards redeemed',
  'Sin clientes en el período.': 'No clients in this period.',
  'Cliente': 'Client', 'Neto': 'Net',
  'Top 10 terapeutas · neto atribuido': 'Top 10 therapists · attributed net',
  'Terapeuta': 'Therapist', 'Horas': 'Hours',
  'Sin visitas en el período.': 'No visits in this period.',
  'visitas': 'visits', 'ventas': 'sales',
  'Tratamientos': 'Treatments', 'tratamientos': 'treatments', 'tratamiento': 'treatment',
  'Tratam.': 'Treatm.', 'de sus tratamientos': 'of her treatments',
  'Resto del equipo': 'Rest of the team', 'Sin asignar': 'Unassigned',
  'Sin cita asociada': 'No linked appointment',
  'Ingreso de servicios atribuido a la terapeuta de la cita del mismo día del cliente.':
    "Service revenue attributed to the therapist of the client's same-day appointment.",
  '“Resto del equipo” incluye a las demás terapeutas y ventas sin cita asociada.':
    '“Rest of the team” includes the remaining therapists and sales without a linked appointment.',
  'comparado con': 'compared to',
  'vs': 'vs',
  // sales report
  'Reporte de Ventas': 'Sales Report',
  'Ventas netas por día, sin ITBMS ni propinas · comparado con el año pasado':
    'Net sales by day, excl. ITBMS and tips · compared to last year',
  'Ventas netas · comparativo': 'Net sales · comparative',
  'Gift cards redimidas · comparativo': 'Gift cards redeemed · comparative',
  'en las mismas fechas': 'on the same dates',
  'mes completo': 'full month',
  'Total del período': 'Period total',
  'mismas fechas': 'same dates',
  'Sin transacciones este día.': 'No transactions this day.',
  'No se pudieron cargar las transacciones.': 'Could not load the transactions.',
  'Sin cliente': 'No client',
  'propina': 'tip',
  'pagado con gift card': 'paid with gift card',
  'Porción de ventas pagada con gift cards · neto sin ITBMS ni propinas':
    'Portion of sales paid with gift cards · net excl. ITBMS and tips',
  'Método de caja: dinero recibido, porción pagada con gift card excluida · neto sin ITBMS ni propinas':
    'Cash method: money received, gift-card-paid portion excluded · net excl. ITBMS and tips',
  'hoy se actualiza al entrar y cada 5 min': 'today refreshes on entry and every 5 min',
  // range calendar
  'Mes anterior': 'Previous month', 'Mes siguiente': 'Next month',
  'Cancelar': 'Cancel', 'Aplicar': 'Apply',
  'Desde': 'From', 'elige la fecha final': 'pick the end date',
  'Del': 'From', 'al': 'to',
  // staff
  'Rendimiento por terapeuta · neto sin ITBMS, método de caja': 'Performance by therapist · net excl. ITBMS, cash method',
  'Más solicitada': 'Most requested',
  'Mejor propina': 'Best tipped',
  'Más horas': 'Most hours',
  'de sus visitas': 'of her visits',
  'del neto': 'of net',
  'Equipo': 'Team',
  'terapeutas': 'therapists',
  'horas': 'hours',
  'neto': 'net',
  'propinas': 'tips',
  'solicitadas': 'requested',
  'Propinas': 'Tips',
  'Solicitada': 'Requested',
  'Fidelidad': 'Loyalty',
  'fidelidad': 'loyalty',
  'visita': 'visit',
  'primeras visitas': 'first visits',
  'ocupación': 'utilization',
  'cohorte': 'cohort',
  'Top servicios': 'Top services',
  'Venta cabina': 'Cabin sales',
  'venta cabina': 'cabin sales',
  'Cabina': 'Cabin',
  'Top venta cabina': 'Top cabin sales',
  'extras': 'extras',
  'sin ventas': 'no sales',
  'de las visitas': 'of visits',
  'Neto y propinas atribuidos por la cita del mismo día del cliente · Cabina = extras de la categoría “ventas en Cabina” vendidos durante el servicio · Solicitada = el cliente pidió a esa terapeuta · Fidelidad = clientes de hace 3–6 meses que volvieron con ella en 90 días (mín. 5)':
    "Net and tips attributed via the client's same-day appointment · Cabin = “ventas en Cabina” category extras sold during the service · Requested = the client asked for that therapist · Loyalty = clients from 3–6 months ago who rebooked her within 90 days (min. 5)",
  // marketing
  'Tráfico del sitio, canales de adquisición y embudo de reservas online':
    'Site traffic, acquisition channels and the online booking funnel',
  'Datos en vivo desde el': 'Live data since',
  'Sesiones': 'Sessions',
  'desde móvil': 'from mobile',
  'Vistas de página': 'Page views',
  'por sesión': 'per session',
  'Reservas online': 'Online bookings',
  'reservas online': 'online bookings',
  'de las sesiones': 'of sessions',
  'Conversión del embudo': 'Funnel conversion',
  'de quienes abren la reserva, completan': 'of those who open booking, complete it',
  'Vistas de página por día': 'Page views by day',
  'Embudo de reserva online': 'Online booking funnel',
  'Abren la reserva': 'Open booking',
  'Eligen sucursal': 'Choose location',
  'Eligen servicio': 'Choose service',
  'Extras': 'Add-ons',
  'Eligen terapeuta': 'Choose therapist',
  'Eligen fecha y hora': 'Choose date & time',
  'Confirmación': 'Confirmation',
  'Reserva completada': 'Booking completed',
  'Sesiones únicas que llegan a cada paso · el % es respecto al paso anterior':
    'Unique sessions reaching each step · % is vs the previous step',
  'Canales de adquisición': 'Acquisition channels',
  'Canal': 'Channel',
  'Inician reserva': 'Start booking',
  'Reservan': 'Book',
  'directo': 'direct',
  'Aún no hay sesiones en el período.': 'No sessions in this period yet.',
  'Canal = utm_source del enlace, o el sitio de origen · usa enlaces con UTM en redes para medir':
    'Channel = the link\'s utm_source, or the referring site · use UTM links on social to measure',
  'Páginas más vistas': 'Top pages',
  'Aún no hay vistas en el período.': 'No page views in this period yet.',
  'Reservas online vs citas del período': 'Online bookings vs period appointments',
  'Reservas en pareja en línea': 'Online couples bookings',
  'sin ITBMS': 'excl. ITBMS',
  'cancelada': 'cancelled',
  'No se pudieron leer las reservas en pareja.': 'The couples bookings could not be read.',
  'Entran a «Para dos»': 'Enter "Para dos"',
  'Eligen los dos tratamientos': 'Choose both treatments',
  'Llegan a la bolsa': 'Reach the bag',
  'Visitas únicas en «Para dos» · el % es respecto al paso anterior · solo reservas hechas en el sitio':
    'Unique visits in "Para dos" · % is vs the previous step · bookings made on the site only',
  'Gift cards en línea': 'Online gift cards',
  'tarjeta': 'card',
  'tarjetas': 'cards',
  'compra': 'purchase',
  'compras': 'purchases',
  'reembolsada': 'refunded',
  'reembolsadas': 'refunded',
  'fuera de estas cifras': 'not in these figures',
  'Certificados de Regalo': 'Gift Certificates',
  'saldo entregado': 'balance given',
  'Por correo': 'By email',
  'Por WhatsApp': 'By WhatsApp',
  'Recoger en el spa': 'Spa pick-up',
  'La entrega quien compra': 'Handed over by the buyer',
  'No se pudieron leer las ventas de gift cards.': 'The gift card sales could not be read.',
  'Ven la tienda': 'View the shop',
  'Agregan una tarjeta a la bolsa': 'Add a card to the bag',
  'Van a pagar': 'Go to checkout',
  'Pagan': 'Pay',
  'Ventas por día de pago · visitas únicas en cada paso · no cambian con la sucursal elegida':
    'Sales by payment day · unique visits at each step · not changed by the location chosen',
  // negocio
  'Negocio': 'Business',
  'KPIs del negocio a partir del paquete contable mensual · ingresos, gastos, ratios vs industria':
    'Business KPIs from the monthly accounting packet · income, expenses, ratios vs industry',
  'Importar archivos': 'Import files',
  'Importar paquete mensual': 'Import monthly packet',
  'Arrastra aquí todos los archivos del mes': 'Drag all the month\'s files here',
  'xlsx, xls y pdf · el tipo se detecta por contenido, el nombre puede variar · subir de nuevo un reporte reemplaza al anterior':
    'xlsx, xls and pdf · type is detected from content, names can vary · re-uploading a report replaces the previous one',
  'Elegir archivos': 'Choose files',
  'Importando y verificando archivos…': 'Importing and verifying files…',
  'Aún no hay datos. Importa el paquete de archivos del mes (todos a la vez) para ver el tablero.':
    'No data yet. Import the month\'s file packet (all at once) to see the dashboard.',
  'importado': 'imported', 'referencia': 'reference', 'duplicado': 'duplicate',
  'reemplazó al anterior': 'replaced previous',
  'Ingresos del mes · neto sin ITBMS': 'Month revenue · net excl. ITBMS',
  'del presupuesto': 'of budget',
  'Gastos del mes': 'Month expenses',
  'sin clasificar': 'unclassified',
  'Margen operativo': 'Operating margin',
  'meta industria': 'industry target',
  'Ratios vs industria de spas': 'Ratios vs spa industry',
  'Planilla + CSS': 'Payroll + social security',
  'Insumos': 'Supplies',
  'Margen': 'Margin',
  'meta': 'target',
  'Bandas = referencia de la industria de spas/salones · % sobre ingresos netos del mes':
    'Bands = spa/salon industry reference · % of the month\'s net revenue',
  'Gastos por categoría': 'Expenses by category',
  'Incluye': 'Includes',
  'pagados por los socios (cxp Socios) · transferencias internas y pagos de tarjeta excluidos':
    'paid personally by the partners (cxp Socios) · internal transfers and card payments excluded',
  'de gastos compartidos (BAC, Visa, socios) asignados por participación en ingresos':
    'of shared costs (BAC, Visa, partners) allocated by revenue share',
  'Propinas · tarjeta': 'Tips · card',
  'Gift cards · flujo del mes': 'Gift cards · month flow',
  'vendidas': 'sold', 'redimidas': 'redeemed',
  'Posición ITBMS': 'ITBMS position',
  'cobrado': 'collected', 'retenido': 'withheld', 'crédito': 'credit',
  'Comisiones bancarias': 'Bank commissions',
  'de ventas con tarjeta': 'of card sales',
  'Saldos bancarios · fin de mes': 'Bank balances · month end',
  'Verificaciones cruzadas': 'Cross-checks',
  'diferencia': 'difference',
  'Archivos del mes': 'Files this month',
  // negocio doc types
  'Estado de cuenta Banco General': 'Banco General statement',
  'Detalle ACH Banco General': 'Banco General ACH detail',
  'Estado de cuenta St. Georges': 'St. Georges statement',
  'ACH St. Georges': 'St. Georges ACH',
  'Liquidación de tarjetas St. Georges': 'St. Georges card settlement',
  'Estado de cuenta BAC': 'BAC statement',
  'Detalle ACH BAC': 'BAC ACH detail',
  'Movimientos Visa BAC': 'BAC Visa transactions',
  'Cierre diario Mindbody': 'Mindbody daily closeout',
  'Gift cards vendidas': 'Gift cards sold',
  'Gift cards redimidas': 'Gift cards redeemed',
  'Facturas electrónicas': 'Electronic invoices',
  'Gastos de socios': 'Partner-paid expenses',
  'Cuentas por pagar': 'Accounts payable',
  'Reporte Yappy': 'Yappy report',
  'PDF de referencia': 'Reference PDF',
  'Formato no reconocido': 'Unrecognized format',
  // negocio expense categories
  'Planilla': 'Payroll',
  'CSS (cargas sociales)': 'Social security (CSS)',
  'Alquiler': 'Rent',
  'Impuestos y tasas': 'Taxes & fees',
  'Servicios públicos': 'Utilities',
  'Lavandería': 'Laundry',
  'Mantenimiento': 'Maintenance',
  'Uniformes': 'Uniforms',
  'Software y TI': 'Software & IT',
  'Publicidad': 'Advertising',
  'Honorarios': 'Professional fees',
  'Capacitación': 'Training',
  'Retención ITBMS': 'ITBMS withholding',
  'Sin clasificar': 'Unclassified',
  'Seguros': 'Insurance',
  'Equipamiento': 'Equipment',
  'Vehículos': 'Vehicles',
  'Depósitos en garantía (no gasto)': 'Security deposits (not an expense)',
  'Atenciones y eventos': 'Events & hospitality',
  // negocio checks
  'Cierre de caja vs Mindbody API (sin gift cards)': 'Register closeout vs Mindbody API (excl. gift cards)',
  'Gift cards redimidas vs tender Misc': 'Gift cards redeemed vs Misc tender',
  'Liquidación V/MC vs ventas con tarjeta': 'V/MC settlement vs card sales',
  'Facturación electrónica vs cierre (sin gift cards redimidas)': 'E-invoicing vs closeout (excl. redeemed gift cards)',
  'Reporte Yappy vs depósitos en banco': 'Yappy report vs bank deposits',
  'Retención ITBMS: banco vs liquidación': 'ITBMS withholding: bank vs settlement',
  // agenda
  'Agenda': 'Schedule',
  'Toca un día para ver el horario por terapeuta': 'Tap a day to see the schedule by therapist',
  'Sucursal': 'Location', 'Período': 'Period',
  'Citas del mes': 'Appointments this month',
  'citas en las mismas fechas de': 'appointments on the same dates of',
  'reservas futuras este mes': 'future bookings this month',
  'ingreso esperado': 'expected income',
  'más intenso = más citas': 'darker = more appointments',
  'verde': 'green', '= reservas futuras': '= future bookings',
  'Reservas futuras sincronizadas ~60 días adelante': 'Future bookings synced ~60 days ahead',
  'Hoy se actualiza al entrar y cada 5 min mientras la página esté abierta · reservas futuras ~60 días adelante':
    'Today refreshes on entry and every 5 min while the page is open · future bookings ~60 days ahead',
  'citas': 'appointments',
  'Citas de hoy': "Today's appointments",
  'Citas por canal': 'Appointments by channel',
  'hasta hoy': 'through today',
  'Calendario por día': 'Calendar by day',
  'directas': 'direct',
  'no-shows': 'no-shows',
  'reservas': 'bookings',
  'canceladas': 'cancelled',
  'Sin citas este día.': 'No appointments this day.',
  'No se pudo cargar el día.': 'Could not load the day.',
  'horario disponible': 'working hours',
  'sin llegar': 'not arrived', 'llegó': 'arrived', 'completada': 'completed',
  // asistencia
  'Asistencia': 'Attendance',
  'Marcaciones del reloj NGTeco vs horarios y citas de Mindbody · tardanzas, salidas y horas trabajadas':
    'NGTeco clock punches vs Mindbody schedules and appointments · lateness, departures and hours worked',
  'Importar reporte': 'Import report',
  'Importar reporte de asistencia': 'Import attendance report',
  'Aún no hay marcaciones. En la app NGTeco Time ve a Reportes, exporta el Excel del período y súbelo aquí.':
    'No punches yet. In the NGTeco Time app go to Reports, export the period as Excel and upload it here.',
  'Importando marcaciones…': 'Importing punches…',
  'Arrastra aquí el export de NGTeco Time': 'Drop the NGTeco Time export here',
  'xlsx, xls o csv · subir un período repetido corrige las marcaciones anteriores, no las duplica':
    'xlsx, xls or csv · re-uploading a period corrects earlier punches instead of duplicating them',
  'Elegir archivo': 'Choose file',
  'personas': 'people', 'marcaciones': 'punches',
  'No se pudieron cargar los horarios de Mindbody; las tardanzas se calculan contra la primera cita del día.':
    'Mindbody schedules could not be loaded; lateness is measured against the first appointment of the day.',
  'Sin match en Mindbody (revisa el nombre en el reloj):':
    'No Mindbody match (check the name on the clock):',
  'Horas trabajadas': 'Hours worked',
  'programadas': 'scheduled',
  'sin horario Mindbody': 'no Mindbody schedule',
  'Horas en citas': 'Hours in appointments',
  'del tiempo presente': 'of time on site',
  'Días con tardanza': 'Days arriving late',
  'más de': 'more than',
  'min después del horario': 'min after the scheduled start',
  'Incidencias': 'Incidents',
  'sin marcar salida': 'missing punch-out',
  'ausencias con horario': 'absences on a scheduled day',
  'vinculado con Mindbody': 'matched with Mindbody',
  'sin match en Mindbody': 'no Mindbody match',
  'días': 'days',
  'del horario': 'of schedule',
  'tardanzas': 'late arrivals',
  'prom.': 'avg.',
  'salidas tempranas': 'early departures',
  'Fecha': 'Date', 'Entrada': 'In', 'Salida': 'Out', 'Horario': 'Schedule', 'Citas': 'Appointments',
  'no marcó': 'no punch',
  'sin salida': 'no punch-out',
  'citas desde': 'appointments from',
}

const LangCtx = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({
  lang: 'en',
  setLang: () => {},
})

export function LangProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>('en')
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved === 'es' || saved === 'en') setLangState(saved)
    } catch { /* default stays en */ }
  }, [])
  const setLang = useCallback((l: Lang) => {
    setLangState(l)
    try { localStorage.setItem(STORAGE_KEY, l) } catch { /* non-fatal */ }
  }, [])
  return <LangCtx.Provider value={{ lang, setLang }}>{children}</LangCtx.Provider>
}

export function useLang() {
  return useContext(LangCtx)
}

/** t('texto en español') → English (or the Spanish original when lang = es / unmapped). */
export function useT() {
  const { lang } = useLang()
  return useCallback((es: string) => (lang === 'es' ? es : EN[es] ?? es), [lang])
}

export function LangToggle() {
  const { lang, setLang } = useLang()
  return (
    <div className="flex rounded-full border border-beige-400 bg-white overflow-hidden text-xs font-bold" role="group" aria-label="Language">
      {(['en', 'es'] as const).map(l => (
        <button
          key={l}
          onClick={() => setLang(l)}
          aria-pressed={lang === l}
          className={`px-2.5 py-1 transition-colors ${lang === l ? 'bg-dark text-cream' : 'text-warm-gray-500 hover:bg-beige'}`}
        >
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  )
}

// ---------- dates ----------

export const MONTHS_LONG: Record<Lang, string[]> = {
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
}

export const WEEKDAYS_SHORT: Record<Lang, string[]> = {
  es: ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
}

/** Monday-first single letters for calendar grids. */
export const WEEKDAY_LETTERS: Record<Lang, string[]> = {
  es: ['L', 'M', 'X', 'J', 'V', 'S', 'D'],
  en: ['M', 'T', 'W', 'T', 'F', 'S', 'S'],
}

/** "2026-07-06" → "lun 6 julio 2026" / "Mon 6 July 2026" (Panama has no DST). */
export function formatDateLang(date: string, lang: Lang): string {
  const d = new Date(`${date}T00:00:00Z`)
  return `${WEEKDAYS_SHORT[lang][d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS_LONG[lang][d.getUTCMonth()]} ${d.getUTCFullYear()}`
}
