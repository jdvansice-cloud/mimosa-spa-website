'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { Plus, Minus, Edit, Trash2, Search, Loader2, RefreshCw, Check, X, Download, Tag, ChevronDown, ChevronUp, Upload, Image as ImageIcon } from 'lucide-react'
import Image from 'next/image'
import { Button, Card, Modal } from '@/components/ui'
import { AdminTable, CardField, StatusPill, type AdminColumn } from '@/components/admin/AdminTable'
import { cn } from '@/lib/utils'
import {
  MAX_PROMO_QTY,
  collapseServiceIds,
  promoHasQuantities,
  promoTotals,
  setServiceQuantity,
} from '@/lib/promotions/quantities'
import { normalizeWeekdays, visibilityPayload } from '@/lib/promotions/visibility'
import type { Promotion } from '@/types'

interface MindbodyService {
  Id: number
  ProductId: number
  Name: string
  Price: number
  Duration: number
  Category: string
  OnlineBooking: boolean
}

interface MindbodyPromoCode {
  Id: number
  Code: string
  Name: string
  // Mindbody API returns Discount as nested object with Type and Amount
  Discount?: {
    Type: 'Percent' | 'Amount'
    Amount: number
  }
  // Alternative flat field names (for backwards compatibility)
  DiscountType?: 'Percent' | 'Amount'
  DiscountAmount?: number
  IsActive: boolean
  ActivationDate: string
  ExpirationDate: string
  MaxUses: number | null
  TimesUsed: number
  AllowOnlineRedemption: boolean
  ApplicableItems: Array<{
    Id: number
    Name: string
    Type: string
  }> | null
}

interface PromotionFormData {
  title_es: string
  title_en: string
  description_es: string
  description_en: string
  price: number
  original_price: number | null
  duration_minutes: number
  valid_from: string
  valid_until: string
  is_active: boolean
  sort_order: number
  services: string[]
  mindbody_service_ids: number[]
  promo_code: string
  discount_type: 'Percent' | 'Amount' | null
  discount_amount: number | null
  image_url: string | null
  // Link-only: never listed on the site, reached only from an email's link.
  hidden: boolean
  // The days it may be booked on (getDay() numbers, 0 = Sunday); none ticked = any day.
  weekdays: number[]
  // UI-only: when true, `price` is set by hand and never recalculated from
  // services/discount. Not persisted — inferred on edit from price mismatch.
  manual_price: boolean
}

// The weekday boxes, Monday first; the value is getDay()'s (0 = Sunday).
const WEEKDAY_BOXES: Array<{ day: number; label: string }> = [
  { day: 1, label: 'lun' },
  { day: 2, label: 'mar' },
  { day: 3, label: 'mié' },
  { day: 4, label: 'jue' },
  { day: 5, label: 'vie' },
  { day: 6, label: 'sáb' },
  { day: 0, label: 'dom' },
]

const defaultFormData: PromotionFormData = {
  title_es: '',
  title_en: '',
  description_es: '',
  description_en: '',
  price: 0,
  original_price: null,
  duration_minutes: 0,
  valid_from: new Date().toISOString().split('T')[0],
  valid_until: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
  is_active: true,
  sort_order: 0,
  services: [],
  mindbody_service_ids: [],
  promo_code: '',
  discount_type: null,
  discount_amount: null,
  image_url: null,
  hidden: false,
  weekdays: [],
  manual_price: false,
}

