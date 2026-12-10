"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { avisar } from "@/components/avisos";
import { useLineaUsuario } from "@/components/catalogo-procesos";
import {
  encargadosDeEquipo,
  type EncargadoEquipo,
  type EquipoProduccion,
  type Proceso,
} from "@/lib/produccion/asignaciones";
import {
  LINEA_LABELS,
  lineasVisibles,
  nombreProceso,
  procesosDeLineas,
  type Linea,
} from "@/lib/produccion/procesos";
import Modal, {
  estiloBotonPrimario,
  estiloBotonSecundario,
  estiloCampo,
  estiloEtiqueta,
} from "../asignaciones/modal";

type Borrador = Omit<EquipoProduccion, "id" | "linea"> & { id: string | null; linea: Linea };

// La línea de un equipo (antes de la migración lineas_madera_metal todos eran de Madera).
const lineaDe = (e: Pick<EquipoProduccion, "linea">): Linea => e.linea ?? "madera";

// Un equipo nuevo de la línea, con el primer proceso de esa línea ya marcado.
function nuevo(linea: Linea): Borrador {
  const primero = procesosDeLineas([linea])[0]?.clave;
  return {
    id: null,
    nombre: "",
    encargado: null,
    es_planta: false,
    procesos: primero ? [primero] : [],
    activo: true,
    linea,
  };
}

