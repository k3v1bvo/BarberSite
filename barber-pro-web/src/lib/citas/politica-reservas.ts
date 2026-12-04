export interface PoliticaAnticiposConfig {
  activo: boolean
  porcentaje_anticipo: number
  permitir_pago_total: boolean
  permitir_sin_adelanto: boolean
  tolerancia_minutos: number
  tolerancia_adelanto_min: number
  tolerancia_total_min: number
  costo_reprogramacion_bs: number
  reprogramacion_gratis_total: boolean
  excluir_martes_2x1: boolean
  mensaje_cliente: string
}

export const DEFAULT_POLITICA_ANTICIPOS: PoliticaAnticiposConfig = {
  activo: true,
  porcentaje_anticipo: 50,
  permitir_pago_total: true,
  permitir_sin_adelanto: false,
  tolerancia_minutos: 10,
  tolerancia_adelanto_min: 5,
  tolerancia_total_min: 10,
  costo_reprogramacion_bs: 5,
  reprogramacion_gratis_total: true,
  excluir_martes_2x1: true,
  mensaje_cliente:
    'Todas las reservas requieren abono previo por QR: con adelanto del 50% te esperamos 5 min (reprogramación Bs 5 extra); con pago total 100% te esperamos 10 min y tu 1ra reprogramación es gratis.'
}

export function normalizePoliticaAnticipos(raw: unknown): PoliticaAnticiposConfig {
  let obj: Record<string, any> = {}
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') obj = parsed
    } catch {
      obj = {}
    }
  } else if (raw && typeof raw === 'object') {
    obj = raw as Record<string, any>
  }

  const porcentaje = Math.min(100, Math.max(1, Number(obj.porcentaje_anticipo) || DEFAULT_POLITICA_ANTICIPOS.porcentaje_anticipo))
  const tolAdelanto = Math.max(0, Number(obj.tolerancia_adelanto_min ?? DEFAULT_POLITICA_ANTICIPOS.tolerancia_adelanto_min))
  const tolTotal = Math.max(0, Number(obj.tolerancia_total_min ?? DEFAULT_POLITICA_ANTICIPOS.tolerancia_total_min))
  const costoReprog = Math.max(0, Number(obj.costo_reprogramacion_bs ?? DEFAULT_POLITICA_ANTICIPOS.costo_reprogramacion_bs))

  return {
    activo: obj.activo !== undefined ? Boolean(obj.activo) : DEFAULT_POLITICA_ANTICIPOS.activo,
    porcentaje_anticipo: porcentaje,
    permitir_pago_total: obj.permitir_pago_total !== undefined ? Boolean(obj.permitir_pago_total) : true,
    permitir_sin_adelanto: obj.permitir_sin_adelanto !== undefined ? Boolean(obj.permitir_sin_adelanto) : false,
    tolerancia_minutos: Math.max(0, Number(obj.tolerancia_minutos ?? tolTotal)),
    tolerancia_adelanto_min: Number.isFinite(tolAdelanto) ? tolAdelanto : 5,
    tolerancia_total_min: Number.isFinite(tolTotal) ? tolTotal : 10,
    costo_reprogramacion_bs: Number.isFinite(costoReprog) ? costoReprog : 5,
    reprogramacion_gratis_total: obj.reprogramacion_gratis_total !== undefined ? Boolean(obj.reprogramacion_gratis_total) : true,
    excluir_martes_2x1: obj.excluir_martes_2x1 !== undefined ? Boolean(obj.excluir_martes_2x1) : true,
    mensaje_cliente:
      typeof obj.mensaje_cliente === 'string' && obj.mensaje_cliente.trim().length > 0
        ? obj.mensaje_cliente
        : DEFAULT_POLITICA_ANTICIPOS.mensaje_cliente
  }
}

export interface ReprogramacionesParsed {
  count: number
  solicitadaCosto: number | null
  comprobanteReprogUrl: string | null
}

export function parseReprogramacionesInfo(notas?: string | null): ReprogramacionesParsed {
  const str = String(notas || '')
  const countMatch = str.match(/\[Reprogramaciones\]:\s*(\d+)/i)
  const costoMatch = str.match(/\[ReprogSolicitadaCosto\]:\s*(\d+(?:\.\d+)?)/i)
  const compMatch = str.match(/\[ComprobanteReprog\]:\s*([^\s\n\r]+)/i)

  return {
    count: countMatch ? parseInt(countMatch[1], 10) : 0,
    solicitadaCosto: costoMatch ? parseFloat(costoMatch[1]) : null,
    comprobanteReprogUrl: compMatch ? compMatch[1].trim() : null
  }
}