export default function AdminPromotionsPage() {
  const [promotions, setPromotions] = useState<Promotion[]>([])
  const [mindbodyServices, setMindbodyServices] = useState<MindbodyService[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isServicesLoading, setIsServicesLoading] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingPromotion, setEditingPromotion] = useState<Promotion | null>(null)
  const [formData, setFormData] = useState<PromotionFormData>(defaultFormData)
  const [serviceSearch, setServiceSearch] = useState('')

  // Promo code lookup state
  const [promoCodeSearch, setPromoCodeSearch] = useState('')
  const [isPromoCodeLoading, setIsPromoCodeLoading] = useState(false)
  const [promoCodeResults, setPromoCodeResults] = useState<MindbodyPromoCode[]>([])
  const [promoCodeError, setPromoCodeError] = useState<string | null>(null)
  const [showPromoLookup, setShowPromoLookup] = useState(false)
  const [showPromoResults, setShowPromoResults] = useState(false)
  const promoSearchRef = useRef<HTMLInputElement>(null)
  const promoResultsRef = useRef<HTMLDivElement>(null)
  const searchTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)

  // Image upload state
  const [isUploadingImage, setIsUploadingImage] = useState(false)
  const [imageUploadError, setImageUploadError] = useState<string | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(null)

  // Fetch promotions from API
  const fetchPromotions = useCallback(async () => {
    setIsLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/promotions?active=false')
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Error al cargar promociones')
      setPromotions(data.data || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de conexión')
    } finally {
      setIsLoading(false)
    }
  }, [])

  // Fetch Mindbody services
  const fetchMindbodyServices = useCallback(async () => {
    setIsServicesLoading(true)
    try {
      const response = await fetch('/api/mindbody/services?type=all&includeOffline=true')
      const data = await response.json()
      if (response.ok && data.services) {
        // Include ALL services for promo matching (ProductId lookup)
        // The promo's ApplicableItems can include add-ons and offline services
        setMindbodyServices(data.services)
      }
    } catch (err) {
      console.error('Error fetching Mindbody services:', err)
    } finally {
      setIsServicesLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchPromotions()
    fetchMindbodyServices()
  }, [fetchPromotions, fetchMindbodyServices])

  // Search Mindbody promo codes with debounce
  const searchPromoCodes = useCallback(async (searchText: string) => {
    if (!searchText.trim() || searchText.length < 2) {
      setPromoCodeResults([])
      setPromoCodeError(null)
      setShowPromoResults(false)
      return
    }

    setIsPromoCodeLoading(true)
    setPromoCodeError(null)
    setShowPromoResults(true)

    try {
      const response = await fetch(`/api/mindbody/promocodes?search=${encodeURIComponent(searchText)}&activeOnly=true`)
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Error al buscar códigos promocionales')
      }

      const results = data.promoCodes || []
      setPromoCodeResults(results)
      if (results.length === 0) {
        setPromoCodeError('No se encontraron promociones con ese texto')
      }
    } catch (err) {
      setPromoCodeError(err instanceof Error ? err.message : 'Error de conexión')
      setPromoCodeResults([])
    } finally {
      setIsPromoCodeLoading(false)
    }
  }, [])

  // Handle promo code search input change with debounce
  const handlePromoSearchChange = (value: string) => {
    setPromoCodeSearch(value)

    // Clear previous timeout
    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current)
    }

    // Set new timeout for debounced search
    searchTimeoutRef.current = setTimeout(() => {
      searchPromoCodes(value)
    }, 400)
  }

  // Cleanup timeout on unmount
  useEffect(() => {
    return () => {
      if (searchTimeoutRef.current) {
        clearTimeout(searchTimeoutRef.current)
      }
    }
  }, [])

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        promoResultsRef.current &&
        !promoResultsRef.current.contains(event.target as Node) &&
        promoSearchRef.current &&
        !promoSearchRef.current.contains(event.target as Node)
      ) {
        setShowPromoResults(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Calculate totals from selected services. A service id may appear more
  // than once (quantity is repetition): price counts every copy, duration
  // counts each treatment once — see src/lib/promotions/quantities.ts.
  const calculateTotals = (serviceIds: number[]) => promoTotals(serviceIds, mindbodyServices)

  // Calculate promotional price based on discount
  const calculatePromoPrice = (subtotal: number, discountType: 'Percent' | 'Amount' | null, discountAmount: number | null): number => {
    if (!discountType || discountAmount === null || discountAmount === 0) {
      return subtotal
    }
    if (discountType === 'Percent') {
      return Math.max(0, subtotal * (1 - discountAmount / 100))
    } else {
      return Math.max(0, subtotal - discountAmount)
    }
  }

  // Import promo code data into form
  const importPromoCode = (promoCode: MindbodyPromoCode) => {
    // Debug: Log the full promo code object to see actual field names
    console.log('Full promo code object:', JSON.stringify(promoCode, null, 2))
    console.log('DiscountType:', promoCode.DiscountType, 'DiscountAmount:', promoCode.DiscountAmount)

    // Get the applicable items from the promo code (can be Service or Item type)
    const applicableItems = promoCode.ApplicableItems || []

    // Match services by ProductId (ApplicableItems.Id matches service.ProductId)
    const matchedServiceIds: number[] = []
    const matchedServiceNames: string[] = []

    for (const applicable of applicableItems) {
      // Find service where ProductId matches the applicable item's Id
      const matchedService = mindbodyServices.find(s => s.ProductId === applicable.Id)
      // The import brings ONE of each treatment; extras are added by hand
      // with the quantity buttons.
      if (matchedService && !matchedServiceIds.includes(matchedService.Id)) {
        matchedServiceIds.push(matchedService.Id)
        matchedServiceNames.push(matchedService.Name)
      }
    }

    console.log('Promo code applicable items:', applicableItems.map(s => ({ Id: s.Id, Name: s.Name, Type: s.Type })))
    console.log('Available services with ProductIds:', mindbodyServices.slice(0, 5).map(s => ({ Id: s.Id, ProductId: s.ProductId, Name: s.Name })))
    console.log('Matched service IDs:', matchedServiceIds)
    console.log('Matched service names:', matchedServiceNames)

    // Calculate totals from the matched services
    const { totalPrice, totalDuration } = calculateTotals(matchedServiceIds)

    // Get discount info from promo code - handle both nested (Discount.Type/Amount) and flat (DiscountType/DiscountAmount) structures
    const discountType = promoCode.Discount?.Type || promoCode.DiscountType || null
    const discountAmount = promoCode.Discount?.Amount ?? promoCode.DiscountAmount ?? null

    console.log('Extracted discount - Type:', discountType, 'Amount:', discountAmount)

    // Calculate the promotional price using the helper function
    const promoPrice = calculatePromoPrice(totalPrice, discountType, discountAmount)

    setFormData({
      ...formData,
      title_es: promoCode.Name,
      title_en: promoCode.Name,
      // Don't auto-fill descriptions - leave them empty for user to fill
      description_es: '',
      description_en: '',
      price: Math.round(promoPrice * 100) / 100,
      original_price: totalPrice,
      duration_minutes: totalDuration,
      services: matchedServiceNames.length > 0 ? matchedServiceNames : applicableItems.map(s => s.Name),
      mindbody_service_ids: matchedServiceIds,
      promo_code: promoCode.Code,
      discount_type: discountType,
      discount_amount: discountAmount,
      // Importing from Mindbody implies the calculated price
      manual_price: false,
    })

    // If no services matched, pre-fill the service search to help user find services manually
    if (matchedServiceIds.length === 0 && applicableItems.length > 0) {
      // Try to extract a useful search term from the first applicable item
      const firstService = applicableItems[0].Name
      const searchTerm = firstService
        .split(/[-–]/)[0]  // Get text before dash
        .replace(/\d+\s*min(utos?)?/gi, '') // Remove duration
        .trim()
        .split(' ')[0] // Get first word

      if (searchTerm.length > 2) {
        setServiceSearch(searchTerm)
      }
    }

    setShowPromoLookup(false)
    setPromoCodeSearch('')
    setPromoCodeResults([])
    setShowPromoResults(false)
  }

  // Filter promotions by search
  const filteredPromotions = promotions.filter((p) =>
    p.title_es.toLowerCase().includes(searchQuery.toLowerCase())
  )

  // Filter available services by search
  const filteredServices = mindbodyServices.filter((s) =>
    s.Name.toLowerCase().includes(serviceSearch.toLowerCase()) ||
    s.Category.toLowerCase().includes(serviceSearch.toLowerCase())
  )

  // Set how many of a service the promotion includes (0 removes it) and
  // recalculate everything that depends on the selection. `next` receives the
  // current quantity, so quick repeated clicks never work from a stale count.
  const changeQuantity = (serviceId: number, next: (current: number) => number) => {
    setFormData(prev => {
      const current = prev.mindbody_service_ids.filter(id => id === serviceId).length
      const newIds = setServiceQuantity(prev.mindbody_service_ids, serviceId, next(current))

      const { totalPrice, totalDuration, serviceNames } = calculateTotals(newIds)
      const promoPrice = calculatePromoPrice(totalPrice, prev.discount_type, prev.discount_amount)

      return {
        ...prev,
        mindbody_service_ids: newIds,
        original_price: totalPrice,
        // Manual price is never clobbered by service changes
        price: prev.manual_price ? prev.price : Math.round(promoPrice * 100) / 100,
        duration_minutes: totalDuration,
        services: serviceNames,
        // Auto-set description if empty
        description_es: prev.description_es || serviceNames.join(' + '),
      }
    })
  }

  // Handle service selection toggle (list rows): in at one, or out entirely
  const toggleService = (serviceId: number) => {
    changeQuantity(serviceId, current => (current > 0 ? 0 : 1))
  }

  // Handle discount type change
  const handleDiscountTypeChange = (newType: 'Percent' | 'Amount' | null) => {
    setFormData(prev => {
      const promoPrice = calculatePromoPrice(prev.original_price || 0, newType, prev.discount_amount)
      return {
        ...prev,
        discount_type: newType,
        price: prev.manual_price ? prev.price : Math.round(promoPrice * 100) / 100,
      }
    })
  }

  // Handle discount amount change
  const handleDiscountAmountChange = (newAmount: number | null) => {
    setFormData(prev => {
      const promoPrice = calculatePromoPrice(prev.original_price || 0, prev.discount_type, newAmount)
      return {
        ...prev,
        discount_amount: newAmount,
        price: prev.manual_price ? prev.price : Math.round(promoPrice * 100) / 100,
      }
    })
  }

  // Handle image upload
  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setImageUploadError(null)
    setIsUploadingImage(true)

    // Show preview
    const reader = new FileReader()
    reader.onload = () => setImagePreview(reader.result as string)
    reader.readAsDataURL(file)

    try {
      const uploadFormData = new FormData()
      uploadFormData.append('file', file)

      const response = await fetch('/api/promotions/upload', {
        method: 'POST',
        body: uploadFormData,
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Error al subir imagen')
      }

      setFormData(prev => ({ ...prev, image_url: data.url }))
      setImagePreview(null)
    } catch (err) {
      setImageUploadError(err instanceof Error ? err.message : 'Error al subir imagen')
      setImagePreview(null)
    } finally {
      setIsUploadingImage(false)
      if (imageInputRef.current) {
        imageInputRef.current.value = ''
      }
    }
  }

  // Remove image
  const handleRemoveImage = () => {
    setFormData(prev => ({ ...prev, image_url: null }))
    setImagePreview(null)
  }

  // Open create modal
  const handleCreate = () => {
    setEditingPromotion(null)
    setFormData(defaultFormData)
    setServiceSearch('')
    setImagePreview(null)
    setImageUploadError(null)
    setIsModalOpen(true)
  }

  // Open edit modal
  const handleEdit = (promotion: Promotion) => {
    setEditingPromotion(promotion)
    // Infer whether the stored price was set by hand: if it doesn't match the
    // calculated (subtotal − discount) price, treat it as a manual override so
    // editing services/discount won't clobber it.
    const expectedPrice = Math.round(
      calculatePromoPrice(
        promotion.original_price || 0,
        promotion.discount_type || null,
        promotion.discount_amount || null
      ) * 100
    ) / 100
    const inferredManual = Math.abs((promotion.price ?? 0) - expectedPrice) > 0.01
    setFormData({
      title_es: promotion.title_es,
      title_en: promotion.title_en || '',
      description_es: promotion.description_es || '',
      description_en: promotion.description_en || '',
      price: promotion.price,
      original_price: promotion.original_price,
      duration_minutes: promotion.duration_minutes || 0,
      valid_from: promotion.valid_from,
      valid_until: promotion.valid_until,
      is_active: promotion.is_active,
      sort_order: promotion.sort_order,
      services: promotion.services || [],
      mindbody_service_ids: promotion.mindbody_service_ids || [],
      promo_code: promotion.promo_code || '',
      discount_type: promotion.discount_type || null,
      discount_amount: promotion.discount_amount || null,
      image_url: promotion.image_url || null,
      hidden: promotion.hidden === true,
      weekdays: normalizeWeekdays(promotion.weekdays) ?? [],
      manual_price: inferredManual,
    })
    setServiceSearch('')
    setImagePreview(null)
    setImageUploadError(null)
    setIsModalOpen(true)
  }

  // Handle form submission
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSaving(true)
    setError(null)

    try {
      const method = editingPromotion ? 'PUT' : 'POST'
      // manual_price is a UI-only flag — the promotions table has no such column.
      // hidden / weekdays go only when set (or being undone): an ordinary
      // promotion then saves before the migration that adds them has run.
      const { manual_price: _manualPrice, hidden, weekdays, ...rest } = formData
      const payload = { ...rest, ...visibilityPayload({ hidden, weekdays }, editingPromotion) }
      const body = editingPromotion
        ? { id: editingPromotion.id, ...payload }
        : payload

      const response = await fetch('/api/promotions', {
        method,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer admin', // Simple auth for now
        },
        body: JSON.stringify(body),
      })

      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Error al guardar')

      setIsModalOpen(false)
      fetchPromotions()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al guardar')
    } finally {
      setIsSaving(false)
    }
  }

  // Handle delete
  const handleDelete = async (id: string) => {
    if (!confirm('¿Estás seguro de eliminar esta promoción?')) return

    try {
      const response = await fetch(`/api/promotions?id=${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': 'Bearer admin' },
      })

      if (!response.ok) {
        const data = await response.json()
        throw new Error(data.error || 'Error al eliminar')
      }

      fetchPromotions()
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Error al eliminar')
    }
  }

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-24">
        <Loader2 className="w-10 h-10 text-gold animate-spin mb-4" />
        <p className="text-warm-gray-500">Cargando promociones...</p>
      </div>
    )
  }

  const isExpired = (p: Promotion) =>
    !!p.valid_until && p.valid_until < new Date().toISOString().split('T')[0]

  const promoStatus = (p: Promotion): { label: string; tone: 'green' | 'red' | 'gray' } => {
    if (p.is_active) return { label: 'Activa', tone: 'green' }
    return isExpired(p) ? { label: 'Expirada', tone: 'red' } : { label: 'Inactiva', tone: 'gray' }
  }

  const rowActions = (p: Promotion) => (
    <div className="flex items-center justify-end gap-1">
      <button
        onClick={() => handleEdit(p)}
        className="h-11 w-11 inline-flex items-center justify-center rounded-lg hover:bg-beige transition-colors text-warm-gray-500 hover:text-dark"
        aria-label={`Editar ${p.title_es}`}
      >
        <Edit className="h-4 w-4" />
      </button>
      <button
        onClick={() => handleDelete(p.id)}
        className="h-11 w-11 inline-flex items-center justify-center rounded-lg hover:bg-red-50 transition-colors text-warm-gray-500 hover:text-red-600"
        aria-label={`Eliminar ${p.title_es}`}
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  )

  const promoColumns: Array<AdminColumn<Promotion>> = [
    {
      key: 'name',
      header: 'Nombre',
      cellClassName: 'font-medium',
      render: p => (
        <>
          {p.title_es}
          {p.hidden === true && <span className="ml-2 text-xs font-normal text-warm-gray-500">· Solo por enlace</span>}
        </>
      ),
    },
    {
      key: 'price',
      header: 'Precio',
      cellClassName: 'text-gold-700 font-semibold tabular-nums',
      render: p => `$${p.price}`,
    },
    {
      key: 'original',
      header: 'Precio Original',
      cellClassName: 'text-warm-gray-500 tabular-nums',
      render: p => (p.original_price ? <span className="line-through">${p.original_price}</span> : '-'),
    },
    {
      key: 'services',
      header: 'Servicios',
      cellClassName: 'text-warm-gray-500 text-sm',
      render: p =>
        `${p.mindbody_service_ids?.length || 0} servicios${promoHasQuantities(p) ? ' · solo WhatsApp' : ''}`,
    },
    {
      key: 'valid',
      header: 'Válida hasta',
      cellClassName: 'text-warm-gray-500',
      render: p => p.valid_until,
    },
    {
      key: 'status',
      header: 'Estado',
      render: p => {
        const st = promoStatus(p)
        return <StatusPill tone={st.tone}>{st.label}</StatusPill>
      },
    },
    { key: 'actions', header: '', srHeader: 'Acciones', align: 'right', render: rowActions },
  ]

  const promoCard = (p: Promotion) => {
    const st = promoStatus(p)
    return (
      <>
        <div className="flex items-start justify-between gap-3">
          <p className="font-medium text-dark min-w-0">
            {p.title_es}
            {p.hidden === true && <span className="ml-2 text-xs font-normal text-warm-gray-500">· Solo por enlace</span>}
          </p>
          <StatusPill tone={st.tone}>{st.label}</StatusPill>
        </div>
        <p className="mt-1 text-2xl font-display font-semibold text-gold-700 tabular-nums">
          ${p.price}
          {p.original_price && (
            <span className="ml-2 text-sm font-body font-normal text-warm-gray-500 line-through">
              ${p.original_price}
            </span>
          )}
        </p>
        <dl className="mt-3 space-y-1">
          <CardField label="Servicios">
            {p.mindbody_service_ids?.length || 0}
            {promoHasQuantities(p) ? ' · solo WhatsApp' : ''}
          </CardField>
          <CardField label="Válida hasta">{p.valid_until || '—'}</CardField>
        </dl>
        <div className="mt-3">{rowActions(p)}</div>
      </>
    )
  }

  return (
    <div>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-display font-semibold text-dark">Promociones</h1>
          <p className="text-warm-gray-500 mt-1">Gestiona las promociones con servicios de Mindbody</p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={fetchPromotions}
            leftIcon={<RefreshCw className="h-4 w-4" />}
          >
            Actualizar
          </Button>
          <Button onClick={handleCreate} leftIcon={<Plus className="h-4 w-4" />}>
            Nueva Promoción
          </Button>
        </div>
      </div>

      {error && (
        <Card variant="default" padding="md" className="mb-6 border-red-200 bg-red-50">
          <p className="text-red-600">{error}</p>
        </Card>
      )}

      {/* Search Bar */}
      <Card variant="default" padding="md" className="mb-6">
        <div className="relative">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-warm-gray-500" />
          <input
            type="text"
            placeholder="Buscar promociones..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="input pl-12"
          />
        </div>
      </Card>

      <AdminTable
        rows={filteredPromotions}
        columns={promoColumns}
        rowKey={p => p.id}
        mobileCard={promoCard}
        empty="No se encontraron promociones"
      />

      {/* Create/Edit Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingPromotion ? 'Editar Promoción' : 'Nueva Promoción'}
        size="xl"
      >
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Mindbody Promo Code Lookup */}
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
            <button
              type="button"
              onClick={() => {
                setShowPromoLookup(!showPromoLookup)
                if (!showPromoLookup) {
                  // Focus the search input when opening
                  setTimeout(() => promoSearchRef.current?.focus(), 100)
                }
              }}
              className="flex items-center gap-2 text-blue-700 font-medium w-full"
            >
              <Tag className="w-4 h-4" />
              <span>Importar desde Mindbody</span>
              <span className="text-xs text-blue-500 ml-auto flex items-center gap-1">
                {showPromoLookup ? (
                  <>
                    <ChevronUp className="w-4 h-4" /> Ocultar
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-4 h-4" /> Mostrar
                  </>
                )}
              </span>
            </button>

            {showPromoLookup && (
              <div className="mt-4 space-y-3">
                <p className="text-sm text-blue-600">
                  Busca un código promocional de Mindbody para importar sus datos automáticamente.
                </p>

                {/* Search input with dropdown results */}
                <div className="relative">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-warm-gray-500" />
                    <input
                      ref={promoSearchRef}
                      type="text"
                      className="input pl-10 pr-10"
                      value={promoCodeSearch}
                      onChange={(e) => handlePromoSearchChange(e.target.value)}
                      onFocus={() => {
                        if (promoCodeResults.length > 0) {
                          setShowPromoResults(true)
                        }
                      }}
                      placeholder="Ej: 2026, Día de la Madre, Especial..."
                      autoComplete="off"
                    />
                    {isPromoCodeLoading && (
                      <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-blue-500 animate-spin" />
                    )}
                  </div>

                  {/* Results dropdown */}
                  {showPromoResults && (promoCodeResults.length > 0 || promoCodeError) && (
                    <div
                      ref={promoResultsRef}
                      className="absolute z-50 top-full left-0 right-0 mt-1 bg-white border border-blue-200 rounded-lg shadow-lg max-h-80 overflow-y-auto"
                    >
                      {promoCodeError && promoCodeResults.length === 0 ? (
                        <div className="p-4 text-center text-sm">
                          {promoCodeError.includes('API error') || promoCodeError.includes('404') || promoCodeError.includes('500') ? (
                            <div className="text-amber-600">
                              <p className="font-medium mb-1">La API de Mindbody no está disponible</p>
                              <p className="text-xs text-warm-gray-500">
                                Ingresa los datos de la promoción manualmente usando los campos abajo.
                              </p>
                            </div>
                          ) : (
                            <span className="text-warm-gray-500">{promoCodeError}</span>
                          )}
                        </div>
                      ) : (
                        promoCodeResults.map((pc) => (
                          <div
                            key={pc.Id}
                            className="p-3 border-b border-blue-100 last:border-b-0 hover:bg-blue-50 cursor-pointer transition-colors"
                            onClick={() => importPromoCode(pc)}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex-1 min-w-0">
                                <p className="font-medium text-dark truncate">{pc.Name}</p>
                                <p className="text-sm text-warm-gray-500">
                                  Código: <span className="font-mono bg-gray-100 px-1.5 py-0.5 rounded text-xs">{pc.Code}</span>
                                </p>
                              </div>
                              <div className="text-right flex-shrink-0">
                                <p className="font-semibold text-green-600">
                                  {(pc.Discount?.Type || pc.DiscountType) === 'Percent'
                                    ? `${pc.Discount?.Amount ?? pc.DiscountAmount}%`
                                    : `$${pc.Discount?.Amount ?? pc.DiscountAmount}`} OFF
                                </p>
                                <span className={cn(
                                  'text-xs px-2 py-0.5 rounded-full inline-block',
                                  pc.IsActive ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'
                                )}>
                                  {pc.IsActive ? 'Activo' : 'Inactivo'}
                                </span>
                              </div>
                            </div>

                            {pc.ApplicableItems && pc.ApplicableItems.length > 0 && (
                              <div className="mt-2 text-xs text-blue-600 line-clamp-2">
                                <span className="font-medium">Servicios:</span> {pc.ApplicableItems.map(i => i.Name).join(', ')}
                              </div>
                            )}

                            <div className="mt-2 flex items-center justify-between">
                              <span className="text-xs text-warm-gray-500">
                                {pc.ActivationDate.split('T')[0]} → {pc.ExpirationDate.split('T')[0]}
                              </span>
                              <span className="text-xs text-blue-600 flex items-center gap-1 font-medium">
                                <Download className="w-3 h-3" /> Seleccionar
                              </span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {promoCodeSearch.length > 0 && promoCodeSearch.length < 2 && (
                  <p className="text-xs text-warm-gray-500">Escribe al menos 2 caracteres para buscar</p>
                )}
              </div>
            )}
          </div>

          {/* Basic Info */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="label">Nombre (Español) *</label>
              <input
                type="text"
                className="input"
                value={formData.title_es}
                onChange={(e) => setFormData({ ...formData, title_es: e.target.value })}
                placeholder="Ej: Esencia de Paz"
                required
              />
            </div>
            <div>
              <label className="label">Nombre (Inglés)</label>
              <input
                type="text"
                className="input"
                value={formData.title_en}
                onChange={(e) => setFormData({ ...formData, title_en: e.target.value })}
                placeholder="Ej: Essence of Peace"
              />
            </div>
          </div>

          {/* Image Upload */}
          <div>
            <label className="label">Imagen de la Promoción</label>
            <p className="text-sm text-warm-gray-500 mb-2">
              Se mostrará en la página de promociones. Recomendado: imagen cuadrada, mínimo 400x400px.
            </p>

            <div className="flex items-start gap-4">
              {/* Image Preview */}
              <div className="w-32 h-32 flex-shrink-0 bg-beige-100 rounded-lg overflow-hidden relative border-2 border-dashed border-beige-300">
                {(imagePreview || formData.image_url) ? (
                  <>
                    <Image
                      src={imagePreview || formData.image_url || ''}
                      alt="Preview"
                      fill
                      className="object-cover"
                      unoptimized
                    />
                    {isUploadingImage && (
                      <div className="absolute inset-0 bg-dark/50 flex items-center justify-center">
                        <Loader2 className="w-6 h-6 text-white animate-spin" />
                      </div>
                    )}
                  </>
                ) : (
                  <div className="w-full h-full flex items-center justify-center">
                    <ImageIcon className="w-8 h-8 text-beige-400" />
                  </div>
                )}
              </div>

              {/* Upload Controls */}
              <div className="flex-1 space-y-2">
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleImageUpload}
                  className="hidden"
                  disabled={isUploadingImage}
                />

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                    disabled={isUploadingImage}
                    className={cn(
                      "flex items-center gap-2 px-4 py-2 rounded-lg border-2 border-dashed border-beige-300",
                      "text-warm-gray-500 hover:border-gold hover:text-gold transition-colors",
                      isUploadingImage && "opacity-50 cursor-not-allowed"
                    )}
                  >
                    <Upload className="w-4 h-4" />
                    <span className="text-sm font-medium">
                      {isUploadingImage ? 'Subiendo...' : formData.image_url ? 'Cambiar' : 'Subir imagen'}
                    </span>
                  </button>

                  {formData.image_url && !isUploadingImage && (
                    <button
                      type="button"
                      onClick={handleRemoveImage}
                      className="flex items-center gap-2 px-4 py-2 rounded-lg text-red-600 hover:bg-red-50 transition-colors"
                    >
                      <X className="w-4 h-4" />
                      <span className="text-sm font-medium">Quitar</span>
                    </button>
                  )}
                </div>

                {imageUploadError && (
                  <p className="text-sm text-red-600">{imageUploadError}</p>
                )}

                <p className="text-xs text-warm-gray-500">
                  Formatos: JPEG, PNG, WebP, GIF. Máximo 5MB.
                </p>
              </div>
            </div>
          </div>

          {/* Promo Code and Discount Info */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="label">Código Promocional</label>
              <input
                type="text"
                className="input font-mono"
                value={formData.promo_code}
                onChange={(e) => setFormData({ ...formData, promo_code: e.target.value })}
                placeholder="Ej: 26ene129"
              />
            </div>
            <div>
              <label className="label">Tipo de Descuento</label>
              <select
                className="input"
                value={formData.discount_type || ''}
                onChange={(e) => handleDiscountTypeChange(e.target.value as 'Percent' | 'Amount' | null || null)}
              >
                <option value="">Sin descuento</option>
                <option value="Percent">Porcentaje (%)</option>
                <option value="Amount">Monto fijo ($)</option>
              </select>
            </div>
            <div>
              <label className="label">
                {formData.discount_type === 'Percent' ? 'Porcentaje (%)' : 'Monto ($)'}
              </label>
              <input
                type="number"
                className="input"
                value={formData.discount_amount || ''}
                onChange={(e) => handleDiscountAmountChange(e.target.value ? parseFloat(e.target.value) : null)}
                placeholder={formData.discount_type === 'Percent' ? 'Ej: 15' : 'Ej: 20'}
                min="0"
                step={formData.discount_type === 'Percent' ? '0.01' : '0.01'}
              />
            </div>
          </div>

          {/* Service Selection */}
          <div>
            <label className="label">Servicios de Mindbody *</label>
            <p className="text-sm text-warm-gray-500 mb-2">
              Selecciona los servicios que incluye esta promoción
            </p>

            {/* Selected services summary */}
            {formData.mindbody_service_ids.length > 0 && (
              <div className="mb-3 p-3 bg-gold/10 rounded-lg">
                <div className="flex flex-wrap gap-2 mb-2">
                  {collapseServiceIds(formData.mindbody_service_ids).map(({ id, qty }) => {
                    const service = mindbodyServices.find(s => s.Id === id)
                    return service ? (
                      <span
                        key={id}
                        className="inline-flex items-center gap-1 pl-3 pr-1 py-1 bg-gold/20 text-dark text-sm rounded-full"
                      >
                        <span className="mr-1">{service.Name}</span>
                        {/* Quantity: more than one of the same treatment (e.g. a promotion for two) */}
                        <button
                          type="button"
                          onClick={() => changeQuantity(id, current => current - 1)}
                          className="h-7 w-7 inline-flex items-center justify-center rounded-full bg-white/70 hover:bg-white transition-colors"
                          aria-label={`Quitar uno de ${service.Name}`}
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="min-w-5 text-center font-semibold tabular-nums" aria-live="polite">
                          {qty}
                        </span>
                        <button
                          type="button"
                          onClick={() => changeQuantity(id, current => current + 1)}
                          disabled={qty >= MAX_PROMO_QTY}
                          className="h-7 w-7 inline-flex items-center justify-center rounded-full bg-white/70 hover:bg-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                          aria-label={`Agregar otro ${service.Name}`}
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => changeQuantity(id, () => 0)}
                          className="h-7 w-7 inline-flex items-center justify-center rounded-full hover:text-red-600"
                          aria-label={`Quitar ${service.Name}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ) : null
                  })}
                </div>
                <div className="text-sm text-dark">
                  <span className="font-medium">Precio original: </span>
                  <span className="line-through">${formData.original_price}</span>
                  {' | '}
                  <span className="font-medium">Duración: </span>
                  {formData.duration_minutes} min
                  {promoHasQuantities(formData) && (
                    <span className="text-warm-gray-500"> (cada tratamiento cuenta una vez: se atienden al mismo tiempo)</span>
                  )}
                </div>
                {promoHasQuantities(formData) && (
                  <p className="mt-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    Esta promoción incluye más de uno del mismo tratamiento: se mostrará en la página,
                    pero no se podrá reservar en línea. El botón llevará al cliente a WhatsApp.
                  </p>
                )}
              </div>
            )}

            {/* Service search */}
            <div className="relative mb-2">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-warm-gray-500" />
              <input
                type="text"
                className="input pl-9 py-2 text-sm"
                value={serviceSearch}
                onChange={(e) => setServiceSearch(e.target.value)}
                placeholder="Buscar servicios..."
              />
            </div>

            {/* Service list */}
            <div className="max-h-48 overflow-y-auto border border-beige-200 rounded-lg">
              {isServicesLoading ? (
                <div className="p-4 text-center text-warm-gray-500">
                  <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2" />
                  Cargando servicios...
                </div>
              ) : filteredServices.length === 0 ? (
                <div className="p-4 text-center text-warm-gray-500">
                  No se encontraron servicios
                </div>
              ) : (
                filteredServices.map(service => {
                  const selectedQty = formData.mindbody_service_ids.filter(id => id === service.Id).length
                  const isSelected = selectedQty > 0
                  return (
                    <button
                      key={service.Id}
                      type="button"
                      onClick={() => toggleService(service.Id)}
                      className={cn(
                        "w-full p-3 text-left flex items-center justify-between hover:bg-beige-50 transition-colors border-b border-beige-100 last:border-b-0",
                        isSelected && "bg-gold/10"
                      )}
                    >
                      <div>
                        <p className="font-medium text-dark text-sm">{service.Name}</p>
                        <p className="text-xs text-warm-gray-500">
                          {service.Category} | ${service.Price} | {service.Duration} min
                        </p>
                      </div>
                      {isSelected && (
                        <span className="flex items-center gap-1 text-gold flex-shrink-0">
                          {selectedQty > 1 && (
                            <span className="text-sm font-semibold tabular-nums">×{selectedQty}</span>
                          )}
                          <Check className="w-5 h-5" />
                        </span>
                      )}
                    </button>
                  )
                })
              )}
            </div>
          </div>

          {/* Price Calculation Display */}
          {formData.mindbody_service_ids.length > 0 && formData.discount_type && formData.discount_amount !== null && (
            <div className="bg-green-50 border border-green-200 rounded-lg p-4">
              <h4 className="font-medium text-dark mb-3">Cálculo del Precio</h4>
              <div className="space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-warm-gray-500">Subtotal (servicios):</span>
                  <span className="font-medium">${formData.original_price?.toFixed(2) || '0.00'}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-warm-gray-500">
                    Descuento ({formData.discount_type === 'Percent' ? `${formData.discount_amount}%` : `$${formData.discount_amount}`}):
                  </span>
                  <span className="font-medium text-red-600">
                    -${formData.discount_type === 'Percent'
                      ? ((formData.original_price || 0) * formData.discount_amount / 100).toFixed(2)
                      : formData.discount_amount.toFixed(2)
                    }
                  </span>
                </div>
                <div className="border-t border-green-300 pt-2 flex justify-between">
                  <span className="font-semibold text-dark">
                    {formData.manual_price ? 'Precio calculado (referencia):' : 'Precio Promocional:'}
                  </span>
                  <span className={`font-bold text-lg ${formData.manual_price ? 'text-warm-gray-500 line-through' : 'text-green-700'}`}>
                    ${calculatePromoPrice(formData.original_price || 0, formData.discount_type, formData.discount_amount).toFixed(2)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Manual Price Override */}
          {formData.mindbody_service_ids.length > 0 && (
            <div className={`rounded-lg p-4 border ${formData.manual_price ? 'bg-gold/10 border-gold/40' : 'bg-beige-50 border-beige-200'}`}>
              <div className="flex items-center gap-2 mb-2">
                <input
                  type="checkbox"
                  id="manual_price"
                  checked={formData.manual_price}
                  onChange={(e) => {
                    const manual = e.target.checked
                    setFormData(prev => ({
                      ...prev,
                      manual_price: manual,
                      // Turning override off restores the calculated price
                      price: manual
                        ? prev.price
                        : Math.round(calculatePromoPrice(prev.original_price || 0, prev.discount_type, prev.discount_amount) * 100) / 100,
                    }))
                  }}
                />
                <label htmlFor="manual_price" className="text-sm font-medium text-dark">
                  Fijar precio manualmente
                </label>
              </div>
              <div className="flex items-center gap-3">
                <div className="relative w-40">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-warm-gray-500 text-sm">$</span>
                  <input
                    type="number"
                    className={`input pl-7 ${formData.manual_price ? '' : 'bg-beige-100 text-warm-gray-500'}`}
                    value={formData.price}
                    onChange={(e) => setFormData(prev => ({ ...prev, price: e.target.value ? parseFloat(e.target.value) : 0 }))}
                    readOnly={!formData.manual_price}
                    min="0"
                    step="0.01"
                  />
                </div>
                <p className="text-xs text-warm-gray-500">
                  {formData.manual_price
                    ? 'Este precio se usará tal cual — no se recalcula al cambiar servicios o descuento.'
                    : 'Precio calculado automáticamente (subtotal − descuento). Marca la casilla para fijarlo a mano.'}
                </p>
              </div>
            </div>
          )}

          {/* Duration Display */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">Duración Total (min)</label>
              <input
                type="number"
                className="input bg-beige-50"
                value={formData.duration_minutes}
                readOnly
                placeholder="Auto-calculado"
              />
              <p className="text-xs text-warm-gray-500 mt-1">
                {promoHasQuantities(formData)
                  ? 'Cada tratamiento cuenta una vez: se atienden al mismo tiempo.'
                  : 'Calculado automáticamente desde servicios'}
              </p>
            </div>
          </div>

          {/* Dates */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">Válida desde *</label>
              <input
                type="date"
                className="input"
                value={formData.valid_from}
                onChange={(e) => setFormData({ ...formData, valid_from: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="label">Válida hasta *</label>
              <input
                type="date"
                className="input"
                value={formData.valid_until}
                onChange={(e) => setFormData({ ...formData, valid_until: e.target.value })}
                required
              />
            </div>
          </div>

          {/* Descriptions */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="label">Descripción (Español)</label>
              <textarea
                className="input"
                rows={2}
                value={formData.description_es}
                onChange={(e) => setFormData({ ...formData, description_es: e.target.value })}
                placeholder="Descripción de la promoción..."
              />
            </div>
            <div>
              <label className="label">Descripción (Inglés)</label>
              <textarea
                className="input"
                rows={2}
                value={formData.description_en}
                onChange={(e) => setFormData({ ...formData, description_en: e.target.value })}
                placeholder="Promotion description..."
              />
            </div>
          </div>

          {/* Active checkbox */}
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="is_active"
              checked={formData.is_active}
              onChange={(e) => setFormData({ ...formData, is_active: e.target.checked })}
            />
            <label htmlFor="is_active" className="text-sm text-dark">
              Promoción activa
            </label>
          </div>

          {/* Link-only */}
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="hidden"
              checked={formData.hidden}
              onChange={(e) => setFormData({ ...formData, hidden: e.target.checked })}
            />
            <label htmlFor="hidden" className="text-sm text-dark">
              Solo por enlace (no aparece en la web)
            </label>
          </div>

          {/* Allowed days */}
          <fieldset>
            <legend className="label">Días permitidos</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {WEEKDAY_BOXES.map(({ day, label }) => (
                <label key={day} className="flex items-center gap-1.5 text-sm text-dark">
                  <input
                    type="checkbox"
                    checked={formData.weekdays.includes(day)}
                    onChange={(e) =>
                      setFormData(prev => ({
                        ...prev,
                        weekdays: e.target.checked
                          ? [...prev.weekdays.filter(d => d !== day), day]
                          : prev.weekdays.filter(d => d !== day),
                      }))
                    }
                  />
                  {label}
                </label>
              ))}
            </div>
            <p className="text-xs text-warm-gray-500 mt-1">Ninguno marcado: cualquier día.</p>
          </fieldset>

          {/* Actions */}
          <div className="flex justify-end gap-3 pt-4 border-t border-beige-200">
            <Button type="button" variant="ghost" onClick={() => setIsModalOpen(false)}>
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={isSaving || formData.mindbody_service_ids.length === 0}
              leftIcon={isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : undefined}
            >
              {isSaving ? 'Guardando...' : editingPromotion ? 'Guardar Cambios' : 'Crear Promoción'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
