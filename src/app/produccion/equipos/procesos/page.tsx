import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getPerfilActual, puedeEditarProduccion } from "@/lib/auth/get-perfil";
import { catalogoDeLaPeticion } from "@/lib/produccion/procesos-db";
import ProcesosEditor from "./procesos-editor";

export const metadata: Metadata = { title: "Procesos" };

// Los procesos de cada línea (Madera y Metal): los que se eligen en las rutas y en los equipos.
// Se dan de alta aquí, no en el código (migración lineas_madera_metal).
export default async function ProcesosPage() {
  const supabase = await createClient();
  const [perfil, catalogo] = await Promise.all([getPerfilActual(supabase), catalogoDeLaPeticion()]);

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
          Volver a Equipos
        </Link>
      </div>
      <ProcesosEditor
        catalogo={[...catalogo]}
        puedeEditar={puedeEditarProduccion(perfil)}
      />
    </main>
  );
}
