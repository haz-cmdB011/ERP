"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { avisar } from "@/components/avisos";
import { type EquipoProduccion } from "@/lib/produccion/asignaciones";
import { LINEA_LABELS, lineaDeProceso, nombreProceso } from "@/lib/produccion/procesos";
import { estiloCampo } from "./modal";

// Crea un equipo ahí mismo, al asignar, cuando no hay (o falta) uno del proceso: queda con ese proceso y la
// línea del proceso, activo, y se elige solo. Empieza como Maquilador, igual que en Equipos. El resto (encargado, más procesos) se ajusta después en Equipos.
// Va dentro del <form> del modal: por eso no es un <form> propio y su campo no lleva `required` (frenaría
// "Asignar"); el nombre vacío se revisa aquí. La base decide quién puede crearlo (is_produccion y su línea).
export default function CrearEquipoRapido({
  proceso,
  hayEquipos,
  disabled = false,
  alCrear,
}: {
  proceso: string;
  // Ya hay equipos del proceso: el botón es discreto ("Crear otro equipo").
  hayEquipos: boolean;
  disabled?: boolean;
  alCrear: (equipo: EquipoProduccion) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [nombre, setNombre] = useState("");
  const [esPlanta, setEsPlanta] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linea = lineaDeProceso(proceso);
  const etiquetaProceso = nombreProceso(proceso);

  function abrir() {
    setNombre("");
    setEsPlanta(false);
    setError(null);
    setAbierto(true);
  }

  async function crear() {
    const limpio = nombre.trim();
    if (!limpio) return setError("Escribe el nombre del equipo.");
    setEnviando(true);
    setError(null);
    const { data, error } = await createClient()
      .from("equipos_produccion")
      .insert({ nombre: limpio, es_planta: esPlanta, procesos: [proceso], activo: true, linea })
      .select("id, nombre, encargado, es_planta, procesos, activo, linea")
      .single();
    setEnviando(false);
    if (error || !data) {
      setError(
        error?.code === "23505"
          ? "Ya existe un equipo con ese nombre (puede estar desactivado o ser de otro proceso: revísalo en Equipos)."
          : error?.code === "42501"
            ? `No puedes crear equipos de ${LINEA_LABELS[linea]}.`
            : `No se pudo crear: ${error?.message ?? "sin respuesta"}`
      );
      return;
    }
    setAbierto(false);
    avisar(`Equipo "${limpio}" creado`);
    alCrear(data as EquipoProduccion);
  }

  if (!abierto) {
    return hayEquipos ? (
      <button
        type="button"
        onClick={abrir}
        disabled={disabled}
        className="self-start rounded px-1 text-xs font-medium text-slate-600 underline-offset-2 hover:text-slate-900 hover:underline disabled:opacity-40"
      >
        + Crear otro equipo de {etiquetaProceso}
      </button>
    ) : (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
        <span>No hay equipos de {etiquetaProceso}.</span>
        <button
          type="button"
          onClick={abrir}
          disabled={disabled}
          className="min-h-11 rounded-lg border border-amber-300 bg-white px-3 text-sm font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-40"
        >
          Crear equipo aquí
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-slate-300 bg-slate-50 p-3">
      <p className="text-sm font-medium text-slate-800">
        Nuevo equipo de {etiquetaProceso}{" "}
        <span className="font-normal text-slate-500">({LINEA_LABELS[linea]})</span>
      </p>
      <input
        type="text"
        autoFocus
        maxLength={80}
        placeholder="Nombre del equipo"
        aria-label="Nombre del equipo nuevo"
        value={nombre}
        onChange={(e) => setNombre(e.target.value)}
        onKeyDown={(e) => {
          // Enter crea el equipo, no manda la asignación.
          if (e.key === "Enter") {
            e.preventDefault();
            void crear();
          }
        }}
        className={estiloCampo}
      />
      <div className="flex flex-wrap gap-4 text-sm text-slate-700">
        <label className="flex min-h-11 items-center gap-2">
          <input type="radio" name="tipo-equipo-nuevo" checked={esPlanta} onChange={() => setEsPlanta(true)} />
          Planta
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input type="radio" name="tipo-equipo-nuevo" checked={!esPlanta} onChange={() => setEsPlanta(false)} />
          Maquilador
        </label>
      </div>
      {error && <p className="rounded border border-red-200 bg-red-50 p-2 text-xs text-red-700">{error}</p>}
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
          title={!nombre.trim() ? "Escribe el nombre del equipo" : undefined}
          className="min-h-11 rounded-lg bg-slate-900 px-3 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-40"
        >
          {enviando ? "Creando…" : "Crear y elegir"}
        </button>
      </div>
    </div>
  );
}
