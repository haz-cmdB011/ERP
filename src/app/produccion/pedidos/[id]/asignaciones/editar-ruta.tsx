"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { avisar } from "@/components/avisos";
import { mensajeErrorRpc, type Proceso } from "@/lib/produccion/asignaciones";
import { useAgregaPasosMetal, useLineaUsuario } from "@/components/catalogo-procesos";
import {
  LINEA_LABELS,
  catalogoProcesos,
  lineasVisibles,
  nombreProceso,
  usarCatalogo,
  type Linea,
} from "@/lib/produccion/procesos";
import {
  MAX_PASOS,
  etiquetaPaso,
  moverPaso,
  pasosDeLinea,
  pasosParaGuardar,
  procesosParaRuta,
  puedeMover,
  unirLinea,
  type AplicaRuta,
  type PasoRuta,
} from "@/lib/produccion/ruta";
import Modal, { estiloBotonPrimario, estiloBotonSecundario } from "@/app/produccion/asignaciones/modal";

// En el editor cada paso lleva una clave propia: los nuevos aún no tienen id.
interface PasoEditable extends PasoRuta {
  clave: string;
  // Tiene asignaciones vigentes: no se puede quitar ni cruzar con otro que tenga.
  bloqueado: boolean;
}

let siguienteClave = 0;
const nuevaClave = () => `nuevo-${++siguienteClave}`;

