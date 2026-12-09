import Link from "next/link";
import MigasPedido from "./migas-pedido";
import { metadataPedido } from "@/lib/planeacion/titulo-pedido";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getImagenesConGrandePorItem } from "@/lib/compartido/imagenes";
import { esUuid } from "@/lib/produccion/qr-viajero";
import { formatoFechaDMA } from "@/lib/resumen/entrega";
import { enTallerParaCalidad, evaluablesPorCalidad, grupoDelItem, listosParaCalidad } from "@/lib/calidad/estado-item";
import { revisionFinalActiva, verificacionProduccionActiva } from "@/lib/compartido/ajustes-flujo";
import { cargarRevisionFinal } from "@/lib/calidad/revision-final";
import { cargarRutas } from "@/lib/produccion/rutas-db";
import { cargarPartes } from "@/lib/produccion/partes-db";
import { pasosDeTodasLasRutas } from "@/lib/produccion/ruta";
import RevisionFinalSeccion, { type MuebleRevisionFinal } from "./revision-final";
import { lotesPorEvaluar, normalizarLote, resumirLotes, type LoteCalidad } from "@/lib/calidad/lotes";
import { conLotesDePartes } from "@/lib/calidad/lotes-partes-db";
import { pistaDeProcesos } from "@/lib/calidad/pista-procesos";
import {
  situacionesPorMueble,
  textoSituacion,
  type AsignacionDelMueble,
} from "@/lib/calidad/situacion-produccion";
import ItemsCalidadTable, { type ItemCalidadRow } from "./items-calidad-table";
import { puedeEvaluarCalidad } from "@/lib/auth/get-perfil";
import { leer } from "@/lib/supabase/leer";
interface VersionRow {
  id: string;
  numero_version: number;
  es_version_activa: boolean;
  notas: string | null;
  created_at: string;
  cargas_archivo: {
    nombre_archivo: string;
    filas_totales: number | null;
    filas_exitosas: number | null;
    estado: string;
  } | null;
}

interface ItemRow {
  id: string;
  item_code: number;
  tipo_registro: "MO" | "FU";
  tipo_material: string | null;
  modelo: string | null;
  descripcion: string | null;
  cantidad_total: number;
  unidad: string | null;
  parent_item_id: string | null;
  fila_excel_origen: number | null;
  estado_liberacion: string;
  estado_revision: string | null;
  motivo_cancelacion: string | null;
  liberado_en: string | null;
}

interface InformeRow {
  id: string;
  folio: string;
  aprobado: boolean;
  planeacion_item_id: string;
  elaborado_en: string;
  descripcion: string | null;
  categoria: string | null;
  cantidad: number | string | null;
  entrega_id: string | null;
  entrega_parte_id: string | null;
}

export const generateMetadata = metadataPedido;

