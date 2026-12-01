import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { cargarRecibosPorLlegar } from "@/lib/estimaciones/por-llegar-db";
import type { ResumenArea } from "@/lib/estimaciones/por-llegar";
import { money } from "@/lib/estimaciones/motor-precio";
import { AREA_RECIBO_LABELS } from "@/lib/estimaciones/discrepancias-db";

function plural(n: number, uno: string, varios: string): string {
  return `${n.toLocaleString("es-MX")} ${n === 1 ? uno : varios}`;
}

// Cada área se reconoce por su icono (los mismos de "Nuevo recibo"), no por un color.
const ICONO_AREA: Record<string, React.ReactNode> = {
  acabados: <path d="M18 3l3 3-9 9-3-3zM9 12c-2.5 0-4 1.5-4 4 0 1.5-1 2.5-2 3 3 1 7 .5 8-3 .3-1-.5-2.5-2-4z" />,
  armado: <path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z" />,
};

// Una fila del bloque: icono a la izquierda y, a la derecha, el detalle del área.
function FilaArea({ r }: { r: ResumenArea }) {
  const hay = r.renglones > 0;
  const calidad = r.enCalidad > 0 && (
    <span className="text-xs text-amber-700">
      {r.enRevision > 0
        ? `${plural(r.enRevision, "unidad espera", "unidades esperan")} la revisión de Calidad (${plural(r.enCalidad, "mueble", "muebles")})`
        : `${plural(r.enCalidad, "mueble entregado", "muebles entregados")} a Calidad`}
    </span>
  );
  return (
    <Link
      href={`/estimaciones/por-llegar#${r.area}`}
      className="flex items-start gap-3 py-3 transition-colors hover:bg-slate-50"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="mt-0.5 h-6 w-6 shrink-0 text-brand-700"
        aria-hidden="true"
      >
        {ICONO_AREA[r.area]}
      </svg>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
          <span className="text-base font-medium text-slate-900 mob:font-serif mob:text-lg">
            Trabajo de {AREA_RECIBO_LABELS[r.area].toLowerCase()}
          </span>
          {hay && (
            <span className="text-xl font-semibold tabular-nums tracking-tight text-slate-900">
              {money(r.importe)}
              {r.sinPrecio > 0 && <span className="ml-1 text-sm font-normal text-slate-500">+ sin precio</span>}
            </span>
          )}
        </span>
        {hay ? (
          <>
            <span className="text-xs text-slate-500">Aprobado por Calidad, listo para cobrar</span>
            <span className="text-sm text-slate-700">
              {plural(r.muebles, "mueble", "muebles")}
              {r.componentes > 0 && ` y ${plural(r.componentes, "componente", "componentes")}`} ·{" "}
              {r.recibosMinimos === 1 ? "falta al menos 1 recibo" : `faltan al menos ${r.recibosMinimos} recibos`}
            </span>
            <span className="truncate font-mono text-xs text-slate-500">O.T. {r.ots.join(", ")}</span>
            {r.sinPrecio > 0 && (
              <span className="text-xs text-amber-700">
                {plural(r.sinPrecio, "modelo", "modelos")} sin precio de referencia: no se pudo estimar su importe
              </span>
            )}
            {calidad}
          </>
        ) : (
          <>
            <span className="text-sm text-slate-500">Todavía no hay trabajo aprobado por cobrar</span>
            {calidad}
          </>
        )}
      </span>
    </Link>
  );
}

// Bloque del panel de Estimaciones: lo que Calidad ya aprobó y todavía no se cobra.
export default async function ResumenPorLlegar() {
  const supabase = await createClient();
  const { resumen, error } = await cargarRecibosPorLlegar(supabase);

  return (
    <section
      aria-labelledby="por-llegar-titulo"
      className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm mob:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="por-llegar-titulo" className="text-lg font-semibold text-slate-900">
            Recibos por llegar
          </h2>
          <p className="text-xs text-slate-500">
            Trabajo de los equipos externos que Calidad ya aprobó y que todavía no tiene recibo. El importe es
            aproximado: usa el último precio que se pagó por ese mueble.
          </p>
        </div>
        <Link href="/estimaciones/por-llegar" className="rounded-lg bg-brand-100 px-3 py-1.5 text-sm font-semibold text-brand-900 transition-colors hover:bg-brand-200">
          Ver mueble por mueble
        </Link>
      </div>
      {error ? (
        <p className="text-sm text-rose-700">No se pudo calcular: {error}</p>
      ) : (
        <div className="flex flex-col divide-y divide-slate-200 border-t border-slate-200">
          {resumen.map((r) => (
            <FilaArea key={r.area} r={r} />
          ))}
        </div>
      )}
    </section>
  );
}

export function ResumenPorLlegarCargando() {
  return (
    <section
      aria-label="Recibos por llegar"
      className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <span className="text-base font-semibold text-slate-900">Recibos por llegar</span>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="h-24 animate-pulse rounded-lg bg-slate-100" />
        <div className="h-24 animate-pulse rounded-lg bg-slate-100" />
      </div>
    </section>
  );
}