// Catálogo de equipos: alta, edición y desactivación (no se borran: tienen historial de
// asignaciones). Un apartado por línea (Madera, Metal): cada quien ve el de su línea y el
// desarrollador los dos. Un equipo solo hace procesos de su línea (la base lo revisa).
export default function EquiposEditor({
  equipos,
  encargados,
  puedeEditar,
}: {
  equipos: EquipoProduccion[];
  encargados: EncargadoEquipo[];
  puedeEditar: boolean;
}) {
  const router = useRouter();
  const lineas = lineasVisibles(useLineaUsuario());
  const [borrador, setBorrador] = useState<Borrador | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function editar(b: Omit<Borrador, "linea"> & { linea?: Linea }) {
    setBorrador({ ...b, linea: lineaDe(b) });
    setError(null);
  }

  function alternarProceso(p: Proceso) {
    if (!borrador) return;
    const orden = procesosDeLineas([borrador.linea], { incluirInactivos: true }).map((x) => x.clave);
    const procesos = borrador.procesos.includes(p)
      ? borrador.procesos.filter((x) => x !== p)
      : orden.filter((x) => x === p || borrador.procesos.includes(x));
    setBorrador({ ...borrador, procesos });
  }

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (!borrador) return;
    if (borrador.procesos.length === 0) {
      setError("Elige al menos un proceso.");
      return;
    }
    setEnviando(true);
    setError(null);
    const datos = {
      nombre: borrador.nombre.trim(),
      es_planta: borrador.es_planta,
      procesos: borrador.procesos,
      activo: borrador.activo,
    };
    const supabase = createClient();
    // La línea se fija al crearlo; la base revisa que quien guarda pueda operar esa línea.
    const { error } = borrador.id
      ? await supabase.from("equipos_produccion").update(datos).eq("id", borrador.id)
      : await supabase.from("equipos_produccion").insert({ ...datos, linea: borrador.linea });
    setEnviando(false);
    if (error) {
      setError(
        error.code === "23505" ? "Ya existe un equipo con ese nombre." : `No se pudo guardar: ${error.message}`
      );
      return;
    }
    setBorrador(null);
    avisar("Equipo guardado");
    router.refresh();
  }

  const visibles = equipos.filter((e) => lineas.includes(lineaDe(e)));
  const activos = visibles.filter((e) => e.activo).length;
  const planta = visibles.filter((e) => e.es_planta).length;
  const resumen = [
    { valor: visibles.length, etiqueta: "Equipos" },
    { valor: activos, etiqueta: "Activos" },
    { valor: visibles.length - planta, etiqueta: "Maquiladores" },
    { valor: planta, etiqueta: "Planta" },
  ];

  return (
    <>
      <dl className="grid w-full grid-cols-2 gap-3 sm:grid-cols-4">
        {resumen.map((r) => (
          <div key={r.etiqueta} className="min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm">
            <dd className="text-xl font-bold tabular-nums tracking-tight text-slate-900">{r.valor}</dd>
            <dt className="break-words text-xs text-slate-500">{r.etiqueta}</dt>
          </div>
        ))}
      </dl>

      {lineas.map((linea) => {
        const deLinea = visibles.filter((e) => lineaDe(e) === linea);
        const sinProcesos = procesosDeLineas([linea]).length === 0;
        return (
          <section key={linea} aria-labelledby={`equipos-${linea}`} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <h2 id={`equipos-${linea}`} className="text-lg font-semibold text-slate-900">
                {LINEA_LABELS[linea]}
                <span className="ml-2 text-sm font-normal text-slate-500">
                  {deLinea.length} equipo{deLinea.length === 1 ? "" : "s"}
                </span>
              </h2>
              {puedeEditar && (
                <button
                  type="button"
                  onClick={() => editar(nuevo(linea))}
                  disabled={sinProcesos}
                  title={sinProcesos ? `Primero da de alta los procesos de ${LINEA_LABELS[linea]}` : undefined}
                  className={`${estiloBotonPrimario} inline-flex items-center justify-center gap-2 text-sm`}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    className="h-4 w-4"
                    aria-hidden="true"
                  >
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                  Nuevo equipo de {LINEA_LABELS[linea]}
                </button>
              )}
            </div>

            {sinProcesos ? (
              <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-600">
                Aún no hay procesos de {LINEA_LABELS[linea]}. Dalos de alta en{" "}
                <Link href="/produccion/equipos/procesos" className="font-medium text-sky-700 hover:underline">
                  Procesos
                </Link>{" "}
                para crear sus equipos.
              </p>
            ) : deLinea.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-600">
                Aún no hay equipos de {LINEA_LABELS[linea]}.
              </p>
            ) : (
              <ul className="lista-animada grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {deLinea.map((e) => (
                  <TarjetaEquipo
                    key={e.id}
                    equipo={e}
                    encargados={encargados}
                    puedeEditar={puedeEditar}
                    onEditar={() => editar(e)}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}

      {borrador && (
        <Modal
          titulo={borrador.id ? "Editar equipo" : `Nuevo equipo de ${LINEA_LABELS[borrador.linea]}`}
          onCerrar={() => !enviando && setBorrador(null)}
        >
          <form onSubmit={guardar} className="flex flex-col gap-3">
            <label className={estiloEtiqueta}>
              Nombre del equipo
              <input
                required
                maxLength={80}
                value={borrador.nombre}
                onChange={(e) => setBorrador({ ...borrador, nombre: e.target.value })}
                placeholder="Ej. Armado — Juan Pérez"
                className={estiloCampo}
              />
            </label>
            <p className="text-xs text-slate-500">
              El encargado no se captura aquí: se escribe al asignar piezas al equipo y queda guardado en él.
            </p>
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-medium text-slate-700">
                Procesos que hace ({LINEA_LABELS[borrador.linea]})
              </legend>
              {procesosDeLineas([borrador.linea], { incluirInactivos: true })
                .filter((p) => p.activo || borrador.procesos.includes(p.clave))
                .map((p) => (
                  <label key={p.clave} className="flex min-h-11 items-center gap-2 text-sm text-slate-700 sm:min-h-0">
                    <input
                      type="checkbox"
                      checked={borrador.procesos.includes(p.clave)}
                      onChange={() => alternarProceso(p.clave)}
                    />
                    {p.nombre}
                    {!p.activo && <span className="text-xs text-slate-500">(desactivado)</span>}
                  </label>
                ))}
            </fieldset>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={borrador.es_planta}
                onChange={(e) => setBorrador({ ...borrador, es_planta: e.target.checked })}
              />
              Es planta (trabajadores de la empresa)
            </label>
            {borrador.id && (
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={borrador.activo}
                  onChange={(e) => setBorrador({ ...borrador, activo: e.target.checked })}
                />
                Activo (los inactivos no aparecen al asignar; su historial se conserva)
              </label>
            )}
            {error && (
              <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBorrador(null)}
                disabled={enviando}
                className={estiloBotonSecundario}
              >
                Cancelar
              </button>
              <button type="submit" disabled={enviando} className={estiloBotonPrimario}>
                {enviando ? "Guardando…" : "Guardar"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

function TarjetaEquipo({
  equipo: e,
  encargados,
  puedeEditar,
  onEditar,
}: {
  equipo: EquipoProduccion;
  encargados: EncargadoEquipo[];
  puedeEditar: boolean;
  onEditar: () => void;
}) {
  const nombresEncargados = [...(e.encargado ? [e.encargado] : []), ...encargadosDeEquipo(encargados, e.id)].join(
    ", "
  );
  return (
    <li
      className={`group flex flex-col gap-2.5 rounded-xl border p-3 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${
        e.activo ? "border-slate-200 bg-white hover:border-brand-400" : "border-dashed border-slate-300 bg-slate-50"
      }`}
    >
      <div className="flex items-center gap-2.5">
        <span
          className={`grid size-9 shrink-0 place-items-center rounded-full text-sm font-bold ${
            e.activo ? "bg-brand-100 text-brand-800" : "bg-slate-200 text-slate-500"
          }`}
          aria-hidden="true"
        >
          {e.nombre.trim().charAt(0).toUpperCase() || "?"}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className={`truncate text-base font-semibold ${e.activo ? "text-slate-900" : "text-slate-500"}`}>
            {e.nombre}
          </h3>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                e.es_planta ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-700"
              }`}
            >
              {e.es_planta ? "Planta" : "Maquilador"}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 font-medium ${e.activo ? "text-emerald-700" : "text-slate-500"}`}
            >
              <span aria-hidden="true" className={`size-2 rounded-full ${e.activo ? "bg-emerald-500" : "bg-slate-400"}`} />
              {e.activo ? "Activo" : "Inactivo"}
            </span>
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5" aria-label="Procesos">
        {e.procesos.map((p) => (
          <span
            key={p}
            className="rounded-md bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-800 ring-1 ring-inset ring-brand-200"
          >
            {nombreProceso(p)}
          </span>
        ))}
      </div>

      <div className="mt-auto flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
        <p className="min-w-0 truncate text-xs text-slate-600">
          <span className="text-slate-500">Encargado: </span>
          <span className={nombresEncargados ? "font-medium text-slate-800" : "text-slate-400"}>
            {nombresEncargados || "—"}
          </span>
        </p>
        {puedeEditar && (
          <button
            type="button"
            onClick={onEditar}
            aria-label={`Editar ${e.nombre}`}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-brand-400 hover:bg-brand-50 hover:text-brand-800"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-3.5 w-3.5"
              aria-hidden="true"
            >
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
            Editar
          </button>
        )}
      </div>
    </li>
  );
}
