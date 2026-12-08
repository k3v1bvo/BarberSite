'use client'

import React, { useState } from 'react'
import {
  X, Calendar, Clock, Scissors, User, MapPin,
  Share2, MessageSquare, CheckCircle, AlertCircle,
  ExternalLink, Sparkles, Printer, ShieldCheck, Copy, Receipt
} from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { formatCurrency, cn, toTitleCase } from '@/lib/utils'
import { useToast } from '@/components/ui/Toast'
import { evaluarReglaCita } from '@/lib/citas/politica-reservas'
import { extractProductosReserva } from '@/lib/citas/productos-reserva'

export interface CitaPaseDigital {
  id: string
  fecha_hora: string
  precio: number
  estado: string
  notas?: string | null
  productos_adicionales?: any[] | null
  anticipo_pagado?: number | null
  anticipo_monto?: number | null
  reprogramacion_estado?: string | null
  tipo_reserva?: string | null
  servicio_id?: string
  barbero_id?: string
  servicios?: {
    nombre: string
    duracion_minutos?: number
    precio?: number
    categoria?: string
  } | null
  profiles?: {
    full_name: string
    phone?: string | null
    avatar_url?: string | null
  } | null
}

interface ModalPaseDigitalCitaProps {
  cita: CitaPaseDigital | null
  clienteNombre: string
  clienteCi?: string | null
  onClose: () => void
  onReprogramar?: (citaId: string) => void
  onCancelar?: (citaId: string) => void
}

