import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { esLinea, usarCatalogo, catalogoProcesos, type ProcesoCatalogo } from "./procesos";

// Lee el catálogo de procesos y lo deja listo para las etiquetas (usarCatalogo). Si la tabla
// aún no existe (migración lineas_madera_metal sin aplicar) o falla la lectura, quedan los 4 de
// base: nada se rompe.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- sin tipos generados de la base
export async function leerCatalogoProcesos(supabase: SupabaseClient<any>): Promise<readonly ProcesoCatalogo[]> {
  const { data, error } = await supabase
    .from("procesos_produccion")
    .select("clave, nombre, linea, orden, activo, es_base");
  if (error || !data) {
    usarCatalogo(null);
    return catalogoProcesos();
  }
  usarCatalogo(
    data
      .filter((p) => esLinea(p.linea))
      .map((p) => ({
        clave: String(p.clave),
        nombre: String(p.nombre),
        linea: p.linea,
        orden: Number(p.orden ?? 0),
        activo: p.activo !== false,
        es_base: p.es_base === true,
      }))
  );
  return catalogoProcesos();
}

// Una lectura por petición: el layout y la página la comparten. Llamarla antes de usar etiquetas
// o listas de procesos en un componente de servidor (layout y página se arman en paralelo).
export const catalogoDeLaPeticion = cache(async (): Promise<readonly ProcesoCatalogo[]> => {
  const supabase = await createClient();
  return leerCatalogoProcesos(supabase);
});
