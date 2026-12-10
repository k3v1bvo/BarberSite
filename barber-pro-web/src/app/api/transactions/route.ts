import { createServerSupabaseClient, createServerAdminClient } from '@/lib/supabase/server'
import { NextRequest, NextResponse } from 'next/server'
import { getTodayBolivia } from '@/lib/utils'
import {
  getBoliviaDateKeyFromTimestamp,
  getBoliviaDayIsoRange,
} from '@/lib/citas/lealtad-visitas'

// GET /api/transactions — listar (filtro por libro, fecha, sanción, etc.)
export async function GET(request: NextRequest) {
  try {
    const supabase = await createServerSupabaseClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single()

    if (profile?.role !== 'admin' && profile?.role !== 'coordinador') {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const sp = request.nextUrl.searchParams
    const libro = sp.get('libro')
    const fecha = sp.get('fecha')
    const fechaDesde = sp.get('desde')
    const fechaHasta = sp.get('hasta')
    const esSancion = sp.get('sancion')
    const subcategoria = sp.get('subcategoria')
    const search = sp.get('search')
    const limit = parseInt(sp.get('limit') || '100')

    const targetFecha = fecha || (fechaDesde && fechaHasta && fechaDesde === fechaHasta ? fechaDesde : null)
    if (targetFecha) {
      const dObj = new Date(`${targetFecha}T12:00:00Z`)
      const nextObj = new Date(dObj.getTime() + 86400000)
      const nextDayStr = nextObj.toISOString().split('T')[0]
      await supabase
        .from('transactions')
        .update({ fecha: targetFecha })
        .gte('creado_en', `${targetFecha}T04:00:00Z`)
        .lte('creado_en', `${nextDayStr}T03:59:59Z`)
        .neq('fecha', targetFecha)

    }

    let query = supabase
      .from('transactions')
      .select('*')
      .order('fecha', { ascending: false })
      .order('creado_en', { ascending: false })
      .limit(limit)

    const afectaBanco = sp.get('afecta_banco') === 'true'

    if (afectaBanco) {
      query = query.or('libro.eq.BANCO,metodo_pago.eq.qr,metodo_pago.eq.tarjeta,metodo_pago.eq.mixto,monto_qr.gt.0')
    } else if (libro) {
      query = query.eq('libro', libro)
    }
    if (fecha) query = query.eq('fecha', fecha)
    if (fechaDesde) query = query.gte('fecha', fechaDesde)
    if (fechaHasta) query = query.lte('fecha', fechaHasta)
    if (esSancion === 'true') query = query.eq('es_sancion', true)
    if (subcategoria) query = query.eq('subcategoria', subcategoria)
    if (search) query = query.or(`nombre.ilike.%${search}%,glosa.ilike.%${search}%`)

    const { data, error } = await query

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })

    let finalData = data || []
    try {
      if (!libro || libro === 'SERVICIOS') {
        let citasQuery = supabase
          .from('citas')
          .select(`
            id,
            precio,
            descuento,
            fecha_hora,
            barbero_id,
            cliente_id,
            metodo_pago,
            anticipo_monto,
            monto_efectivo,
            monto_tarjeta,
            monto_transferencia,
            notas,
            clientes (nombre, ci, telefono),
            servicios (nombre),
            barberos:profiles!barbero_id (full_name)
          `)
          .eq('estado', 'completado')
          .order('fecha_hora', { ascending: false })
          .limit(limit)

        if (fecha) {
          citasQuery = citasQuery.gte('fecha_hora', `${fecha}T00:00:00-04:00`).lte('fecha_hora', `${fecha}T23:59:59-04:00`)
        } else if (fechaDesde && fechaHasta) {
          citasQuery = citasQuery.gte('fecha_hora', `${fechaDesde}T00:00:00-04:00`).lte('fecha_hora', `${fechaHasta}T23:59:59-04:00`)
        }
        const { data: citasData, error: citasErr } = await citasQuery
        if (!citasErr && citasData && citasData.length > 0) {
          for (const c of citasData) {
            const cIdStr = String(c.id || '')
            const cIdShort = cIdStr.slice(0, 6)
            const fechaCita = c.fecha_hora ? c.fecha_hora.split('T')[0] : (fecha || getTodayBolivia())
            const clienteNombre = (c.clientes as any)?.nombre || 'Cliente'
            const clienteCi = (c.clientes as any)?.ci || ''
            
            const matchNeto = (c.notas as string | null)?.match(/Neto cobrado:\s*Bs\s*(\d+(?:\.\d+)?)/i)
            const matchDesc = (c.notas as string | null)?.match(/Desc:\s*-Bs\s*(\d+(?:\.\d+)?)/i)
            const descValue = Number((c as any).descuento || 0)
            const precioCita = matchNeto 
              ? parseFloat(matchNeto[1]) 
              : (matchDesc 
                  ? Math.max(0, Number(c.precio) - parseFloat(matchDesc[1])) 
                  : (descValue > 0 ? Math.max(0, Number(c.precio || 0) - descValue) : Number(c.precio || 0)))

            const alreadyIn = finalData.some((t: any) => {
              if (t.libro === 'SERVICIOS' && t.cita_id && String(t.cita_id) === cIdStr) return true
              if (t.libro === 'SERVICIOS' && t.glosa && (t.glosa.includes(cIdShort) || t.glosa.includes(cIdStr))) return true

              const sameFecha = t.fecha === fechaCita
              const sameNombre = t.nombre && clienteNombre && clienteNombre !== 'Cliente' && t.nombre.toLowerCase().trim() === clienteNombre.toLowerCase().trim()
              const sameMonto = Math.abs(Number(t.costo || 0) - precioCita) < 1.5

              return t.libro === 'SERVICIOS' && sameFecha && sameNombre && sameMonto
            })

            if (!alreadyIn) {
              const barberoNombre = (c.barberos as any)?.full_name || 'Barbero'
              const servicioNombre = (c.servicios as any)?.nombre || 'Servicio de Barbería'
              const anticipoQr = Number(c.anticipo_monto || 0)
              const mpRaw = String(c.metodo_pago || 'efectivo').toLowerCase()

              // Verificar si el anticipo ya figura en BANCO (QR) o CAJA_CHICA (Efectivo)
              const txAnticipoPrevio = finalData.find((t: any) =>
                (t.libro === 'BANCO' || t.libro === 'CAJA_CHICA') &&
                t.subcategoria === 'ANTICIPO_RESERVA' &&
                (t.cita_id === cIdStr || (t.glosa && t.glosa.includes(cIdShort)))
              ) || finalData.find((t: any) => t.libro === 'BANCO' && (t.cita_id === cIdStr || (t.glosa && t.glosa.includes(cIdShort))))
              const tieneAnticipoEnLibro = Boolean(txAnticipoPrevio)

              let realEf = 0
              let realQr = tieneAnticipoEnLibro ? 0 : anticipoQr
              let realMetodo = mpRaw

              const resto = Math.max(0, precioCita - anticipoQr)
              if (mpRaw === 'efectivo') {
                realEf = resto
              } else if (['qr', 'tarjeta', 'transferencia', 'banco'].includes(mpRaw)) {
                realQr += resto
              } else if (mpRaw === 'mixto') {
                const cEf = Number((c as any).monto_efectivo)
                const cQr = Number((c as any).monto_transferencia || (c as any).monto_tarjeta)
                if (cEf > 0 || cQr > 0) {
                  realEf = cEf
                  realQr = tieneAnticipoEnLibro ? cQr : (cQr + anticipoQr)
                } else {
                  const efMatch = String(c.notas || '').match(/Efectivo:\s*Bs\s*([0-9.]+)/i)
                  const qrMatch = String(c.notas || '').match(/QR:\s*Bs\s*([0-9.]+)/i)
                  if (efMatch || qrMatch) {
                    realEf = efMatch ? parseFloat(efMatch[1]) : 0
                    realQr = (qrMatch ? parseFloat(qrMatch[1]) : 0) + (tieneAnticipoEnLibro ? 0 : anticipoQr)
                  } else {
                    realEf = Math.floor(resto / 2)
                    realQr = (resto - Math.floor(resto / 2)) + (tieneAnticipoEnLibro ? 0 : anticipoQr)
                  }
                }
              }

              if (anticipoQr > 0 && realEf > 0 && !tieneAnticipoEnLibro) {
                realMetodo = 'mixto'
              } else if (anticipoQr > 0 && realEf === 0 && !tieneAnticipoEnLibro) {
                realMetodo = 'qr'
              }

              const totalDesc = descValue > 0 ? descValue : (matchDesc ? parseFloat(matchDesc[1]) : (Number(c.precio || 0) > precioCita ? Number(c.precio || 0) - precioCita : 0))
              let glosaFinal = `Atendido por ${barberoNombre} — Cita #${cIdShort}`
              if (totalDesc > 0) {
                glosaFinal += ` | ⭐ Desc. Especial: -Bs ${totalDesc}`
              }

              const notasParts: string[] = []
              if (c.notas) notasParts.push(c.notas)
              if (totalDesc > 0 && !c.notas?.includes('Desc')) {
                notasParts.push(`⭐ Precio Especial / Desc: -Bs ${totalDesc} (Original: Bs ${c.precio || (precioCita + totalDesc)} → Neto: Bs ${precioCita})`)
              }
              if (anticipoQr > 0 && !c.notas?.includes('Anticipo')) {
                const labelAnt = txAnticipoPrevio?.libro === 'CAJA_CHICA' ? 'Anticipo Efectivo' : 'Anticipo QR'
                notasParts.push(`${labelAnt}: Bs ${anticipoQr} | Cobrado en caja (${mpRaw}): Bs ${resto}`)
              }
              const notasFinales = notasParts.length > 0 ? notasParts.join(' | ') : null

              finalData.push({
                id: `virtual-cita-${cIdStr}`,
                libro: 'SERVICIOS',
                fecha: fechaCita,
                ci: clienteCi || '—',
                nombre: clienteNombre,
                cuenta_codigo: '4.1.2',
                cuenta_detalle: `Servicio: ${servicioNombre}`,
                glosa: glosaFinal,
                costo: precioCita,
                tipo_movimiento: 'INGRESO',
                subcategoria: 'SERVICIO',
                es_sancion: false,
                empleado_id: c.barbero_id,
                cliente_id: c.cliente_id,
                metodo_pago: realMetodo,
                monto_efectivo: realEf,
                monto_qr: realQr,
                notas: notasFinales,
                usuario_registro: barberoNombre,
                creado_en: c.fecha_hora || new Date().toISOString()
              })
            }
          }
          finalData.sort((a: any, b: any) => {
            if (b.fecha !== a.fecha) return b.fecha.localeCompare(a.fecha)
            return (String(b.creado_en || '')).localeCompare(String(a.creado_en || ''))
          })
        }
      }

      // Safely merge egresos table
      if (!libro || libro === 'CAJA_CHICA' || libro === 'EGRESOS' || libro === 'BANCO') {
        let egresosQuery = supabase
          .from('egresos')
          .select('*')
          .order('fecha', { ascending: false })
          .limit(limit)
        if (fecha) {
          egresosQuery = egresosQuery.eq('fecha', fecha)
        } else if (fechaDesde && fechaHasta) {
          egresosQuery = egresosQuery.gte('fecha', fechaDesde).lte('fecha', fechaHasta)
        }
        const { data: egrData, error: egrErr } = await egresosQuery
        if (!egrErr && egrData && egrData.length > 0) {
          for (const e of egrData) {
            const alreadyIn = finalData.some((t: any) =>
              (t.glosa && t.glosa.includes(e.concepto)) ||
              (t.cuenta_detalle && t.cuenta_detalle.includes(e.concepto)) ||
              (Number(t.costo) === Number(e.monto_bruto) && t.fecha === e.fecha && t.tipo_movimiento === 'EGRESO')
            )
            if (!alreadyIn) {
              const mp = e.metodo_pago || 'efectivo'
              if (libro === 'BANCO' && mp !== 'qr' && mp !== 'tarjeta') continue
              if (libro === 'CAJA_CHICA' && mp !== 'efectivo' && mp !== 'mixto') continue

              finalData.push({
                id: `virtual-egreso-${e.id}`,
                libro: mp === 'qr' || mp === 'tarjeta' ? 'BANCO' : 'CAJA_CHICA',
                fecha: e.fecha,
                ci: e.ci || '—',
                nombre: e.proveedor || 'Egreso General',
                cuenta_codigo: e.cuenta_codigo || 'EGR-GEN',
                cuenta_detalle: e.concepto,
                glosa: e.notas || e.concepto,
                costo: Number(e.monto_bruto || 0),
                tipo_movimiento: 'EGRESO',
                subcategoria: 'GASTO_GENERAL',
                es_sancion: false,
                metodo_pago: mp,
                monto_efectivo: Number(e.monto_efectivo || (mp === 'efectivo' ? e.monto_bruto : 0)),
                monto_qr: Number(e.monto_qr || (mp === 'qr' ? e.monto_bruto : 0)),
                usuario_registro: e.usuario_registro || 'Sistema',
                creado_en: e.creado_en || new Date().toISOString()
              })
            }
          }
        }

        // Safely merge comisiones_pagos table
        let comisionesQuery = supabase
          .from('comisiones_pagos')
          .select(`
            id,
            monto_total,
            periodo_tipo,
            fecha_inicio,
            fecha_fin,
            metodo_pago,
            creado_en,
            barbero_id,
            barberos:profiles!barbero_id (full_name, ci)
          `)
        const { data: comData, error: comErr } = await comisionesQuery
        if (!comErr && comData && comData.length > 0) {
          for (const com of comData) {
            const comFecha = com.creado_en ? com.creado_en.split('T')[0] : (fecha || getTodayBolivia())
            if (fecha && comFecha !== fecha) continue
            if (fechaDesde && fechaHasta && (comFecha < fechaDesde || comFecha > fechaHasta)) continue

            const mp = com.metodo_pago || 'efectivo'
            if (libro === 'BANCO' && mp !== 'qr' && mp !== 'tarjeta') continue
            if (libro === 'CAJA_CHICA' && mp !== 'efectivo' && mp !== 'mixto') continue

            const barberoName = (com.barberos as any)?.full_name || 'Barbero'
            const barberoCi = (com.barberos as any)?.ci || '—'
            const alreadyIn = finalData.some((t: any) =>
              (t.glosa && t.glosa.includes(com.id)) ||
              (t.subcategoria === 'COMISION_PAGO' && t.empleado_id === com.barbero_id && t.fecha === comFecha)
            )
            if (!alreadyIn) {
              finalData.push({
                id: `virtual-comision-${com.id}`,
                libro: mp === 'qr' || mp === 'tarjeta' ? 'BANCO' : 'CAJA_CHICA',
                fecha: comFecha,
                ci: barberoCi,
                nombre: `Pago Comisiones a ${barberoName}`,
                cuenta_codigo: 'EGR-COM',
                cuenta_detalle: 'Pago de Comisiones / Sueldos',
                glosa: `Pago ${com.periodo_tipo || ''} (${comFecha}) (Pago ID: ${com.id})`,
                costo: Number(com.monto_total || 0),
                tipo_movimiento: 'EGRESO',
                subcategoria: 'COMISION_PAGO',
                es_sancion: false,
                empleado_id: com.barbero_id,
                metodo_pago: mp,
                monto_efectivo: mp === 'efectivo' ? Number(com.monto_total || 0) : 0,
                monto_qr: mp === 'qr' || mp === 'tarjeta' ? Number(com.monto_total || 0) : 0,
                usuario_registro: 'Sistema',
                creado_en: com.creado_en || new Date().toISOString()
              })
            }
          }
        }
      }

      finalData.sort((a: any, b: any) => {
        if (b.fecha !== a.fecha) return b.fecha.localeCompare(a.fecha)
        return (String(b.creado_en || '')).localeCompare(String(a.creado_en || ''))
      })
    } catch (mergeErr) {
      console.error('Error safely merging:', mergeErr)
    }

    return NextResponse.json(finalData)
  } catch {
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

// POST /api/transactions — crear transacción
export async function POST(request: NextRequest) {
  try {
    const supabase = await createServerSupabaseClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

    const { data: profile } = await supabase
      .from('profiles')
      .select('role, full_name')
      .eq('id', user.id)
      .single()

    if (!profile || !['admin', 'coordinador', 'barbero'].includes(profile.role)) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    // Barberos solo pueden registrar ventas/servicios
    const body = await request.json()
    if (profile.role === 'barbero' && body.libro !== 'VENTAS' && body.libro !== 'SERVICIOS') {
      return NextResponse.json({ error: 'Solo puedes registrar ventas' }, { status: 403 })
    }

    const cuentaCodigoFinal = body.cuenta_codigo || '000'

    // Resolver CI real si no vino o es 0000000
    let ciFinal = body.ci && body.ci !== '0000000' && body.ci !== '0' ? body.ci : ''
    if (!ciFinal && body.cliente_id) {
      const { data: cData } = await supabase.from('clientes').select('ci').eq('id', body.cliente_id).single()
      if (cData?.ci) ciFinal = cData.ci
    }
    if (!ciFinal && body.nombre && body.nombre !== 'Sin nombre' && body.nombre !== 'Cliente General') {
      const { data: cData } = await supabase.from('clientes').select('ci').ilike('nombre', body.nombre.trim()).limit(1)
      if (cData && cData.length > 0 && cData[0].ci) ciFinal = cData[0].ci
    }

    // Auto-clasificar tipo de movimiento
    let tipoMovFinal = body.tipo_movimiento
    if (!tipoMovFinal) {
      if (cuentaCodigoFinal.startsWith('4') || body.libro === 'VENTAS' || body.libro === 'SERVICIOS') {
        tipoMovFinal = 'INGRESO'
      } else {
        tipoMovFinal = 'EGRESO'
      }
    }
    if (cuentaCodigoFinal.startsWith('5') || cuentaCodigoFinal.startsWith('6') || (body.glosa && body.glosa.toLowerCase().includes('devolucion'))) {
      tipoMovFinal = 'EGRESO'
    }

    const dbWrite = (profile.role === 'admin' || profile.role === 'coordinador') ? await createServerAdminClient() : supabase

    // Asegurar que la cuenta exista en plan_cuentas para evitar violación de foreign key (transactions_cuenta_codigo_fkey)
    await dbWrite.from('plan_cuentas').upsert({
      codigo: cuentaCodigoFinal,
      detalle: body.cuenta_codigo ? (body.cuenta_detalle || 'Movimiento Financiero') : 'Movimiento General / Varios',
      tipo: tipoMovFinal === 'INGRESO' || tipoMovFinal === 'DEPOSITO' ? 'INGRESO' : 'EGRESO',
      nivel: cuentaCodigoFinal.split('.').length || 1,
      es_sancion: !!body.es_sancion
    }, { onConflict: 'codigo', ignoreDuplicates: true })

    const { data, error } = await dbWrite
      .from('transactions')
      .insert({
        libro: body.libro,
        fecha: body.fecha || getTodayBolivia(),
        ci: ciFinal || '—',
        nombre: body.nombre || 'Sin nombre',
        cuenta_codigo: cuentaCodigoFinal,
        cuenta_detalle: body.cuenta_detalle || 'Movimiento manual',
        glosa: body.glosa || '',
        costo: Number(body.costo) || 0,
        tipo_movimiento: tipoMovFinal,
        subcategoria: body.subcategoria || null,
        es_sancion: body.es_sancion || false,
        empleado_id: body.empleado_id || null,
        cliente_id: body.cliente_id || null,
        metodo_pago: body.metodo_pago || 'efectivo',
        monto_efectivo: body.monto_efectivo !== undefined ? Number(body.monto_efectivo) : (body.metodo_pago === 'mixto' ? Number(body.monto_efectivo || 0) : ((!body.metodo_pago || body.metodo_pago === 'efectivo') && body.libro !== 'BANCO' ? Number(body.costo || 0) : 0)),
        monto_qr: body.monto_qr !== undefined ? Number(body.monto_qr) : (body.metodo_pago === 'mixto' ? Number(body.monto_qr || 0) : (body.metodo_pago === 'qr' || body.metodo_pago === 'tarjeta' || body.libro === 'BANCO' ? Number(body.costo || 0) : 0)),
        comprobante_url: body.comprobante_url || null,
        usuario_registro: profile.full_name || user.email || 'Sistema',
      })
      .select()
      .single()

    if (error) {
      if (error.code === '42703' || (error as any).code === 'PGRST204' || error.message?.includes('column') || error.message?.includes('subcategoria') || error.message?.includes('monto_')) {
        const { data: fallbackData, error: fallbackError } = await dbWrite
          .from('transactions')
          .insert({
            libro: body.libro,
            fecha: body.fecha || getTodayBolivia(),
            ci: ciFinal || '—',
            nombre: body.nombre || 'Sin nombre',
            cuenta_codigo: cuentaCodigoFinal,
            cuenta_detalle: body.cuenta_detalle || 'Movimiento manual',
            glosa: body.glosa || '',
            costo: Number(body.costo) || 0,
            tipo_movimiento: tipoMovFinal,
            es_sancion: body.es_sancion || false,
            empleado_id: body.empleado_id || null,
            cliente_id: body.cliente_id || null,
            metodo_pago: body.metodo_pago || 'efectivo',
            comprobante_url: body.comprobante_url || null,
            usuario_registro: profile.full_name || user.email || 'Sistema',
          })
          .select()
          .single()
        if (fallbackError) return NextResponse.json({ error: fallbackError.message }, { status: 500 })
        return NextResponse.json(fallbackData, { status: 201 })
      }
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    return NextResponse.json(data, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const supabase = await createServerSupabaseClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

    const { data: profile } = await supabase
      .from('profiles')
      .select('role, full_name')
      .eq('id', user.id)
      .single()

    if (profile?.role !== 'admin' && profile?.role !== 'coordinador') {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const adminSupabase = await createServerAdminClient()
    const body = await request.json()
    const { id, comprobante_url, costo, nombre, ci, cuenta_codigo, cuenta_detalle, glosa, metodo_pago, monto_efectivo, monto_qr, tipo_movimiento, fecha, notas, empleado_id, servicio_id } = body
    if (!id) return NextResponse.json({ error: 'ID requerido' }, { status: 400 })

    if (id.startsWith('virtual-cita-')) {
      const citaId = id.replace('virtual-cita-', '')
      const { data: cita } = await adminSupabase
        .from('citas')
        .select('notas, cliente_id, barbero_id, servicio_id, precio, fecha_hora, metodo_pago, anticipo_monto, clientes(nombre, ci), servicios(nombre), profiles!barbero_id(full_name)')
        .eq('id', citaId)
        .single()

      if (cita) {
        let currentNotas = cita.notas || ''
        if (comprobante_url) {
          if (!currentNotas.includes('[Comprobante]:')) {
            currentNotas += `\n[Comprobante]: ${comprobante_url}`
          } else {
            currentNotas = currentNotas.replace(/\[Comprobante\]: .*/, `[Comprobante]: ${comprobante_url}`)
          }
          await adminSupabase.from('citas').update({ notas: currentNotas }).eq('id', citaId)
        }

        const barberoIdFinal = empleado_id || cita.barbero_id
        const servicioIdFinal = servicio_id || cita.servicio_id

        let barberoNombre = (cita.profiles as any)?.full_name || 'Barbero'
        if (empleado_id && empleado_id !== cita.barbero_id) {
          const { data: newBarber } = await adminSupabase.from('profiles').select('full_name').eq('id', empleado_id).single()
          if (newBarber?.full_name) barberoNombre = newBarber.full_name
        }

        let servicioNombre = (cita.servicios as any)?.nombre || 'Servicio'
        if (servicio_id && servicio_id !== cita.servicio_id) {
          const { data: newServ } = await adminSupabase.from('servicios').select('nombre').eq('id', servicio_id).single()
          if (newServ?.nombre) servicioNombre = newServ.nombre
        }

        const clienteNombre = nombre || (cita.clientes as any)?.nombre || 'Cliente'
        const clienteCi = ci || (cita.clientes as any)?.ci || '—'
        const precioCita = costo !== undefined ? Number(costo) : Number(cita.precio || 0)
        const anticipoQr = Number(cita.anticipo_monto || 0)
        const mpRaw = String(metodo_pago || cita.metodo_pago || 'qr').toLowerCase()
        const resto = Math.max(0, precioCita - anticipoQr)

        const { data: bTx } = await adminSupabase
          .from('transactions')
          .select('id')
          .eq('cita_id', citaId)
          .eq('libro', 'BANCO')
          .maybeSingle()
        const tieneAnticipoEnBanco = !!bTx

        let realEf = monto_efectivo !== undefined ? Number(monto_efectivo) : (mpRaw === 'efectivo' ? resto : 0)
        let realQr = monto_qr !== undefined ? Number(monto_qr) : ((tieneAnticipoEnBanco ? 0 : anticipoQr) + (['qr', 'tarjeta', 'transferencia', 'banco'].includes(mpRaw) ? resto : 0))
        let realMetodo = mpRaw

        if (anticipoQr > 0 && realEf > 0 && !tieneAnticipoEnBanco) realMetodo = 'mixto'
        else if (anticipoQr > 0 && realEf === 0 && !tieneAnticipoEnBanco) realMetodo = 'qr'

        // Asegurar cuenta 4.1.2 en plan_cuentas
        await adminSupabase.from('plan_cuentas').upsert({
          codigo: cuenta_codigo || '4.1.2',
          detalle: cuenta_detalle || `Servicio: ${servicioNombre}`,
          tipo: 'INGRESO',
          nivel: 1,
          es_sancion: false
        }, { onConflict: 'codigo', ignoreDuplicates: true })

        const { data: txNueva, error: txInsErr } = await adminSupabase.from('transactions').insert({
          libro: 'SERVICIOS',
          fecha: fecha || (cita.fecha_hora ? cita.fecha_hora.split('T')[0] : getTodayBolivia()),
          ci: clienteCi,
          nombre: clienteNombre,
          cuenta_codigo: cuenta_codigo || '4.1.2',
          cuenta_detalle: cuenta_detalle || `Servicio: ${servicioNombre}`,
          glosa: glosa || `Atendido por ${barberoNombre} — Cita #${citaId.slice(0, 6)}`,
          costo: precioCita,
          tipo_movimiento: tipo_movimiento || 'INGRESO',
          subcategoria: 'SERVICIO',
          es_sancion: false,
          empleado_id: barberoIdFinal,
          cliente_id: cita.cliente_id,
          cita_id: citaId,
          metodo_pago: realMetodo,
          monto_efectivo: realEf,
          monto_qr: realQr,
          comprobante_url: comprobante_url || null,
          notas: notas || (anticipoQr > 0 ? `Anticipo QR: Bs ${anticipoQr} | Cobrado (${mpRaw}): Bs ${resto}` : null),
          usuario_registro: profile?.full_name || 'Coordinador',
        }).select().single()

        if (txInsErr) {
          if (txInsErr.code === '42703' || (txInsErr as any).code === 'PGRST204' || txInsErr.message?.includes('column') || txInsErr.message?.includes('schema cache')) {
            await adminSupabase.from('transactions').insert({
              libro: 'SERVICIOS',
              fecha: fecha || (cita.fecha_hora ? cita.fecha_hora.split('T')[0] : getTodayBolivia()),
              ci: clienteCi,
              nombre: clienteNombre,
              cuenta_codigo: cuenta_codigo || '4.1.2',
              cuenta_detalle: cuenta_detalle || `Servicio: ${servicioNombre}`,
              glosa: glosa || `Atendido por ${barberoNombre} — Cita #${citaId.slice(0, 6)}`,
              costo: precioCita,
              tipo_movimiento: tipo_movimiento || 'INGRESO',
              es_sancion: false,
              empleado_id: barberoIdFinal,
              usuario_registro: profile?.full_name || 'Coordinador',
            })
          }
        }

        // Sincronizar también la tabla citas
        await adminSupabase.from('citas').update({
          metodo_pago: realMetodo,
          monto_efectivo: realEf,
          monto_transferencia: realQr,
          notas: notas || undefined,
          precio: precioCita,
          barbero_id: barberoIdFinal,
          servicio_id: servicioIdFinal,
        }).eq('id', citaId)

        return NextResponse.json({ success: true, data: txNueva })
      }
    }

    const updatePayload: any = {}
    if (comprobante_url !== undefined) updatePayload.comprobante_url = comprobante_url
    if (costo !== undefined) updatePayload.costo = Number(costo)
    if (nombre !== undefined) updatePayload.nombre = nombre
    if (ci !== undefined) updatePayload.ci = ci
    if (cuenta_codigo !== undefined) updatePayload.cuenta_codigo = cuenta_codigo
    if (cuenta_detalle !== undefined) updatePayload.cuenta_detalle = cuenta_detalle
    if (glosa !== undefined) updatePayload.glosa = glosa
    if (metodo_pago !== undefined) updatePayload.metodo_pago = metodo_pago
    if (monto_efectivo !== undefined) updatePayload.monto_efectivo = Number(monto_efectivo)
    if (monto_qr !== undefined) updatePayload.monto_qr = Number(monto_qr)
    if (tipo_movimiento !== undefined) updatePayload.tipo_movimiento = tipo_movimiento
    if (fecha !== undefined) updatePayload.fecha = fecha
    if (notas !== undefined) updatePayload.notas = notas
    if (empleado_id !== undefined) updatePayload.empleado_id = empleado_id || null

    const { data, error } = await adminSupabase
      .from('transactions')
      .update(updatePayload)
      .eq('id', id)
      .select()
      .single()

    if (error) throw error

    // Si la transacción está asociada a una cita, sincronizar la cita
    if (data && data.cita_id) {
      const citaUpdate: any = {}
      if (updatePayload.metodo_pago !== undefined) citaUpdate.metodo_pago = updatePayload.metodo_pago
      if (updatePayload.monto_efectivo !== undefined) citaUpdate.monto_efectivo = updatePayload.monto_efectivo
      if (updatePayload.monto_qr !== undefined) citaUpdate.monto_transferencia = updatePayload.monto_qr
      if (updatePayload.notas !== undefined) citaUpdate.notas = updatePayload.notas
      if (updatePayload.costo !== undefined) citaUpdate.precio = updatePayload.costo
      if (empleado_id !== undefined && empleado_id) citaUpdate.barbero_id = empleado_id
      if (servicio_id !== undefined && servicio_id) citaUpdate.servicio_id = servicio_id

      if (Object.keys(citaUpdate).length > 0) {
        await adminSupabase.from('citas').update(citaUpdate).eq('id', data.cita_id)
      }
    }

    return NextResponse.json({ success: true, data })
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const supabase = await createServerSupabaseClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single()

    if (profile?.role !== 'admin' && profile?.role !== 'coordinador') {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const adminSupabase = await createServerAdminClient()
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'ID requerido' }, { status: 400 })

    let citaIdToCancel = null

    if (id.startsWith('virtual-cita-')) {
      citaIdToCancel = id.replace('virtual-cita-', '')
    } else {
      const { data: txRow } = await adminSupabase
        .from('transactions')
        .select('cita_id, cliente_id, costo')
        .eq('id', id)
        .single()
      if (txRow?.cita_id) {
        citaIdToCancel = txRow.cita_id
      }
    }

    if (citaIdToCancel) {
      // 1. Cancelar cita
      await adminSupabase
        .from('citas')
        .update({
          estado: 'cancelado',
          notas: `Cancelado por eliminación de registro contable (${new Date().toISOString()})`
        })
        .eq('id', citaIdToCancel)

      // 2. Eliminar todas las transacciones vinculadas a esa cita (en SERVICIOS, VENTAS, BANCO)
      await adminSupabase
        .from('transactions')
        .delete()
        .eq('cita_id', citaIdToCancel)

      // 3. Revertir visitas y total gastado del cliente
      const { data: citaRow } = await adminSupabase
        .from('citas')
        .select('cliente_id, precio, fecha_hora')
        .eq('id', citaIdToCancel)
        .single()

      if (citaRow?.cliente_id) {
        const { data: clData } = await adminSupabase
          .from('clientes')
          .select('total_visitas, total_gastado')
          .eq('id', citaRow.cliente_id)
          .single()

        if (clData) {
          const fechaCitaStr = getBoliviaDateKeyFromTimestamp(citaRow.fecha_hora)
          let otrasMismoDia = 0
          if (fechaCitaStr) {
            const { startIso, endIso } = getBoliviaDayIsoRange(fechaCitaStr)
            const { count } = await adminSupabase
              .from('citas')
              .select('id', { count: 'exact', head: true })
              .eq('cliente_id', citaRow.cliente_id)
              .eq('estado', 'completado')
              .not('servicio_id', 'is', null)
              .neq('id', citaIdToCancel)
              .gte('fecha_hora', startIso)
              .lte('fecha_hora', endIso)
            otrasMismoDia = count || 0
          }

          const debeRestarVisita = otrasMismoDia === 0
          const nuevasVisitas = Math.max(0, (clData.total_visitas || 1) - (debeRestarVisita ? 1 : 0))
          const nuevoGastado = Math.max(0, (clData.total_gastado || 0) - Number(citaRow.precio || 0))
          await adminSupabase
            .from('clientes')
            .update({
              total_visitas: nuevasVisitas,
              total_gastado: nuevoGastado
            })
            .eq('id', citaRow.cliente_id)
        }
      }
    }

    // Asegurar que si era una transacción contable directa, se elimine de la base de datos
    if (!id.startsWith('virtual-cita-')) {
      const { error } = await adminSupabase
        .from('transactions')
        .delete()
        .eq('id', id)

      if (error) throw error
    }

    return NextResponse.json({ success: true, message: 'Registro y cita vinculada eliminados con éxito' })
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
