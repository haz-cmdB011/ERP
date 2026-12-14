import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getPerfilActual, puedeEditarProduccion } from "@/lib/auth/get-perfil";
import { catalogoDeLaPeticion } from "@/lib/produccion/procesos-db";
import ProcesosEditor from "./procesos-editor";

export const metadata: Metadata = { title: "Procesos" };

// Pestaña Procesos de Producción: los procesos de cada línea (Madera y Metal), los que se eligen en las rutas y
// en los equipos. Se dan de alta aquí, no en el código (migración lineas_madera_metal). Antes vivía en
// /produccion/equipos/procesos, que redirige aquí (next.config.ts).
export default async function ProcesosPage() {
  const supabase = await createClient();
  const [perfil, catalogo] = await Promise.all([getPerfilActual(supabase), catalogoDeLaPeticion()]);

  // Los procesos nuevos que ya se usaron (en una ruta, asignación, equipo o despiece) no se pueden eliminar,
  // solo desactivar. Los 4 de siempre nunca se eliminan, así que no se consultan.
  const nuevos = catalogo.filter((p) => !p.es_base).map((p) => p.clave);
  const enUso = new Set<string>();
  if (nuevos.length > 0) {
    const [pasos, asignaciones, equipos, partes] = await Promise.all([
      supabase.from("pasos_ruta_produccion").select("proceso").in("proceso", nuevos).returns<{ proceso: string }[]>(),
      supabase.from("asignaciones_produccion").select("proceso").in("proceso", nuevos).returns<{ proceso: string }[]>(),
      supabase.from("equipos_produccion").select("procesos").overlaps("procesos", nuevos).returns<{ procesos: string[] }[]>(),
      supabase
        .from("partes_despiece")
        .select("procesos_omitidos")
        .overlaps("procesos_omitidos", nuevos)
        .returns<{ procesos_omitidos: string[] | null }[]>(),
    ]);
    // Si una lectura falla, se toman todos como usados: el botón queda apagado y la base decide igual.
    if (pasos.error || asignaciones.error || equipos.error || partes.error) nuevos.forEach((c) => enUso.add(c));
    for (const f of pasos.data ?? []) enUso.add(f.proceso);
    for (const f of asignaciones.data ?? []) enUso.add(f.proceso);
    for (const f of equipos.data ?? []) f.procesos.forEach((c) => enUso.add(c));
    for (const f of partes.data ?? []) (f.procesos_omitidos ?? []).forEach((c) => enUso.add(c));
  }

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Procesos</h1>
          <p className="mt-1 text-base text-slate-500">
            Los procesos por los que pasa un mueble. Su orden es el de la ruta sugerida.
          </p>
        </div>
        <Link
          href="/produccion/equipos"
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700 transition-colors hover:bg-brand-50"
        >
          Ir a Equipos
        </Link>
      </div>
      <ProcesosEditor
        catalogo={[...catalogo]}
        enUso={[...enUso]}
        puedeEditar={puedeEditarProduccion(perfil)}
      />
    </main>
  );
}