export function ModalPaseDigitalCita({
  cita,
  clienteNombre,
  clienteCi,
  onClose,
  onReprogramar,
  onCancelar,
}: ModalPaseDigitalCitaProps) {
  const { success } = useToast()
  const [copiado, setCopiado] = useState(false)

  if (!cita) return null

  const fechaObj = new Date(cita.fecha_hora)
  const esFechaValida = !isNaN(fechaObj.getTime())
  
  const fechaFormateada = esFechaValida
    ? fechaObj.toLocaleDateString('es-BO', {
        timeZone: 'America/La_Paz',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : 'Fecha no disponible'

  const horaFormateada = esFechaValida
    ? fechaObj.toLocaleTimeString('es-BO', {
        timeZone: 'America/La_Paz',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : 'Hora no disponible'

  // Generar link de Google Calendar
  const getGoogleCalendarUrl = () => {
    if (!esFechaValida) return '#'
    const startIso = fechaObj.toISOString().replace(/-|:|\.\d\d\d/g, '')
    const endObj = new Date(fechaObj.getTime() + (cita.servicios?.duracion_minutos || 45) * 60000)
    const endIso = endObj.toISOString().replace(/-|:|\.\d\d\d/g, '')
    
    const title = encodeURIComponent(`Corte en BarberSite - ${cita.servicios?.nombre || 'Servicio'}`)
    const details = encodeURIComponent(`Cita con ${cita.profiles?.full_name || 'Barbero'}. Comprobante: #${cita.id.slice(0, 8)}`)
    const location = encodeURIComponent('BarberSite')
    
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${startIso}/${endIso}&details=${details}&location=${location}`
  }

  // Generar mensaje de WhatsApp
  const getWhatsappUrl = () => {
    const telefono = cita.profiles?.phone ? cita.profiles.phone.replace(/\D/g, '') : ''
    const msg = encodeURIComponent(
      `Hola! Soy ${clienteNombre}, tengo mi cita agendada en BarberSite para el servicio de *${cita.servicios?.nombre || 'Corte'}* el día *${fechaFormateada}* a las *${horaFormateada}*. (Comprobante: #${cita.id.slice(0, 8)})`
    )
    if (telefono) {
      return `https://wa.me/${telefono.startsWith('591') ? telefono : `591${telefono}`}?text=${msg}`
    }
    return `https://wa.me/?text=${msg}`
  }

  const handleCopiarDetalles = async () => {
    const shareText = `✂️ Mi Cita en BarberSite:\n• Servicio: ${cita.servicios?.nombre || 'Corte'}\n• Fecha: ${fechaFormateada}\n• Hora: ${horaFormateada} hrs\n• Especialista: ${cita.profiles?.full_name || 'Barbero'}\n• Titular: ${clienteNombre}\n• Comprobante: #${cita.id.slice(0, 8).toUpperCase()}`
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareText)
        setCopiado(true)
        success('Detalles de tu cita copiados al portapapeles 📋')
        setTimeout(() => setCopiado(false), 2500)
      }
    } catch {
      // Fallback
    }
  }

  const anticipoEfectivo = Number(cita.anticipo_pagado ?? cita.anticipo_monto ?? 0)
  const saldoPendiente = (cita.precio || 0) - anticipoEfectivo
  const reglaCita = evaluarReglaCita({
    precio: cita.precio,
    anticipo_monto: anticipoEfectivo,
    notas: cita.notas,
    reprogramacion_estado: cita.reprogramacion_estado,
    tipo_reserva: cita.tipo_reserva
  })
  const productosReserva = extractProductosReserva(cita.productos_adicionales, cita.notas)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/85 backdrop-blur-md overflow-y-auto animate-in fade-in duration-200">
      <div className="relative w-full max-w-lg bg-zinc-950 border border-amber-500/30 rounded-[2.5rem] shadow-[0_0_50px_rgba(245,158,11,0.15)] overflow-hidden my-auto max-h-[95vh] flex flex-col">
        
        {/* Header Oficial */}
        <div className="relative bg-gradient-to-r from-amber-600 via-amber-500 to-orange-500 p-5 sm:p-6 text-black flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-black/20 backdrop-blur-md flex items-center justify-center font-black">
              <Receipt size={20} className="text-black" />
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.25em] text-black/70 leading-none">BARBERSITE</p>
              <h2 className="text-lg sm:text-xl font-black uppercase tracking-tight text-black mt-0.5">Comprobante de Reserva</h2>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-black/20 hover:bg-black/40 text-black flex items-center justify-center transition"
          >
            <X size={18} />
          </button>
        </div>

        {/* Contenido Scrollable */}
        <div className="p-5 sm:p-7 overflow-y-auto space-y-6 flex-1">
          
          {/* Tarjeta Tipo Ticket de Reserva */}
          <div className="relative bg-zinc-900 border border-zinc-800 rounded-3xl p-6 overflow-hidden shadow-2xl">
            {/* Perforación lateral decorativa */}
            <div className="absolute top-1/2 -left-3 -translate-y-1/2 w-6 h-6 rounded-full bg-zinc-950 border-r border-zinc-800" />
            <div className="absolute top-1/2 -right-3 -translate-y-1/2 w-6 h-6 rounded-full bg-zinc-950 border-l border-zinc-800" />
            
            {/* Estado y N° de Comprobante */}
            <div className="flex items-center justify-between gap-2 border-b border-white/5 pb-4">
              <div>
                <span className="text-[9px] font-black uppercase tracking-widest text-zinc-500 block mb-0.5">N° Comprobante</span>
                <span className="font-mono text-xs font-bold text-amber-400">#{cita.id.slice(0, 8).toUpperCase()}</span>
              </div>
              <Badge
                variant={
                  cita.estado === 'confirmado' ? 'success' :
                  cita.estado === 'completado' ? 'success' :
                  cita.estado === 'en_proceso' ? 'warning' :
                  cita.estado === 'cancelado' ? 'danger' : 'warning'
                }
                className="text-[10px] uppercase font-black px-3 py-1"
              >
                {cita.estado}
              </Badge>
            </div>

            {/* Servicio Principal */}
            <div className="py-4 border-b border-white/5">
              <span className="text-[10px] font-black uppercase tracking-widest text-zinc-500 block mb-1">Servicio Solicitado</span>
              <h3 className="text-xl font-black text-white leading-tight flex items-center gap-2">
                <span>✂️</span>
                <span>{cita.servicios?.nombre || 'Corte / Arreglo'}</span>
              </h3>
              {cita.servicios?.duracion_minutos && (
                <p className="text-xs text-zinc-400 mt-1 flex items-center gap-1.5 font-medium">
                  <Clock size={13} className="text-amber-500" />
                  Duración aproximada: <strong className="text-white">{cita.servicios.duracion_minutos} minutos</strong>
                </p>
              )}
              {productosReserva.length > 0 && (
                <div className="mt-3 p-3 rounded-xl bg-violet-500/10 border border-violet-500/25 space-y-1">
                  <span className="text-[9px] font-black uppercase tracking-widest text-violet-400 block">
                    🛍️ Productos Incluidos en tu Reserva
                  </span>
                  {productosReserva.map((prod) => (
                    <div key={prod.id} className="flex justify-between items-center text-xs text-zinc-200">
                      <span><strong className="text-violet-300">{prod.cantidad}x</strong> {prod.nombre}</span>
                      {prod.subtotal > 0 && (
                        <span className="font-bold text-violet-300">{formatCurrency(prod.subtotal)}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Fecha, Hora y Barbero */}
            <div className="grid grid-cols-2 gap-4 py-4 border-b border-white/5">
              <div>
                <span className="text-[9px] font-black uppercase tracking-widest text-zinc-500 block mb-1">Fecha & Hora</span>
                <p className="text-sm font-black text-white capitalize">{fechaFormateada}</p>
                <p className="text-amber-400 font-black text-base mt-0.5">{horaFormateada} hrs</p>
              </div>
              <div>
                <span className="text-[9px] font-black uppercase tracking-widest text-zinc-500 block mb-1">Barbero Especialista</span>
                <p className="text-sm font-black text-white flex items-center gap-1.5">
                  <User size={14} className="text-amber-500 shrink-0" />
                  <span>{cita.profiles?.full_name ? toTitleCase(cita.profiles.full_name) : 'Cualquier Barbero'}</span>
                </p>
                <span className="text-[10px] text-zinc-500 uppercase font-bold">BarberSite Specialist</span>
              </div>
            </div>

            {/* Titular de la Cita */}
            <div className="py-4 border-b border-white/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="text-[9px] font-black uppercase tracking-widest text-zinc-500 block mb-0.5">Titular de la Reserva</span>
                <p className="text-base font-black text-white">{clienteNombre}</p>
                {clienteCi && (
                  <p className="text-xs font-mono text-zinc-400 font-bold mt-0.5">CI: {clienteCi}</p>
                )}
              </div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-bold self-start sm:self-auto">
                <ShieldCheck size={14} />
                <span>Horario Bloqueado en Agenda</span>
              </div>
            </div>

            {/* Instrucciones Claras de Atención y Reglas */}
            <div className="py-4 bg-zinc-950/70 border border-zinc-800/80 rounded-2xl p-4 my-2">
              <p className="text-xs font-black uppercase tracking-wider text-amber-400 mb-1.5 flex items-center gap-1.5">
                <span>📍</span> Condiciones y llegada de tu reserva:
              </p>
              <ul className="text-xs text-zinc-300 space-y-1.5 font-medium">
                <li>• <strong>Espera máxima:</strong> Tienes una tolerancia de <strong className="text-white">{reglaCita.toleranciaMinutos} minutos</strong> desde tu hora reservada.</li>
                <li>• <strong>Reprogramación:</strong> {reglaCita.mensajeReprogramacion}</li>
                <li>• Indica tu <strong>nombre y apellido</strong> al llegar en recepción o a tu barbero.</li>
              </ul>
            </div>

            {/* Desglose de Montos */}
            <div className="pt-3 border-t border-dashed border-zinc-700/80 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider block">Monto del Servicio</span>
                {anticipoEfectivo > 0 ? (
                  <span className="text-[10px] text-emerald-400 font-bold block">
                    {saldoPendiente <= 0
                      ? `Pago total ${formatCurrency(anticipoEfectivo)} abonado por QR`
                      : `Anticipo: ${formatCurrency(anticipoEfectivo)} pagado (Saldo en caja: ${formatCurrency(Math.max(0, saldoPendiente))})`}
                  </span>
                ) : (
                  <span className="text-[10px] text-zinc-400 font-medium block">
                    Pago directo en caja al finalizar
                  </span>
                )}
              </div>
              <div className="text-right">
                <span className="text-2xl font-black text-amber-400">{formatCurrency(cita.precio)}</span>
              </div>
            </div>
          </div>

          {/* Acciones Rápidas */}
          <div className="space-y-3">
            <h4 className="text-xs font-black uppercase tracking-widest text-zinc-400 flex items-center gap-1.5">
              <Sparkles size={14} className="text-amber-500" /> Acciones Útiles
            </h4>
            
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {/* Agregar a Google Calendar */}
              <a
                href={getGoogleCalendarUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full h-12 bg-zinc-900 border border-zinc-800 hover:border-amber-500/50 hover:bg-amber-500/10 text-white font-bold text-xs flex items-center justify-center gap-2 rounded-2xl transition"
              >
                <Calendar size={16} className="text-amber-400" />
                <span>Agendar en Google Calendar</span>
              </a>

              {/* WhatsApp con el Barbero */}
              <a
                href={getWhatsappUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full h-12 bg-emerald-500/10 border border-emerald-500/30 hover:bg-emerald-500/20 text-emerald-400 font-bold text-xs flex items-center justify-center gap-2 rounded-2xl transition"
              >
                <MessageSquare size={16} className="text-emerald-400" />
                <span>Contactar por WhatsApp</span>
              </a>

              {/* Copiar Datos de la Cita */}
              <Button
                onClick={handleCopiarDetalles}
                variant="outline"
                className="w-full h-12 bg-zinc-900 border-zinc-800 hover:border-white/20 text-zinc-300 font-bold text-xs flex items-center justify-center gap-2 rounded-2xl"
              >
                <Copy size={16} className="text-zinc-400" />
                <span>{copiado ? '¡Copiado al portapapeles!' : 'Copiar Datos de la Cita'}</span>
              </Button>

              {/* Imprimir Comprobante */}
              <button
                onClick={() => window.print()}
                type="button"
                className="w-full h-12 bg-zinc-900 border border-zinc-800 hover:border-white/20 text-zinc-300 hover:text-white font-bold text-xs flex items-center justify-center gap-2 rounded-2xl transition"
              >
                <Printer size={16} className="text-amber-400" />
                <span>Imprimir Comprobante</span>
              </button>
            </div>
          </div>

          {/* Opciones de Modificación (Reprogramar / Cancelar) */}
          {(cita.estado === 'pendiente' || cita.estado === 'confirmado') && (
            <div className="pt-2 border-t border-white/5 flex gap-2">
              {onReprogramar && (
                <Button
                  onClick={() => {
                    onClose()
                    onReprogramar(cita.id)
                  }}
                  variant="outline"
                  className="flex-1 border-amber-500/30 text-amber-400 hover:bg-amber-500/10 font-bold text-xs h-11 rounded-xl"
                >
                  🔄 Reprogramar Fecha/Hora
                </Button>
              )}
              {onCancelar && (
                <Button
                  onClick={() => {
                    onClose()
                    onCancelar(cita.id)
                  }}
                  variant="ghost"
                  className="flex-1 text-red-400 hover:bg-red-500/10 hover:text-red-300 font-bold text-xs h-11 rounded-xl"
                >
                  ✕ Cancelar Cita
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 bg-zinc-900/60 border-t border-white/5 flex items-center justify-between text-[11px] text-zinc-500 font-medium shrink-0">
          <div className="flex items-center gap-1.5">
            <MapPin size={13} className="text-amber-500" />
            <span>BarberSite • Espera máx. {reglaCita.toleranciaMinutos} min</span>
          </div>
          <button
            onClick={() => window.print()}
            className="text-zinc-400 hover:text-white flex items-center gap-1 font-bold"
          >
            <Printer size={12} />
            <span>Imprimir</span>
          </button>
        </div>
      </div>
    </div>
  )
}
