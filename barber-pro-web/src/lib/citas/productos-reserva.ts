export interface ProductoReservaItem {
  id: string
  producto_id?: string
  nombre: string
  cantidad: number
  precio_unitario: number
  subtotal: number
}

/**
 * Extrae la lista normalizada de productos pedidos en una cita, leyendo primero
 * el campo JSONB `productos_adicionales` y usando las notas `[Productos Reserva]: ...` como respaldo.
 */
export function extractProductosReserva(
  productosAdicionales: unknown,
  notas?: string | null
): ProductoReservaItem[] {
  if (Array.isArray(productosAdicionales) && productosAdicionales.length > 0) {
    const normalized: ProductoReservaItem[] = []
    productosAdicionales.forEach((raw: any, index: number) => {
      if (!raw || typeof raw !== 'object') return
      const cantidad = Math.max(1, Number(raw.cantidad) || 1)
      const precioUnit = Number(raw.precio_unitario ?? raw.precio ?? raw.precio_venta ?? 0)
      const subtotal = Number(raw.subtotal ?? precioUnit * cantidad)
      const nombre = String(raw.nombre || raw.producto_nombre || 'Producto').trim()
      if (!nombre) return
      normalized.push({
        id: String(raw.id || raw.producto_id || `prod-${index}`),
        producto_id: raw.producto_id ? String(raw.producto_id) : (raw.id ? String(raw.id) : undefined),
        nombre,
        cantidad,
        precio_unitario: precioUnit,
        subtotal
      })
    })
    if (normalized.length > 0) return normalized
  }

  const notasStr = String(notas || '')
  const match = notasStr.match(/\[Productos Reserva\]:\s*([^\n\r]+)/i)
  if (match && match[1]) {
    const parts = match[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)

    const parsed: ProductoReservaItem[] = []
    parts.forEach((part, idx) => {
      const m = part.match(/^(\d+)x\s+(.+?)(?:\s*\(Bs\s*(\d+(?:\.\d+)?)\))?$/i)
      if (m) {
        const cantidad = Math.max(1, parseInt(m[1], 10) || 1)
        const nombre = m[2].trim()
        const subtotal = m[3] ? parseFloat(m[3]) : 0
        parsed.push({
          id: `nota-prod-${idx}`,
          nombre,
          cantidad,
          precio_unitario: cantidad > 0 ? Math.round((subtotal / cantidad) * 100) / 100 : subtotal,
          subtotal
        })
      } else {
        parsed.push({
          id: `nota-prod-${idx}`,
          nombre: part,
          cantidad: 1,
          precio_unitario: 0,
          subtotal: 0
        })
      }
    })
    if (parsed.length > 0) return parsed
  }

  return []
}

export function formatProductosResumen(items: ProductoReservaItem[]): string {
  if (!items || items.length === 0) return ''
  return items.map((item) => `${item.cantidad}x ${item.nombre}`).join(', ')
}