export function upsertNotaTag(notas: string | null | undefined, tagName: string, value: string): string {
  const cleanLines = String(notas || '')
    .split(/\r?\n/)
    .filter((line) => !line.trim().toLowerCase().startsWith(`[${tagName.toLowerCase()}]:`))
    .filter((line, idx, arr) => !(line.trim() === '' && idx === arr.length - 1))

  cleanLines.push(`[${tagName}]: ${value}`)
  return cleanLines.filter(Boolean).join('\n')
}

export function removeNotaTag(notas: string | null | undefined, tagName: string): string {
  return String(notas || '')
    .split(/\r?\n/)
    .filter((line) => !line.trim().toLowerCase().startsWith(`[${tagName.toLowerCase()}]:`))
    .filter((line) => line.trim() !== '')
    .join('\n')
}

export type ModalidadPagoCita = 'total' | 'adelanto' | 'sin_adelanto' | 'gratis'

export interface EvaluacionReglaCita {
  modalidadPago: ModalidadPagoCita
  toleranciaMinutos: number
  reprogramacionesCount: number
  costoProximaReprogramacion: number
  esPrimeraReprogramacionGratis: boolean
  labelModalidad: string
  mensajeTolerancia: string
  mensajeReprogramacion: string
}

export function evaluarReglaCita(
  cita: {
    precio?: number | null
    anticipo_monto?: number | null
    anticipo_pagado?: number | null
    notas?: string | null
    reprogramacion_estado?: string | null
    tipo_reserva?: string | null
  },
  rawConfig?: unknown
): EvaluacionReglaCita {
  const cfg = normalizePoliticaAnticipos(rawConfig)
  const precioNum = Number(cita?.precio || 0)
  const anticipoNum = Number(cita?.anticipo_monto ?? cita?.anticipo_pagado ?? 0)
  const notasStr = String(cita?.notas || '')

  let modalidadPago: ModalidadPagoCita = 'sin_adelanto'
  if (precioNum <= 0) {
    modalidadPago = 'gratis'
  } else if (
    cita?.tipo_reserva === 'pago_total' ||
    anticipoNum >= precioNum ||
    /Pago Completo/i.test(notasStr)
  ) {
    modalidadPago = 'total'
  } else if (
    cita?.tipo_reserva === 'adelanto_20' ||
    anticipoNum > 0 ||
    /Adelanto del/i.test(notasStr)
  ) {
    modalidadPago = 'adelanto'
  }

  const parsed = parseReprogramacionesInfo(notasStr)
  const reprogramacionesCount =
    parsed.count === 0 && cita?.reprogramacion_estado === 'aceptada' ? 1 : parsed.count

  const toleranciaMinutos =
    modalidadPago === 'total' || modalidadPago === 'gratis'
      ? cfg.tolerancia_total_min
      : cfg.tolerancia_adelanto_min

  let costoProximaReprogramacion = cfg.costo_reprogramacion_bs
  let esPrimeraReprogramacionGratis = false

  if (modalidadPago === 'gratis') {
    costoProximaReprogramacion = 0
    esPrimeraReprogramacionGratis = true
  } else if (modalidadPago === 'total') {
    if (cfg.reprogramacion_gratis_total && reprogramacionesCount === 0) {
      costoProximaReprogramacion = 0
      esPrimeraReprogramacionGratis = true
    } else {
      costoProximaReprogramacion = cfg.costo_reprogramacion_bs
    }
  } else {
    // Pago 50% (adelanto) o sin adelanto: reprogramar cuesta Bs 5 sí o sí
    costoProximaReprogramacion = cfg.costo_reprogramacion_bs
  }

  const labelModalidad =
    modalidadPago === 'total'
      ? 'Pago Total 100%'
      : modalidadPago === 'adelanto'
        ? `Adelanto ${cfg.porcentaje_anticipo}%`
        : modalidadPago === 'gratis'
          ? 'Servicio Gratuito'
          : 'Pago en Local'

  const mensajeTolerancia = `Tiempo máximo de espera: ${toleranciaMinutos} minutos desde tu hora reservada.`

  const mensajeReprogramacion =
    modalidadPago === 'gratis'
      ? 'Reprogramación sin costo.'
      : modalidadPago === 'total'
        ? costoProximaReprogramacion === 0
          ? `Tu 1ra reprogramación es GRATIS (después aplica costo de Bs ${cfg.costo_reprogramacion_bs}).`
          : `Ya usaste tu 1ra reprogramación gratis. Este cambio tiene un costo de Bs ${costoProximaReprogramacion}.`
        : `Con adelanto del ${cfg.porcentaje_anticipo}%, cualquier reprogramación tiene un costo extra de Bs ${costoProximaReprogramacion}.`

  return {
    modalidadPago,
    toleranciaMinutos,
    reprogramacionesCount,
    costoProximaReprogramacion,
    esPrimeraReprogramacionGratis,
    labelModalidad,
    mensajeTolerancia,
    mensajeReprogramacion
  }
}
