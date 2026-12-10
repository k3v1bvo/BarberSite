import { getBoliviaDateString } from '@/lib/asistencia/helpers'

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/

/**
 * Convierte cualquier timestamp ISO o fecha YYYY-MM-DD al día calendario en Bolivia (UTC-04:00).
 * Evita errores de doble conteo cuando una cita nocturna en Bolivia cruza la medianoche UTC.
 */
export function getBoliviaDateKeyFromTimestamp(fechaHora?: string | null): string {
  const raw = (fechaHora || '').trim()
  if (!raw) return getBoliviaDateString()
  if (DATE_ONLY_REGEX.test(raw)) return raw

  const parsed = new Date(raw)
  if (!Number.isNaN(parsed.getTime())) {
    return getBoliviaDateString(parsed)
  }

  return raw.slice(0, 10) || getBoliviaDateString()
}

export function getBoliviaDayIsoRange(fechaBoliviaStr: string): {
  startIso: string
  endIso: string
} {
  return {
    startIso: `${fechaBoliviaStr}T00:00:00-04:00`,
    endIso: `${fechaBoliviaStr}T23:59:59.999-04:00`,
  }
}

export function debeSumarVisitaLealtad(params: {
  tieneServicio: boolean
  yaAtendidoEseDia: boolean
}): boolean {
  return Boolean(params.tieneServicio) && !params.yaAtendidoEseDia
}

/**
 * Regla de negocio de lealtad:
 * - Un cliente suma MÁXIMO 1 visita por día calendario en Bolivia,
 *   sin importar si se realiza 2 o 3 servicios el mismo día.
 * - Las metas/recompensas de lealtad otorgan servicios/descuentos por visitas acumuladas.
 */
export async function yaTieneVisitaRegistradaEnDia(
  db: any,
  opts: {
    clienteId: string
    fechaBoliviaStr: string
    excludeCitaId?: string | null
    ultimaVisita?: string | null
  }
): Promise<boolean> {
  const { clienteId, fechaBoliviaStr, excludeCitaId, ultimaVisita } = opts
  if (!clienteId || !fechaBoliviaStr) return false

  let effectiveUltimaVisita = ultimaVisita
  if (effectiveUltimaVisita === undefined) {
    try {
      const { data: cliRow } = await db
        .from('clientes')
        .select('ultima_visita')
        .eq('id', clienteId)
        .maybeSingle()
      effectiveUltimaVisita = cliRow?.ultima_visita ?? null
    } catch {
      effectiveUltimaVisita = null
    }
  }

  if (effectiveUltimaVisita && String(effectiveUltimaVisita).slice(0, 10) === fechaBoliviaStr) {
    return true
  }

  const { startIso, endIso } = getBoliviaDayIsoRange(fechaBoliviaStr)
  let query = db
    .from('citas')
    .select('id')
    .eq('cliente_id', clienteId)
    .eq('estado', 'completado')
    .not('servicio_id', 'is', null)
    .gte('fecha_hora', startIso)
    .lte('fecha_hora', endIso)
    .limit(1)

  if (excludeCitaId) {
    query = query.neq('id', excludeCitaId)
  }

  const { data: otrasHoy } = await query
  return (otrasHoy || []).length > 0
}