// Cambia UNA ruta: la del mueble completo o la de una parte de su despiece (migración
// rutas_por_parte). Son independientes: lo que se agrega aquí no aparece en las demás.
// El orden de los pasos, repetir un proceso (Armado → Barniz → Armado), agregar o quitar.
// Un paso con asignaciones no se quita ni cambia de orden con otro que también tenga (la
// base tampoco lo deja). Guardar exige la versión que se abrió: si alguien cambió alguna
// ruta del mueble antes, se avisa en vez de pisarla.
//
// Los pasos van por línea (Madera y Metal), cada una con su orden y sus procesos. Un usuario de
// una línea solo ve y cambia la suya (al guardar se manda p_linea y la base conserva la otra); el
// desarrollador ve las dos.
export default function EditarRuta({
  itemId,
  descripcion,
  parte,
  conPartes = false,
  alGuardar,
  alElegir,
  ruta,
  version,
  aplica,
  bloqueados,
  className,
  titulo,
  children,
}: {
  itemId: string;
  descripcion: string;
  // La parte cuya ruta se edita; omitida, la del mueble completo.
  parte?: { id: string; descripcion: string };
  // El mueble ya trabajaba por partes con ruta propia (de antes): su ruta puede quedar vacía.
  conPartes?: boolean;
  // Al guardar (por omisión recarga la página del servidor). El carrito lee sus datos aparte.
  alGuardar?: () => void;
  // Mueble todavía sin liberar (carrito): la ruta no se guarda en la base, solo se elige y
  // se manda al liberarlo.
  alElegir?: (pasos: PasoRuta[]) => void;
  ruta: PasoRuta[];
  version: number;
  aplica: AplicaRuta;
  // Por paso de `ruta`: true si tiene asignaciones vigentes.
  bloqueados: boolean[];
  className?: string;
  titulo?: string;
  children?: ReactNode;
}) {
  const router = useRouter();
  const lineaUsuario = useLineaUsuario();
  const lineas = lineasVisibles(lineaUsuario);
  // El administrador de Madera puede sumar pasos de Metal al mueble ya liberado (solo agregar, al final de Metal).
  const agregaMetal = useAgregaPasosMetal() && lineaUsuario === "madera" && !parte && !alElegir;
  const procesosMetal = agregaMetal ? procesosParaRuta(["metal"]) : [];
  const [metalNuevos, setMetalNuevos] = useState<Proceso[]>([]);
  const [abierto, setAbierto] = useState(false);
  const [pasos, setPasos] = useState<PasoEditable[]>([]);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Un usuario de una línea puede dejar la suya vacía si el mueble no la lleva: la base revisa
  // que la ruta completa (con la otra línea) tenga al menos un paso.
  const puedeVaciarse = !!parte || conPartes || !!lineaUsuario;

  function abrir() {
    setPasos(
      ruta.map((p, i) => ({ ...p, clave: p.id ?? nuevaClave(), bloqueado: bloqueados[i] ?? false }))
    );
    setMetalNuevos([]);
    setError(null);
    setAbierto(true);
  }

  // Cada cambio es dentro de una línea (i = posición en esa línea).
  const cambiarLinea = (linea: Linea, cambio: (lista: PasoEditable[]) => PasoEditable[]) =>
    setPasos((prev) => unirLinea(prev, linea, cambio(pasosDeLinea(prev, linea))));
  const mover = (linea: Linea, i: number, d: -1 | 1) => cambiarLinea(linea, (l) => moverPaso(l, i, d));
  const quitar = (linea: Linea, i: number) => cambiarLinea(linea, (l) => l.filter((_, j) => j !== i));
  const agregar = (linea: Linea, proceso: Proceso) =>
    cambiarLinea(linea, (l) => [...l, { id: null, proceso, clave: nuevaClave(), bloqueado: false }]);

  // Todos los procesos activos de la línea se pueden agregar (migración ruta_por_mueble_completo);
  // `aplica` solo decide la sugerida.
  void aplica;

  async function guardar() {
    if (alElegir) {
      alElegir(pasos.map(({ id, proceso }) => ({ id, proceso })));
      setAbierto(false);
      return;
    }
    setEnviando(true);
    setError(null);
    // Con línea, solo la suya: la base reemplaza esa línea y deja la otra como está.
    const { data: nuevaVersion, error } = await createClient().rpc("guardar_ruta_produccion", {
      p_item_id: itemId,
      p_pasos: pasosParaGuardar(lineaUsuario ? pasosDeLinea(pasos, lineaUsuario) : pasos),
      p_version_esperada: version,
      p_parte_id: parte?.id ?? null,
      ...(lineaUsuario ? { p_linea: lineaUsuario } : {}),
    });
    if (error) {
      setEnviando(false);
      setError(mensajeErrorRpc(error.message));
      return;
    }
    // Los pasos de Metal van después, sobre la versión que acaba de dejar la ruta de Madera.
    if (metalNuevos.length > 0) {
      const { error: errorMetal } = await createClient().rpc("agregar_pasos_metal_produccion", {
        p_item_id: itemId,
        p_procesos: metalNuevos,
        p_version_esperada: nuevaVersion,
      });
      if (errorMetal) {
        setEnviando(false);
        setError(`La ruta de Madera se guardó, pero los pasos de Metal no: ${mensajeErrorRpc(errorMetal.message)}`);
        router.refresh();
        return;
      }
    }
    setEnviando(false);
    setAbierto(false);
    avisar(
      metalNuevos.length > 0
        ? `Ruta guardada; a Metal se agregó ${metalNuevos.map(nombreProceso).join(" → ")}`
        : parte
          ? `Ruta de "${parte.descripcion}" guardada`
          : "Ruta del mueble guardada"
    );
    if (alGuardar) alGuardar();
    else router.refresh();
  }

  return (
    <>
      <button
        type="button"
        onClick={abrir}
        title={titulo}
        className={
          className ??
          "rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-semibold text-slate-700 transition-colors hover:border-slate-400"
        }
      >
        {children ?? "Editar ruta"}
      </button>
      {abierto && (
        <Modal
          titulo={parte ? `Ruta de "${parte.descripcion}"` : "Ruta del mueble completo"}
          subtitulo={descripcion}
          onCerrar={() => !enviando && setAbierto(false)}
        >
          <div className="flex flex-col gap-3">
            <p className="text-sm text-slate-600">
              {parte
                ? "Los procesos por los que pasa esta parte, en orden. Solo cambia esta parte: el mueble y las demás partes conservan su ruta."
                : conPartes
                  ? "Lo que se le hace al mueble completo después de lo que ya llevan sus partes. Si todo se hace en ellas, déjala vacía."
                  : "El orden en que el mueble completo pasa por los procesos; cada paso se asigna a un equipo."}{" "}
              Un proceso puede repetirse (Armado → Barniz → Armado) y cada vez se asigna aparte.
            </p>
            {lineas.map((linea) => (
              <CarrilRuta
                key={linea}
                linea={linea}
                titulo={lineas.length > 1 ? LINEA_LABELS[linea] : null}
                pasos={pasosDeLinea(pasos, linea)}
                procesos={procesosParaRuta([linea])}
                enviando={enviando}
                // Sin otro paso en la ruta (y sin poder vaciarse), el último no se quita.
                ultimoFijo={!puedeVaciarse && pasos.length === 1}
                onMover={(i, d) => mover(linea, i, d)}
                onQuitar={(i) => quitar(linea, i)}
                onAgregar={(p) => agregar(linea, p)}
                onProcesoCreado={() => router.refresh()}
              />
            ))}
            {agregaMetal && (
              <section className="flex flex-col gap-2 rounded-lg border border-dashed border-slate-300 p-3">
                <h3 className="text-sm font-semibold text-slate-800">Agregar a Metal</h3>
                <p className="text-xs text-slate-500">
                  Si este mueble necesita un proceso de Metal, agrégalo aquí: se suma al final de su ruta de Metal y lo
                  asigna el área de Metal.
                </p>
                {metalNuevos.length > 0 && (
                  <ol className="flex flex-wrap items-center gap-1.5 text-xs">
                    {metalNuevos.map((p, i) => (
                      <li
                        key={`${p}-${i}`}
                        className="flex items-center gap-1 rounded-full border border-slate-300 bg-white py-0.5 pl-2.5 pr-1 font-medium text-slate-800"
                      >
                        {nombreProceso(p)}
                        <button
                          type="button"
                          onClick={() => setMetalNuevos((l) => l.filter((_, j) => j !== i))}
                          disabled={enviando}
                          aria-label={`No agregar ${nombreProceso(p)}`}
                          className="rounded-full px-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
                {procesosMetal.length === 0 ? (
                  <p className="text-xs text-slate-500">No hay procesos activos de Metal.</p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    {procesosMetal.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setMetalNuevos((l) => [...l, p])}
                        disabled={enviando || metalNuevos.length >= MAX_PASOS}
                        className="rounded-full border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:border-slate-400 disabled:opacity-40"
                      >
                        + {nombreProceso(p)}
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )}
            {error && (
              <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAbierto(false)}
                disabled={enviando}
                className={estiloBotonSecundario}
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={guardar}
                disabled={enviando || (pasos.length === 0 && !puedeVaciarse)}
                className={estiloBotonPrimario}
              >
                {enviando ? "Guardando…" : alElegir ? "Usar esta ruta" : "Guardar ruta"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

// Los pasos de una línea con sus botones (subir, bajar, quitar y agregar sus procesos).
function CarrilRuta({
  linea,
  titulo,
  pasos,
  procesos,
  enviando,
  ultimoFijo,
  onMover,
  onQuitar,
  onAgregar,
  onProcesoCreado,
}: {
  linea: Linea;
  // "Madera" o "Metal" cuando se ven las dos; null con una sola.
  titulo: string | null;
  pasos: PasoEditable[];
  procesos: Proceso[];
  enviando: boolean;
  ultimoFijo: boolean;
  onMover: (i: number, d: -1 | 1) => void;
  onQuitar: (i: number) => void;
  onAgregar: (p: Proceso) => void;
  // Se creó un proceso nuevo en el catálogo (para recargar el catálogo del servidor).
  onProcesoCreado: () => void;
}) {
  const lleno = pasos.length >= MAX_PASOS;
  return (
    <section className="flex flex-col gap-2">
      {titulo && <h3 className="text-sm font-semibold text-slate-800">{titulo}</h3>}
      {pasos.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 p-3 text-center text-sm text-slate-500">
          Sin pasos.
        </p>
      ) : (
        <ol className="flex flex-col divide-y divide-slate-100 rounded-lg border border-slate-200">
          {pasos.map((p, i) => (
            <li key={p.clave} className="flex items-center gap-2 px-3 py-2 text-sm">
              <span className="w-6 text-right font-semibold tabular-nums text-slate-500">{i + 1}.</span>
              <span className="flex-1 font-medium text-slate-900">
                {etiquetaPaso(pasos, i)}
                {p.bloqueado && <span className="ml-2 text-xs font-normal text-slate-500">con asignaciones</span>}
              </span>
              <button
                type="button"
                onClick={() => onMover(i, -1)}
                disabled={!puedeMover(pasos, i, -1) || enviando}
                title={i > 0 && !puedeMover(pasos, i, -1) ? "Los dos pasos tienen asignaciones: no cambian de orden" : undefined}
                aria-label={`Subir ${etiquetaPaso(pasos, i)}`}
                className="rounded px-2 py-1 text-slate-600 hover:bg-brand-100 disabled:opacity-30"
              >
                ↑
              </button>
              <button
                type="button"
                onClick={() => onMover(i, 1)}
                disabled={!puedeMover(pasos, i, 1) || enviando}
                title={
                  i < pasos.length - 1 && !puedeMover(pasos, i, 1)
                    ? "Los dos pasos tienen asignaciones: no cambian de orden"
                    : undefined
                }
                aria-label={`Bajar ${etiquetaPaso(pasos, i)}`}
                className="rounded px-2 py-1 text-slate-600 hover:bg-brand-100 disabled:opacity-30"
              >
                ↓
              </button>
              <button
                type="button"
                onClick={() => onQuitar(i)}
                disabled={p.bloqueado || ultimoFijo || enviando}
                title={p.bloqueado ? "Tiene asignaciones: cancélalas antes de quitar el paso" : undefined}
                className="rounded px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-30"
              >
                Quitar
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-600">
          {procesos.length === 0 ? "No hay procesos activos de esta línea." : "Agregar paso:"}
        </span>
        {procesos.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onAgregar(p)}
            disabled={lleno || enviando}
            className="rounded-full border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:border-slate-400 disabled:opacity-40"
          >
            + {nombreProceso(p)}
          </button>
        ))}
        <NuevoProceso
          linea={linea}
          disabled={lleno || enviando}
          alCrear={(clave) => {
            onAgregar(clave);
            onProcesoCreado();
          }}
        />
      </div>
      {lleno && <p className="text-xs text-slate-500">Cada línea llega a {MAX_PASOS} pasos como máximo.</p>}
    </section>
  );
}

// Crea un proceso de la línea ahí mismo, desde la ruta, y lo agrega como paso. Queda en el catálogo (pestaña
// Procesos) al final de su línea; se renombra, ordena o desactiva allá. La base decide quién puede crearlo
// (guardar_proceso_produccion: Producción y su línea) y rechaza un nombre repetido.
function NuevoProceso({
  linea,
  disabled,
  alCrear,
}: {
  linea: Linea;
  disabled: boolean;
  alCrear: (clave: string) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [nombre, setNombre] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function crear() {
    const limpio = nombre.trim();
    if (!limpio) return setError("Escribe el nombre del proceso.");
    setEnviando(true);
    setError(null);
    const { data, error } = await createClient().rpc("guardar_proceso_produccion", {
      p_clave: null,
      p_nombre: limpio,
      p_linea: linea,
      p_activo: true,
    });
    setEnviando(false);
    if (error || typeof data !== "string") {
      setError(error ? mensajeErrorRpc(error.message) : "No se pudo crear el proceso.");
      return;
    }
    // Se suma al catálogo de esta pestaña para que su nombre salga ya; al recargar llega el de la base.
    const otros = catalogoProcesos();
    const orden = Math.max(0, ...otros.filter((p) => p.linea === linea).map((p) => p.orden)) + 1;
    usarCatalogo([...otros, { clave: data, nombre: limpio, linea, orden, activo: true, es_base: false }]);
    setAbierto(false);
    setNombre("");
    avisar(`Proceso "${limpio}" creado y agregado a la ruta`);
    alCrear(data);
  }

  if (!abierto) {
    return (
      <button
        type="button"
        onClick={() => {
          setNombre("");
          setError(null);
          setAbierto(true);
        }}
        disabled={disabled}
        className="rounded-full border border-dashed border-slate-300 px-3 py-1 text-xs font-medium text-slate-600 hover:border-slate-500 hover:text-slate-900 disabled:opacity-40"
      >
        + Nuevo proceso de {LINEA_LABELS[linea]}
      </button>
    );
  }

  return (
    <div className="flex w-full flex-col gap-2 rounded-lg border border-slate-300 bg-slate-50 p-2">
      <input
          type="text"
          autoFocus
          maxLength={60}
          placeholder={`Nombre del proceso de ${LINEA_LABELS[linea]}`}
          aria-label={`Nombre del proceso nuevo de ${LINEA_LABELS[linea]}`}
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void crear();
            }
          }}
          className="min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
        />
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => setAbierto(false)}
          disabled={enviando}
          className="min-h-11 rounded-lg px-3 text-sm text-slate-600 hover:bg-slate-100"
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={crear}
          disabled={enviando || !nombre.trim()}
          title={!nombre.trim() ? "Escribe el nombre del proceso" : undefined}
          className="min-h-11 rounded-lg bg-slate-900 px-3 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-40"
        >
          {enviando ? "Creando…" : "Crear y agregar"}
        </button>
      </div>
      {error && <p className="rounded border border-red-200 bg-red-50 p-2 text-xs text-red-700">{error}</p>}
    </div>
  );
}
