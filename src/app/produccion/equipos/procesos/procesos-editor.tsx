"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { avisar } from "@/components/avisos";
import ConfirmDialog from "@/components/confirm-dialog";
import { useLineaUsuario } from "@/components/catalogo-procesos";
import { mensajeErrorRpc } from "@/lib/produccion/asignaciones";
import { LINEA_LABELS, lineasVisibles, type Linea, type ProcesoCatalogo } from "@/lib/produccion/procesos";
import Modal, {
  estiloBotonPrimario,
  estiloBotonSecundario,
  estiloCampo,
  estiloEtiqueta,
} from "../../asignaciones/modal";

interface Borrador {
  clave: string | null;
  nombre: string;
  linea: Linea;
  activo: boolean;
  esBase: boolean;
}

// Alta y cambios de los procesos de cada línea (RPC guardar_proceso_produccion). Cada quien ve
// y cambia los de su línea; el desarrollador, los de las dos. Un proceso no se borra (las rutas y
// asignaciones lo usan): se desactiva y deja de ofrecerse en rutas y equipos nuevos. Solo uno que nunca se
// usó (un error al darlo de alta) se puede eliminar (RPC eliminar_proceso_produccion).
export default function ProcesosEditor({
  catalogo,
  enUso,
  puedeEditar,
}: {
  catalogo: ProcesoCatalogo[];
  // Procesos que ya están en alguna ruta, asignación, equipo o despiece: no se eliminan.
  enUso: string[];
  puedeEditar: boolean;
}) {
  const router = useRouter();
  const lineas = lineasVisibles(useLineaUsuario());
  const [borrador, setBorrador] = useState<Borrador | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aEliminar, setAEliminar] = useState<ProcesoCatalogo | null>(null);
  const [errorEliminar, setErrorEliminar] = useState<string | null>(null);

  async function eliminar() {
    if (!aEliminar) return;
    setEnviando(true);
    setErrorEliminar(null);
    const { error } = await createClient().rpc("eliminar_proceso_produccion", { p_clave: aEliminar.clave });
    setEnviando(false);
    if (error) {
      setErrorEliminar(mensajeErrorRpc(error.message));
      return;
    }
    avisar(`Proceso "${aEliminar.nombre}" eliminado`);
    setAEliminar(null);
    router.refresh();
  }

  async function guardarProceso(p: {
    clave: string | null;
    nombre: string;
    linea: Linea;
    activo: boolean;
    orden?: number | null;
  }) {
    return createClient().rpc("guardar_proceso_produccion", {
      p_clave: p.clave,
      p_nombre: p.nombre,
      p_linea: p.linea,
      p_activo: p.activo,
      p_orden: p.orden ?? null,
    });
  }

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (!borrador) return;
    setEnviando(true);
    setError(null);
    const { error } = await guardarProceso({ ...borrador, nombre: borrador.nombre.trim() });
    setEnviando(false);
    if (error) {
      setError(mensajeErrorRpc(error.message));
      return;
    }
    avisar(borrador.clave ? "Proceso guardado" : `Proceso "${borrador.nombre.trim()}" agregado`);
    setBorrador(null);
    router.refresh();
  }

  // Sube o baja un proceso: intercambia su orden con el de al lado.
  async function mover(lista: ProcesoCatalogo[], i: number, d: -1 | 1) {
    const a = lista[i];
    const b = lista[i + d];
    if (!a || !b) return;
    setEnviando(true);
    const ordenA = a.orden === b.orden ? a.orden + d : b.orden;
    const r1 = await guardarProceso({ ...a, orden: ordenA });
    const r2 = r1.error ? r1 : await guardarProceso({ ...b, orden: a.orden });
    setEnviando(false);
    if (r2.error) {
      avisar(mensajeErrorRpc(r2.error.message), "error");
      return;
    }
    router.refresh();
  }

  return (
    <>
      {lineas.map((linea) => {
        const lista = catalogo.filter((p) => p.linea === linea).sort((x, y) => x.orden - y.orden);
        return (
          <section key={linea} aria-labelledby={`procesos-${linea}`} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <h2 id={`procesos-${linea}`} className="text-lg font-semibold text-slate-900">
                {LINEA_LABELS[linea]}
              </h2>
              {puedeEditar && (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setBorrador({ clave: null, nombre: "", linea, activo: true, esBase: false });
                  }}
                  className={`${estiloBotonPrimario} text-sm`}
                >
                  Agregar proceso de {LINEA_LABELS[linea]}
                </button>
              )}
            </div>
            {lista.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-600">
                Aún no hay procesos de {LINEA_LABELS[linea]}. Agrega el primero (por ejemplo, Corte o Soldadura) para
                usarlo en las rutas y en los equipos.
              </p>
            ) : (
              <ol className="flex flex-col divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                {lista.map((p, i) => (
                  <li key={p.clave} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                    <span className="w-6 text-right font-semibold tabular-nums text-slate-500">{i + 1}.</span>
                    <span className={`min-w-0 flex-1 font-medium ${p.activo ? "text-slate-900" : "text-slate-400 line-through"}`}>
                      {p.nombre}
                    </span>
                    {!p.activo && <span className="text-xs text-slate-500">Desactivado</span>}
                    {p.es_base && <span className="text-xs text-slate-500">De siempre</span>}
                    {puedeEditar && (
                      <span className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => mover(lista, i, -1)}
                          disabled={i === 0 || enviando}
                          aria-label={`Subir ${p.nombre}`}
                          className="min-h-11 min-w-11 rounded px-2 py-1 text-slate-600 hover:bg-brand-100 disabled:opacity-30 sm:min-h-0 sm:min-w-0"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          onClick={() => mover(lista, i, 1)}
                          disabled={i === lista.length - 1 || enviando}
                          aria-label={`Bajar ${p.nombre}`}
                          className="min-h-11 min-w-11 rounded px-2 py-1 text-slate-600 hover:bg-brand-100 disabled:opacity-30 sm:min-h-0 sm:min-w-0"
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setBorrador({ clave: p.clave, nombre: p.nombre, linea, activo: p.activo, esBase: p.es_base });
                          }}
                          disabled={enviando}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-brand-400 hover:bg-brand-50"
                        >
                          Editar
                        </button>
                        {/* Los 4 de siempre lo muestran apagado: el código depende de ellos (cobro, ruta sugerida). */}
                        <button
                          type="button"
                          onClick={() => {
                            setErrorEliminar(null);
                            setAEliminar(p);
                          }}
                          disabled={enviando || p.es_base || enUso.includes(p.clave)}
                          title={
                            p.es_base
                              ? "Es de los procesos de siempre: no se elimina (de él dependen el cobro y la ruta sugerida)."
                              : enUso.includes(p.clave)
                                ? "Ya se usó en una ruta, equipo o asignación: no se elimina. Desactívalo en Editar."
                                : undefined
                          }
                          className="rounded-md border border-rose-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          Eliminar
                        </button>
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>
        );
      })}

      <ConfirmDialog
        open={!!aEliminar}
        title={`Eliminar "${aEliminar?.nombre ?? ""}"`}
        message="Se borra del catálogo y no se puede deshacer. Solo se puede porque nunca se usó en una ruta, equipo ni asignación."
        confirmLabel="Eliminar"
        destructive
        busy={enviando}
        error={errorEliminar}
        onConfirm={eliminar}
        onCancel={() => !enviando && setAEliminar(null)}
      />

      {borrador && (
        <Modal
          titulo={borrador.clave ? "Editar proceso" : `Nuevo proceso de ${LINEA_LABELS[borrador.linea]}`}
          onCerrar={() => !enviando && setBorrador(null)}
        >
          <form onSubmit={guardar} className="flex flex-col gap-3">
            <label className={estiloEtiqueta}>
              Nombre del proceso
              <input
                required
                maxLength={40}
                value={borrador.nombre}
                onChange={(e) => setBorrador({ ...borrador, nombre: e.target.value })}
                placeholder="Ej. Soldadura"
                className={estiloCampo}
              />
            </label>
            {borrador.clave && (
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={borrador.activo}
                  disabled={borrador.esBase}
                  onChange={(e) => setBorrador({ ...borrador, activo: e.target.checked })}
                />
                Activo (desactivado ya no se ofrece en rutas ni equipos nuevos; lo ya hecho se conserva)
              </label>
            )}
            {borrador.esBase && (
              <p className="text-xs text-slate-500">Los procesos de siempre se pueden renombrar, pero no desactivar.</p>
            )}
            {error && <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setBorrador(null)} disabled={enviando} className={estiloBotonSecundario}>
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
