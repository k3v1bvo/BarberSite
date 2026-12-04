import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminSupabaseClient, getNotificationDbClient } from '@/lib/supabase/admin'
import { dispatchNotification } from '@/lib/notifications/dispatch'
import { evaluarReglaCita, removeNotaTag, upsertNotaTag } from '@/lib/citas/politica-reservas'
import { NextRequest, NextResponse } from 'next/server'

export async function POST(request: NextRequest) {
  try {
    const supabase = await createServerSupabaseClient()
    const adminSupabase = createAdminSupabaseClient() || supabase
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
    }

    const { cita_id, nueva_fecha, nueva_hora, comprobante_reprog_url } = await request.json()

    if (!cita_id || !nueva_fecha || !nueva_hora) {
      return NextResponse.json({ error: 'Faltan datos' }, { status: 400 })
    }

    // Verify cita exists and belongs to the user
    const [{ data: cita, error: findError }, { data: configs }] = await Promise.all([
      adminSupabase
        .from('citas')
        .select('id, cliente_id, barbero_id, precio, anticipo_monto, notas, reprogramacion_estado, estado, clientes(id, user_id, email, nombre), profiles!barbero_id(qr_code_url)')
        .eq('id', cita_id)
        .maybeSingle(),
      adminSupabase
        .from('configuraciones')
        .select('llave, valor')
        .in('llave', ['politica_anticipos', 'qr_pago'])
    ])

    if (findError || !cita) {
      return NextResponse.json({ error: 'Cita no encontrada' }, { status: 404 })
    }

    const clienteData = Array.isArray(cita.clientes) ? cita.clientes[0] : cita.clientes
    const isOwner = cita.cliente_id === user.id ||
                    clienteData?.user_id === user.id ||
                    clienteData?.id === user.id ||
                    clienteData?.email?.toLowerCase() === user.email?.toLowerCase()

    if (!isOwner) {
      return NextResponse.json({ error: 'No tienes permiso para reprogramar esta cita' }, { status: 403 })
    }

    const politicaRow = configs?.find((c: any) => c.llave === 'politica_anticipos')
    const qrRow = configs?.find((c: any) => c.llave === 'qr_pago')
    const barberoProfile = Array.isArray((cita as any).profiles) ? (cita as any).profiles[0] : (cita as any).profiles
    const tieneQrDisponible = Boolean(barberoProfile?.qr_code_url || qrRow?.valor?.url || (typeof qrRow?.valor === 'string' && qrRow.valor))

    const regla = evaluarReglaCita(cita, politicaRow?.valor)
    const comprobanteUrlLimpio = typeof comprobante_reprog_url === 'string' ? comprobante_reprog_url.trim() : ''

    if (regla.costoProximaReprogramacion > 0 && tieneQrDisponible && !comprobanteUrlLimpio) {
      return NextResponse.json(
        { error: `Para reprogramar esta cita debes abonar Bs ${regla.costoProximaReprogramacion} por QR y adjuntar el comprobante.` },
        { status: 400 }
      )
    }

    let notasActualizadas = upsertNotaTag(cita.notas, 'ReprogSolicitadaCosto', String(regla.costoProximaReprogramacion))
    if (regla.costoProximaReprogramacion > 0 && comprobanteUrlLimpio) {
      notasActualizadas = upsertNotaTag(notasActualizadas, 'ComprobanteReprog', comprobanteUrlLimpio)
    } else {
      notasActualizadas = removeNotaTag(notasActualizadas, 'ComprobanteReprog')
    }

    const fechaHoraSolicitada = new Date(`${nueva_fecha}T${nueva_hora}:00-04:00`).toISOString()

    const { error: updateError } = await adminSupabase
      .from('citas')
      .update({
        reprogramacion_estado: 'pendiente_aprobacion',
        fecha_hora_solicitada: fechaHoraSolicitada,
        notas: notasActualizadas,
        updated_at: new Date().toISOString()
      })
      .eq('id', cita_id)

    if (updateError) {
      console.error('Error updating cita in solicitar-reprogramacion:', updateError)
      return NextResponse.json({ error: updateError.message }, { status: 500 })
    }

    // Notificar al barbero
    try {
      const db = getNotificationDbClient(supabase)
      const detalleCosto = regla.costoProximaReprogramacion > 0
        ? ` (Costo Bs ${regla.costoProximaReprogramacion}${comprobanteUrlLimpio ? ' con comprobante QR' : ''})`
        : ' (1ra reprogramación sin costo - Pago 100%)'

      await dispatchNotification(db, {
        event: 'reprogramacion_solicitada',
        payload: {
          citaId: cita_id,
          barberoId: cita.barbero_id,
          nuevaFecha: nueva_fecha,
          nuevaHora: `${nueva_hora}${detalleCosto}`
        }
      })
    } catch (e) {
      console.error('Error dispatching reprogramacion_solicitada notif', e)
    }

    return NextResponse.json({
      success: true,
      costo_reprogramacion: regla.costoProximaReprogramacion
    })
  } catch (error: any) {
    console.error('API solicitar-reprogramacion:', error)
    return NextResponse.json({ error: error.message || 'Error interno del servidor' }, { status: 500 })
  }
}
