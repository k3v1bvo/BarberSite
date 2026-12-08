export interface AgendaCita {
  id: string
  fecha_hora: string
  duracion_minutos: number
  estado: 'pendiente' | 'pendiente_pago' | 'confirmado' | 'en_proceso' | 'completado' | 'cancelado' | 'no_presento' | 'comprobante_rechazado'
  reprogramacion_estado?: string
  fecha_hora_solicitada?: string
  anticipo_monto?: number
  metodo_pago?: string | null
  monto_efectivo?: number | null
  monto_transferencia?: number | null
  cliente_nombre: string
  cliente_telefono?: string
  cliente_email?: string
  cliente_ci?: string
  servicio_nombre: string
  precio: number
  barbero_id: string
  barbero_nombre: string
  barbero_avatar_url?: string
  notas?: string
  comprobante_url?: string
  productos_adicionales?: Array<{
    id?: string
    producto_id?: string
    nombre: string
    cantidad: number
    precio?: number
    precio_unitario?: number
    subtotal?: number
  }> | null
}

export interface AgendaResponse {
  citas: AgendaCita[]
  periodo: { inicio: string; fin: string }
}
