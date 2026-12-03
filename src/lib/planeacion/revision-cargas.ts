import type { SupabaseClient } from "@supabase/supabase-js";
import { paginarTodo } from "@/lib/supabase/paginar";
import { enLotes } from "./cancelados-db";

/**
 * Qué PM necesitan atención en la lista de Pedidos: los que se cargaron con avisos del Excel
 * (cargas_archivo.errores con algo en su versión activa). Se revisan y corrigen en su pestaña Excel.
 */

/** Ids de los PM cuya versión activa se cargó con avisos (de todos, o solo de `entre`). */
export async function pedidosConAvisos(supabase: SupabaseClient, entre?: string[]): Promise<Set<string>> {
  // Solo la presencia: traer los avisos de todos los PM pesaría demasiado para la lista.
  const consulta = () =>
    supabase
      .from("pedido_versiones")
      .select("pedido_id, cargas_archivo:carga_id!inner(id)")
      .eq("es_version_activa", true)
      .not("cargas_archivo.errores", "is", null)
      .neq("cargas_archivo.errores", "[]");
  if (entre) {
    const ids = new Set<string>();
    for (const lote of enLotes(entre)) {
      const { data, error } = await consulta().in("pedido_id", lote);
      if (error) throw new Error(`No se pudieron leer los pedidos con avisos: ${error.message}`);
      for (const f of data ?? []) ids.add(f.pedido_id);
    }
    return ids;
  }
  const filas = await paginarTodo<{ pedido_id: string }>(
    (desde, hasta) => consulta().order("pedido_id").order("id").range(desde, hasta),
    { contexto: "los pedidos con avisos" }
  );
  return new Set(filas.map((f) => f.pedido_id));
}
