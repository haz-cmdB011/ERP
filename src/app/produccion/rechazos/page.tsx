import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { leer } from "@/lib/supabase/leer";
import { getPerfilActual, puedeEditarProduccion } from "@/lib/auth/get-perfil";
import { nombreCategoria } from "@/lib/calidad/categorias";
import { ESTADO_ASIGNACION_LABELS, formatoFecha, hoyMexico, type AsignacionResumen, type EquipoProduccion, type Proceso } from "@/lib/produccion/asignaciones";
import { nombreProceso } from "@/lib/produccion/procesos";
import { formatoFechaDMA } from "@/lib/resumen/entrega";
import { DIAS_SIN_REASIGNAR, diasEsperando } from "@/lib/produccion/detenidos";
import EstadoVacio from "@/components/estado-vacio";
import ReasignarRetrabajo from "./reasignar-retrabajo";
import { cargarPartesRechazadas } from "@/lib/produccion/partes-rechazadas";

export const metadata: Metadata = { title: "Rechazos de Calidad" };

// Fila de la vista rechazos_calidad.
interface Rechazo {
  informe_id: string;
  folio: string;
  elaborado_en: string;
  motivo: string | null;
  categoria: string | null;
  cantidad: number | string;
  fecha_entrega: string;
  planeacion_item_id: string | null;
  pedido_id: string | null;
  numero_pedido: string;
  item_code: number | null;
  modelo: string | null;
  descripcion: string | null;
  unidad: string | null;
  proceso: Proceso;
  equipo_id: string;
  equipo: string;
  reasignado: number | string;
  por_reasignar: number | string;
}

// Fila de la vista rechazos_revision_final (revisión final del mueble completo).
interface RechazoFinal {
  revision_id: string;
  folio: string;
  elaborado_en: string;
  motivo: string | null;
  categoria: string | null;
  cantidad: number | string;
  pedido_id: string | null;
  numero_pedido: string;
  item_code: number | null;
  modelo: string | null;
  unidad: string | null;
  paso_orden: number;
  proceso: Proceso;
  paso_retirado: boolean;
  reasignado: number | string;
  por_reasignar: number | string;
  // Paso al que toca reasignarlo ahora: lo rechazado sigue la ruta desde el paso
  // que eligió Calidad hasta el último.
  siguiente_paso_orden: number | null;
  siguiente_proceso: Proceso | null;
  // De eso, lo que ya entregó el paso anterior (asignar más queda adelantado).
  listo_siguiente: number | string;
  // Si ese paso es de una parte del despiece (cada parte tiene su ruta; migración
  // rutas_por_parte): entonces va en piezas de la parte.
  siguiente_parte?: string | null;
  siguiente_parte_unidad?: string | null;
}

interface InformeComponente {
  planeacion_item_id: string;
  folio: string;
  aprobado: boolean;
  descripcion: string | null;
  categoria: string | null;
  elaborado_en: string;
}

interface ItemComponente {
  id: string;
  item_code: number;
  modelo: string | null;
  descripcion: string | null;
  estado_revision: string | null;
  eliminacion_solicitada_en: string | null;
  pedido_versiones: {
    pedido_id: string;
    pedidos: {
      numero_pedido: string;
      eliminado_en: string | null;
      eliminado_definitivo_en: string | null;
      cancelado_en: string | null;
    } | null;
  } | null;
}