export default async function PedidoCalidadPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ version?: string; item?: string }>;
}) {
  const { id } = await params;
  const { version, item: itemParam } = await searchParams;
  const supabase = await createClient();

  // Perfil, pedido y versiones no dependen entre sí: se piden a la vez (un solo
  // viaje a la base en vez de tres seguidos).
  const perfilPromesa = (async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;
    const { data } = await supabase
      .from("perfiles")
      .select("rol, area")
      .eq("id", user.id)
      .maybeSingle<{ rol: string; area: string | null }>();
    return data;
  })();

  const pedidoPromesa = supabase
    .from("pedidos")
    .select(
      "id, numero_pedido, fecha_pedido, fecha_entrega, estado, eliminado_en, cancelado_en, motivo_cancelacion, proyectos ( nombre, cliente )"
    )
    .eq("id", id)
    .maybeSingle<{
      id: string;
      numero_pedido: string;
      fecha_pedido: string | null;
      fecha_entrega: string | null;
      estado: string;
      eliminado_en: string | null;
      cancelado_en: string | null;
      motivo_cancelacion: string | null;
      proyectos: { nombre: string; cliente: string } | null;
    }>();

  const versionesPromesa = supabase
    .from("pedido_versiones")
    .select(
      "id, numero_version, es_version_activa, notas, created_at, cargas_archivo:carga_id ( nombre_archivo, filas_totales, filas_exitosas, estado )"
    )
    .eq("pedido_id", id)
    .order("numero_version", { ascending: false })
    .returns<VersionRow[]>();

  const [perfil, { data: pedido }, { data: versiones }] = await Promise.all([
    perfilPromesa,
    pedidoPromesa,
    versionesPromesa,
  ]);

  // Refleja is_calidad() del lado del servidor (ver migración
  // informes_calidad): solo controla qué botones se muestran — el permiso
  // real lo sigue exigiendo el RPC crear_informe_calidad en la base.
  const puedeEvaluar = puedeEvaluarCalidad(perfil);

  // Un pedido eliminado (papelera de Planeación) deja de existir para
  // Calidad — en cuanto se restaure desde Planeación, vuelve a aparecer
  // como un pedido normal sin ningún paso extra.
  if (!pedido || pedido.eliminado_en) {
    notFound();
  }

  const versionSeleccionada =
    (version && versiones?.find((v) => String(v.numero_version) === version)) ||
    versiones?.find((v) => v.es_version_activa) ||
    versiones?.[0] ||
    null;

  // Regla 1: solo se reflejan los ítems que ya se enviaron a producción.
  // Los cancelados SÍ se incluyen (a diferencia de antes): se muestran
  // marcados como "Cancelado" en vez de ocultarse, para no dejar un
  // pedido con historial de calidad pareciendo que nunca tuvo ítems.
  const itemsEnviados = versionSeleccionada
    ? await leer(
        supabase
        .from("planeacion_items")
        .select(
          "id, item_code, tipo_registro, tipo_material, modelo, descripcion, cantidad_total, unidad, parent_item_id, fila_excel_origen, estado_liberacion, estado_revision, motivo_cancelacion, liberado_en"
        )
        .eq("pedido_version_id", versionSeleccionada.id)
        .eq("estado_liberacion", "enviado_a_produccion")
        .order("fila_excel_origen")
        .returns<ItemRow[]>(),
        "planeacion_items"
      )
    : null;

  const items = itemsEnviados ?? [];
  const itemIds = items.map((i) => i.id);

  // Informes, imágenes, los lotes (entregas verificadas) de cada mueble, sus
  // asignaciones vigentes (para decir dónde está lo que aún no se puede
  // evaluar) y si la verificación de Producción está encendida se piden a la vez.
  const muebleIds = items.filter((i) => i.tipo_registro === "MO").map((i) => i.id);
  const [informes, imagenesPorItem, filasLotes, asignacionesMuebles, verificacionActiva, finalActiva] = await Promise.all([
    itemIds.length
      ? leer(
          supabase
            .from("informes_calidad")
            .select("id, folio, aprobado, planeacion_item_id, elaborado_en, descripcion, categoria, cantidad, entrega_id, entrega_parte_id")
            .in("planeacion_item_id", itemIds)
            .order("elaborado_en", { ascending: false })
            .returns<InformeRow[]>(),
          "informes_calidad"
        )
      : Promise.resolve([] as InformeRow[]),
    getImagenesConGrandePorItem(supabase, itemIds),
    muebleIds.length
      ? leer(
          supabase
            .from("lotes_calidad")
            .select("*")
            .in("planeacion_item_id", muebleIds)
            .order("verificada_en")
            .returns<LoteCalidad[]>(),
          "lotes_calidad"
        )
      : Promise.resolve([] as LoteCalidad[]),
    muebleIds.length
      ? leer(
          supabase
            .from("asignaciones_produccion_resumen")
            .select("planeacion_item_id, equipo, cantidad, entregado, por_verificar")
            .in("planeacion_item_id", muebleIds)
            .is("cancelada_en", null)
            .returns<AsignacionDelMueble[]>(),
          "asignaciones_produccion_resumen"
        )
      : Promise.resolve([] as AsignacionDelMueble[]),
    // Solo decide qué botones se muestran (la regla la aplica la base).
    verificacionProduccionActiva(supabase),
    revisionFinalActiva(supabase),
  ]);

  // Revisión final (ajuste revision_final, hoy apagado): solo de la versión activa.
  const muebleIdsFinal = finalActiva && versionSeleccionada?.es_version_activa ? muebleIds : [];
  const [revisionFinal, rutas, partesFinal] = await Promise.all([
    cargarRevisionFinal(supabase, muebleIdsFinal),
    // De todos los muebles: la pista de procesos sigue su ruta.
    cargarRutas(supabase, muebleIds),
    cargarPartes(supabase, muebleIdsFinal),
  ]);
  const lotesPorMueble = new Map<string, LoteCalidad[]>();
  for (const l of await conLotesDePartes(supabase, (filasLotes ?? []).map(normalizarLote), { itemIds: muebleIds })) {
    if (!l.planeacion_item_id) continue;
    lotesPorMueble.set(l.planeacion_item_id, [...(lotesPorMueble.get(l.planeacion_item_id) ?? []), l]);
  }
  const mueblesPreaprobados = new Set(
    [...lotesPorMueble].filter(([, ls]) => ls.some((l) => l.cantidad > 0)).map(([id]) => id)
  );
  const verificados = evaluablesPorCalidad(items, mueblesPreaprobados, verificacionActiva);

  // Lo que todavía no se puede evaluar dice dónde está en Producción (un
  // componente, lo de su mueble).
  const situaciones = situacionesPorMueble(muebleIds, asignacionesMuebles ?? []);
  const unidadDe = new Map(items.map((i) => [i.id, i.unidad]));
  function situacionDe(item: ItemRow, evaluable: boolean) {
    if (evaluable) return null;
    const raiz = item.tipo_registro === "FU" && item.parent_item_id ? item.parent_item_id : item.id;
    const s = situaciones.get(raiz);
    if (!s) {
      return {
        corto: "En producción",
        detalle: "Producción todavía no preaprueba piezas de su mueble.",
      };
    }
    return textoSituacion(s, unidadDe.get(raiz) ?? item.unidad, raiz !== item.id);
  }

  // Cada item_id agrupa su historial completo, ya ordenado desc (más
  // reciente primero) porque la consulta de arriba ordena por elaborado_en.
  const informesPorItem = new Map<string, InformeRow[]>();
  for (const inf of informes ?? []) {
    const lista = informesPorItem.get(inf.planeacion_item_id) ?? [];
    lista.push(inf);
    informesPorItem.set(inf.planeacion_item_id, lista);
  }

  // Calidad ve todo lo enviado a producción: arriba lo que Producción ya
  // preaprobó (y lo que ya tiene informes); abajo, "en taller", lo demás, donde
  // no puede aprobar pero sí reportar una falla.
  const listos = listosParaCalidad(items, mueblesPreaprobados, new Set(informesPorItem.keys()), verificacionActiva);
  const enTaller = enTallerParaCalidad(items, listos);

  // Muebles con despiece propio (no el sugerido): sus componentes se cobran por las partes del
  // despiece (migración cobro_por_partes), así que se revisan en las entregas, no enteros.
  const despiecesPropios = muebleIds.length
    ? await leer(
        supabase
          .from("despieces_produccion")
          .select("planeacion_item_id")
          .in("planeacion_item_id", muebleIds)
          .eq("igual_a_sugerencia", false)
          .returns<{ planeacion_item_id: string }[]>(),
        "despieces_produccion"
      )
    : [];
  const conDespiecePropio = new Set((despiecesPropios ?? []).map((d) => d.planeacion_item_id));

  const itemsConInforme: ItemCalidadRow[] = items.map((item) => {
    const evaluable = verificados.has(item.id);
    return {
      enTaller: enTaller.has(item.id),
      // Un componente se aprueba con su mueble: completo (con el mueble) o por partes (en las
      // entregas de sus partes). Ya no se aprueba suelto.
      porEntregasDelMueble: item.tipo_registro === "FU" && !!item.parent_item_id,
      porPartes: item.tipo_registro === "MO" && conDespiecePropio.has(item.id),
      id: item.id,
      item_code: item.item_code,
      tipo_registro: item.tipo_registro,
      tipo_material: item.tipo_material,
      modelo: item.modelo,
      descripcion: item.descripcion,
      cantidad_total: item.cantidad_total,
      unidad: item.unidad,
      parent_item_id: item.parent_item_id,
      liberadoEn: item.liberado_en,
      evaluable,
      situacion: situacionDe(item, evaluable),
      lotes: item.tipo_registro === "MO" ? resumirLotes(lotesPorMueble.get(item.id) ?? []) : null,
      lotesPendientes: item.tipo_registro === "MO" ? lotesPorEvaluar(lotesPorMueble.get(item.id) ?? []) : [],
      // Lo aprobado, lo que falta revisar y los folios de cada proceso de su ruta.
      pista:
        item.tipo_registro === "MO" && (lotesPorMueble.get(item.id) ?? []).length > 0
          ? pistaDeProcesos(
              lotesPorMueble.get(item.id) ?? [],
              (informesPorItem.get(item.id) ?? []).map((inf) => ({
                ...inf,
                cantidad: inf.cantidad == null ? null : Number(inf.cantidad),
              })),
              rutas.get(item.id)?.pasos ?? [],
              [...(rutas.get(item.id)?.partes.values() ?? [])],
              Number(item.cantidad_total)
            )
          : null,
      estadoRevision: item.estado_revision,
      motivoCancelacion: item.motivo_cancelacion,
      imagenUrl: imagenesPorItem.get(item.id)?.[0]?.url ?? null,
      imagenGrandeUrl: imagenesPorItem.get(item.id)?.[0]?.urlGrande ?? null,
      informes: (informesPorItem.get(item.id) ?? []).map((inf) => ({
        id: inf.id,
        folio: inf.folio,
        aprobado: inf.aprobado,
        elaborado_en: inf.elaborado_en,
        descripcion: inf.descripcion,
        categoria: inf.categoria,
        cantidad: inf.cantidad == null ? null : Number(inf.cantidad),
      })),
    };
  });

  // Llegó escaneando el QR de un mueble: se muestra solo ese mueble (con sus
  // componentes) para evaluarlo sin buscarlo entre todo el pedido.
  const itemEnfocado = itemParam && esUuid(itemParam) ? itemParam : null;

  // Muebles con piezas listas para la revisión final o con revisiones anteriores.
  const mueblesFinal: MuebleRevisionFinal[] = items
    .filter((i) => i.tipo_registro === "MO" && (!itemEnfocado || i.id === itemEnfocado))
    .flatMap((i) => {
      const resumen = revisionFinal.resumen.get(i.id);
      const revisiones = revisionFinal.revisiones.get(i.id) ?? [];
      if (!resumen || (resumen.listas <= 0 && revisiones.length === 0)) return [];
      const ruta = rutas.get(i.id);
      return [
        {
          id: i.id,
          item_code: i.item_code,
          modelo: i.modelo,
          unidad: i.unidad,
          resumen,
          revisiones,
          // Los guardados de cada parte y del mueble completo: a cualquiera puede regresar lo rechazado.
          pasos: pasosDeTodasLasRutas(
            ruta?.pasos ?? [],
            (partesFinal.get(i.id) ?? []).map((p) => ({ descripcion: p.descripcion, ruta: ruta?.partes.get(p.id) ?? [] }))
          ),
        },
      ];
    });
  const grupoEnfocado = itemEnfocado ? grupoDelItem(itemsConInforme, itemEnfocado) : [];
  const enfoque = itemEnfocado !== null && grupoEnfocado.length > 0;
  // El QR es de un mueble que sigue en taller: se ve, pero no se puede aprobar.
  const enfocadoEnTaller = enfoque && enTaller.has(itemEnfocado);
  const hrefTodoElPedido = `/calidad/pedidos/${id}${
    versionSeleccionada ? `?version=${versionSeleccionada.numero_version}` : ""
  }`;

  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-6 p-4 sm:p-6">
      <MigasPedido pedidoId={id} />
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
          {pedido.numero_pedido}
        </h1>
        <p className="text-sm text-slate-600">
          {pedido.proyectos?.nombre} — {pedido.proyectos?.cliente}
        </p>
        {pedido.fecha_entrega && (
          <p className="mt-1 text-xs font-medium text-slate-500">Entrega: {formatoFechaDMA(pedido.fecha_entrega)}</p>
        )}
      </div>

      {pedido.cancelado_en && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm">
          <p className="font-medium text-rose-800">
            Este pedido fue cancelado el {formatoFechaDMA(pedido.cancelado_en)}
          </p>
          {pedido.motivo_cancelacion && (
            <p className="mt-1 text-rose-700">Motivo: {pedido.motivo_cancelacion}</p>
          )}
        </div>
      )}

      {/* Con una sola versión no hay nada que elegir. */}
      {versiones && versiones.length > 1 && (
        <div className="flex w-fit flex-wrap gap-1 rounded border border-slate-200 bg-slate-50 p-1 text-sm">
          {versiones.map((v) => (
            <Link
              key={v.id}
              href={`/calidad/pedidos/${id}?version=${v.numero_version}`}
              className={`rounded px-3 py-1 font-medium transition-colors ${
                versionSeleccionada?.id === v.id
                  ? "bg-brand-500 text-on-brand shadow-sm"
                  : "text-slate-600 hover:bg-brand-100"
              }`}
            >
              v{v.numero_version}
              {v.es_version_activa ? " (activa)" : ""}
            </Link>
          ))}
        </div>
      )}

      {!versionSeleccionada && (
        <p className="text-sm text-slate-600">Este pedido no tiene versiones.</p>
      )}

      {itemEnfocado && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm text-brand-900">
          {enfocadoEnTaller
            ? "Mostrando el mueble que escaneaste. Sigue en taller: Producción no ha preaprobado sus piezas, así que todavía no se puede aprobar, pero sí puedes reportar una falla."
            : enfoque
              ? "Mostrando el mueble que escaneaste."
              : "Ese mueble todavía no se ha enviado a producción en esta versión, así que no se puede evaluar."}
          <Link href={hrefTodoElPedido} className="font-medium underline-offset-2 hover:underline">
            Ver todo el pedido
          </Link>
        </p>
      )}

      {versionSeleccionada && itemsConInforme.length === 0 && !enfoque && (
        <p className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
          Ningún mueble de este pedido se ha enviado a producción. Cuando se envíe, aparecerá aquí.
        </p>
      )}

      <RevisionFinalSeccion
        muebles={mueblesFinal}
        numeroPedido={pedido.numero_pedido}
        puedeEvaluar={puedeEvaluar && !pedido.cancelado_en}
      />

      {versionSeleccionada && itemsConInforme.length > 0 && (
        <ItemsCalidadTable
          items={enfoque ? grupoEnfocado : itemsConInforme}
          pedidoId={id}
          proyecto={pedido.proyectos?.nombre ?? null}
          puedeEvaluar={puedeEvaluar}
        />
      )}
    </main>
  );
}