// Lo que Calidad rechazó. Los lotes de muebles se reasignan como retrabajo al
// equipo que se elija (sugiere el que lo entregó); el retrabajo vuelve a
// entregarse, se verifica y regresa a Calidad. Los componentes no aprobados se
// listan para darles seguimiento: se corrigen y Calidad los vuelve a evaluar.
export default async function RechazosPage() {
  const supabase = await createClient();
  const perfil = await getPerfilActual(supabase);
  const puedeEditar = puedeEditarProduccion(perfil);
  const hoy = hoyMexico();
  const [a, m, d] = hoy.split("-").map(Number);
  const hace30 = new Date(Date.UTC(a, m - 1, d - 30)).toISOString();

  const [filasPorReasignar, filasReasignados, filasEquipos, filasComponentes, filasFinal] = await Promise.all([
    leer(
      supabase
        .from("rechazos_calidad")
        .select("*")
        .eq("vigente", true)
        .gt("por_reasignar", 0)
        .order("elaborado_en")
        .returns<Rechazo[]>(),
      "los rechazos de Calidad"
    ),
    leer(
      supabase
        .from("rechazos_calidad")
        .select("*")
        .eq("vigente", true)
        .lte("por_reasignar", 0)
        .gte("elaborado_en", hace30)
        .order("elaborado_en", { ascending: false })
        .limit(50)
        .returns<Rechazo[]>(),
      "los rechazos ya reasignados"
    ),
    leer(
      supabase
        .from("equipos_produccion")
        .select("id, nombre, encargado, es_planta, procesos, activo")
        .order("es_planta", { ascending: false })
        .order("nombre")
        .returns<EquipoProduccion[]>(),
      "los equipos"
    ),
    // Componentes: su último informe manda. Se traen los no aprobados recientes
    // y luego el historial de esos ítems para quedarse con los que siguen así.
    leer(
      supabase
        .from("informes_calidad")
        .select("planeacion_item_id")
        .is("entrega_id", null)
        .eq("aprobado", false)
        .order("elaborado_en", { ascending: false })
        .limit(300)
        .returns<{ planeacion_item_id: string }[]>(),
      "los componentes no aprobados"
    ),
    // Lo que rechazó la revisión final (solo hay filas si se encendió el ajuste revision_final).
    leer(
      supabase
        .from("rechazos_revision_final")
        .select("*")
        .eq("vigente", true)
        .gt("por_reasignar", 0)
        .order("elaborado_en")
        .returns<RechazoFinal[]>(),
      "los rechazos de la revisión final"
    ),
  ]);
  const porReasignarFinal = filasFinal ?? [];

  const porReasignar = filasPorReasignar ?? [];
  const reasignados = filasReasignados ?? [];
  const equipos = filasEquipos ?? [];

  // Retrabajos de lo ya reasignado: a quién y cómo van.
  const idsReasignados = reasignados.map((r) => r.informe_id);
  const retrabajos = idsReasignados.length
    ? await leer(
        supabase
          .from("asignaciones_produccion_resumen")
          .select("*")
          .in("informe_rechazo_id", idsReasignados)
          .neq("estado", "cancelada")
          .returns<AsignacionResumen[]>(),
        "los retrabajos"
      )
    : [];
  const retrabajosPorInforme = new Map<string, AsignacionResumen[]>();
  for (const r of retrabajos ?? []) {
    if (!r.informe_rechazo_id) continue;
    retrabajosPorInforme.set(r.informe_rechazo_id, [...(retrabajosPorInforme.get(r.informe_rechazo_id) ?? []), r]);
  }

  const idsComponentes = [...new Set((filasComponentes ?? []).map((i) => i.planeacion_item_id))];
  const [historialComponentes, itemsComponentes] = idsComponentes.length
    ? await Promise.all([
        leer(
          supabase
            .from("informes_calidad")
            .select("planeacion_item_id, folio, aprobado, descripcion, categoria, elaborado_en")
            .in("planeacion_item_id", idsComponentes)
            .order("elaborado_en", { ascending: false })
            .returns<InformeComponente[]>(),
          "el historial de los componentes"
        ),
        leer(
          supabase
            .from("planeacion_items")
            .select(
              "id, item_code, modelo, descripcion, estado_revision, eliminacion_solicitada_en, pedido_versiones!inner ( pedido_id, pedidos!inner ( numero_pedido, eliminado_en, eliminado_definitivo_en, cancelado_en ) )"
            )
            .in("id", idsComponentes)
            .eq("tipo_registro", "FU")
            .returns<ItemComponente[]>(),
          "los componentes"
        ),
      ])
    : [[] as InformeComponente[], [] as ItemComponente[]];
  const ultimoPorItem = new Map<string, InformeComponente>();
  for (const i of historialComponentes ?? []) {
    if (!ultimoPorItem.has(i.planeacion_item_id)) ultimoPorItem.set(i.planeacion_item_id, i);
  }
  const componentes = (itemsComponentes ?? [])
    .filter((it) => {
      const p = it.pedido_versiones?.pedidos;
      return (
        it.estado_revision !== "cancelado" &&
        !it.eliminacion_solicitada_en &&
        p &&
        !p.eliminado_en &&
        !p.eliminado_definitivo_en &&
        !p.cancelado_en &&
        ultimoPorItem.get(it.id)?.aprobado === false
      );
    })
    .map((it) => ({ item: it, informe: ultimoPorItem.get(it.id)! }))
    .sort((x, y) => x.informe.elaborado_en.localeCompare(y.informe.elaborado_en));

  // Piezas de partes que Calidad no aprobó: se vuelven a entregar en la misma asignación.
  const partesRechazadas = await cargarPartesRechazadas(supabase);

  const nada =
    partesRechazadas.length === 0 &&
    porReasignar.length === 0 &&
    reasignados.length === 0 &&
    componentes.length === 0 &&
    porReasignarFinal.length === 0;

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 p-4 sm:p-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">Rechazos de Calidad</h1>
        <p className="mt-1 text-sm text-slate-500">
          Piezas que Calidad no aprobó. Reasígnalas a un equipo para que las corrija.
        </p>
      </div>

      {nada && (
        <EstadoVacio
          titulo="Calidad no tiene rechazos pendientes"
          descripcion="Cuando Calidad rechace piezas de una entrega aparecerán aquí para reasignarlas."
          accion={{ href: "/produccion/panel", etiqueta: "Ir al panel de asignación" }}
        />
      )}

      {porReasignar.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-base font-semibold text-slate-900">
            Por reasignar <span className="font-normal text-slate-500">({porReasignar.length})</span>
          </h2>
          <ul className="flex flex-col gap-3">
            {porReasignar.map((r) => {
              const pendiente = Number(r.por_reasignar);
              const dias = diasEsperando(r.elaborado_en, hoy);
              const desc = `${r.numero_pedido} · ${r.modelo ?? `ítem ${r.item_code}`}`;
              return (
                <li key={r.informe_id} className="rounded-xl border border-rose-200 bg-white p-4 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-slate-900">
                        {r.pedido_id ? (
                          <Link
                            href={`/produccion/pedidos/${r.pedido_id}/asignaciones`}
                            className="hover:text-brand-700 hover:underline"
                          >
                            {desc}
                          </Link>
                        ) : (
                          desc
                        )}
                        <span className="ml-2 font-mono text-xs font-medium text-rose-700">{r.folio}</span>
                      </p>
                      <p className="text-sm text-slate-600">
                        <strong className="text-rose-700">
                          {pendiente} {r.unidad ?? "pz"}
                        </strong>{" "}
                        por reasignar
                        {Number(r.reasignado) > 0 ? ` (de ${Number(r.cantidad)} rechazadas)` : ""} · lo entregó{" "}
                        {r.equipo} ({nombreProceso(r.proceso)}) el {formatoFecha(r.fecha_entrega)}
                      </p>
                      <p className="mt-1 text-sm text-slate-700">
                        {nombreCategoria(r.categoria) && (
                          <span className="mr-1 rounded bg-rose-50 px-1.5 py-0.5 text-xs font-medium text-rose-700">
                            {nombreCategoria(r.categoria)}
                          </span>
                        )}
                        {r.motivo}
                      </p>
                      <p className={`mt-1 text-xs ${dias >= DIAS_SIN_REASIGNAR ? "font-medium text-amber-700" : "text-slate-500"}`}>
                        Rechazado el {formatoFechaDMA(r.elaborado_en)}
                        {dias > 0 ? ` · hace ${dias} día${dias === 1 ? "" : "s"}` : ""}
                      </p>
                    </div>
                    {puedeEditar && (
                      <ReasignarRetrabajo
                        informeId={r.informe_id}
                        folio={r.folio}
                        descripcion={desc}
                        proceso={r.proceso}
                        equipoOriginalId={r.equipo_id}
                        porReasignar={pendiente}
                        unidad={r.unidad}
                        equipos={equipos}
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {partesRechazadas.length > 0 && (
        <section className="flex flex-col gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Partes por volver a entregar <span className="font-normal text-slate-500">({partesRechazadas.length})</span>
            </h2>
            <p className="text-sm text-slate-500">
              Piezas de una entrega por partes que Calidad no aprobó. No se reasignan: el mismo equipo las corrige y
              se registran otra vez en su entrega por partes.
            </p>
          </div>
          <ul className="flex flex-col gap-3">
            {partesRechazadas.map((r) => {
              const desc = `${r.numeroPedido} · ${r.modelo ?? `ítem ${r.itemCode}`}`;
              return (
                <li key={r.asignacionId} className="rounded-xl border border-rose-200 bg-white p-4 shadow-sm">
                  <p className="font-medium text-slate-900">
                    {r.pedidoId ? (
                      <Link href={`/produccion/pedidos/${r.pedidoId}/asignaciones`} className="hover:text-brand-700 hover:underline">
                        {desc}
                      </Link>
                    ) : (
                      desc
                    )}
                  </p>
                  <p className="text-sm text-slate-600">
                    {nombreProceso(r.proceso)} · {r.equipo}
                  </p>
                  <ul className="mt-2 flex flex-col gap-1 text-sm">
                    {r.partes.map((p) => (
                      <li key={p.parteId}>
                        <strong className="text-rose-700">
                          {p.porReentregar} {p.unidad}
                        </strong>{" "}
                        de {p.parte} por volver a entregar
                        {p.rechazadas > p.porReentregar ? ` (de ${p.rechazadas} rechazadas)` : ""}
                      </li>
                    ))}
                  </ul>
                  {r.informes.length > 0 && (
                    <ul className="mt-2 flex flex-col gap-0.5 text-xs text-slate-600">
                      {r.informes.slice(0, 5).map((i) => (
                        <li key={i.folio}>
                          <span className="font-mono font-medium text-rose-700">{i.folio}</span> · {i.parte} · {i.cantidad}{" "}
                          {i.motivo ? `· ${i.motivo}` : ""}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {porReasignarFinal.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-base font-semibold text-slate-900">
            Rechazado en la revisión final{" "}
            <span className="font-normal text-slate-500">({porReasignarFinal.length})</span>
          </h2>
          <p className="text-sm text-slate-500">
            El mueble completo no pasó la revisión final. Regresa al paso de la ruta que eligió Calidad y desde
            ahí sigue el resto de la ruta: se reasigna paso por paso y, cuando Calidad lo aprueba en el último
            paso, vuelve a la revisión final.
          </p>
          <ul className="flex flex-col gap-3">
            {porReasignarFinal.map((r) => {
              const pendiente = Number(r.por_reasignar);
              const proceso = r.siguiente_proceso ?? r.proceso;
              const orden = r.siguiente_paso_orden ?? r.paso_orden;
              const listo = Number(r.listo_siguiente);
              const desc = `${r.numero_pedido} · ${r.modelo ?? `ítem ${r.item_code}`}`;
              const unidad = r.siguiente_parte ? (r.siguiente_parte_unidad ?? "pz") : (r.unidad ?? "pz");
              return (
                <li key={r.revision_id} className="rounded-xl border border-rose-200 bg-white p-4 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-slate-900">
                        {r.pedido_id ? (
                          <Link
                            href={`/produccion/pedidos/${r.pedido_id}/asignaciones`}
                            className="hover:text-brand-700 hover:underline"
                          >
                            {desc}
                          </Link>
                        ) : (
                          desc
                        )}
                        <span className="ml-2 font-mono text-xs font-medium text-rose-700">{r.folio}</span>
                      </p>
                      <p className="text-sm text-slate-600">
                        <strong className="text-rose-700">
                          {pendiente} {unidad}
                        </strong>{" "}
                        {r.siguiente_parte ? `de "${r.siguiente_parte}" ` : ""}por reasignar en el paso {orden} (
                        {nombreProceso(proceso)})
                        {orden !== r.paso_orden ? ` · Calidad lo regresó al paso ${r.paso_orden}` : ""}
                      </p>
                      {!r.paso_retirado && listo < pendiente && (
                        <p className="mt-1 text-xs text-amber-700">
                          El paso anterior solo ha entregado {listo} de estas piezas: se puede reasignar, pero queda
                          adelantado.
                        </p>
                      )}
                      <p className="mt-1 text-sm text-slate-700">
                        {nombreCategoria(r.categoria) && (
                          <span className="mr-1 rounded bg-rose-50 px-1.5 py-0.5 text-xs font-medium text-rose-700">
                            {nombreCategoria(r.categoria)}
                          </span>
                        )}
                        {r.motivo}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">Rechazado el {formatoFechaDMA(r.elaborado_en)}</p>
                      {r.paso_retirado && (
                        <p className="mt-1 text-xs font-medium text-amber-700">
                          Ese paso ya no está en la ruta del mueble: vuelve a agregarlo para reasignar.
                        </p>
                      )}
                    </div>
                    {puedeEditar && !r.paso_retirado && (
                      <ReasignarRetrabajo
                        informeId={r.revision_id}
                        folio={r.folio}
                        descripcion={desc}
                        proceso={proceso}
                        equipoOriginalId=""
                        porReasignar={pendiente}
                        unidad={unidad}
                        equipos={equipos}
                        revisionFinal
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {componentes.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-base font-semibold text-slate-900">
            Componentes no aprobados <span className="font-normal text-slate-500">({componentes.length})</span>
          </h2>
          <p className="text-sm text-slate-500">
            Se evalúan aparte de su mueble. Corrígelos y avisa a Calidad para que los vuelva a evaluar.
          </p>
          <ul className="flex flex-col divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white shadow-sm">
            {componentes.map(({ item, informe }) => (
              <li key={item.id} className="p-3 text-sm">
                <p className="font-medium text-slate-900">
                  {item.pedido_versiones?.pedido_id ? (
                    <Link
                      href={`/produccion/pedidos/${item.pedido_versiones.pedido_id}`}
                      className="hover:text-brand-700 hover:underline"
                    >
                      {item.pedido_versiones.pedidos?.numero_pedido} · componente {item.item_code}
                      {item.modelo ? ` · ${item.modelo}` : ""}
                    </Link>
                  ) : (
                    <>
                      {item.pedido_versiones?.pedidos?.numero_pedido} · componente {item.item_code}
                      {item.modelo ? ` · ${item.modelo}` : ""}
                    </>
                  )}
                  <span className="ml-2 font-mono text-xs font-medium text-rose-700">{informe.folio}</span>
                </p>
                <p className="text-slate-700">
                  {nombreCategoria(informe.categoria) && (
                    <span className="mr-1 rounded bg-rose-50 px-1.5 py-0.5 text-xs font-medium text-rose-700">
                      {nombreCategoria(informe.categoria)}
                    </span>
                  )}
                  {informe.descripcion}
                </p>
                <p className="text-xs text-slate-500">Rechazado el {formatoFechaDMA(informe.elaborado_en)}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {reasignados.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-base font-semibold text-slate-900">Reasignados (últimos 30 días)</h2>
          <ul className="flex flex-col divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white shadow-sm">
            {reasignados.map((r) => (
              <li key={r.informe_id} className="p-3 text-sm">
                <p className="font-medium text-slate-900">
                  {r.numero_pedido} · {r.modelo ?? `ítem ${r.item_code}`}
                  <span className="ml-2 font-mono text-xs text-slate-600">{r.folio}</span>
                  <span className="ml-2 text-xs font-normal text-slate-500">
                    {Number(r.cantidad)} {r.unidad ?? "pz"} rechazadas el {formatoFechaDMA(r.elaborado_en)}
                  </span>
                </p>
                <ul className="mt-1 flex flex-col gap-0.5 text-xs text-slate-600">
                  {(retrabajosPorInforme.get(r.informe_id) ?? []).map((t) => (
                    <li key={t.id}>
                      {t.equipo}: {Number(t.cantidad)} {t.unidad ?? "pz"} · {ESTADO_ASIGNACION_LABELS[t.estado]}
                      {Number(t.por_verificar) > 0 ? ` · ${Number(t.por_verificar)} por verificar` : ""}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
