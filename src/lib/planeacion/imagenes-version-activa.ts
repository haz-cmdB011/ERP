import type { SupabaseClient } from "@supabase/supabase-js";
import { paginarTodo } from "@/lib/supabase/paginar";
import { enLotes } from "./cancelados-db";

/**
 * Imágenes de la versión activa de un PM, por fila del Excel. La copia archivada de cada carga se
 * guarda sin imágenes (ver quitarImagenesDelExcel), así que al volver a cargar un PM corregido desde
 * esa copia sus muebles se quedan con las fotos que ya tenían: las celdas corregidas no mueven filas.
 */
export async function imagenesDeVersionActiva(
  supabase: SupabaseClient,
  archivoOrigen: string
): Promise<Map<number, string[]>> {
  const porFila = new Map<number, string[]>();
  const { data: pedido } = await supabase
    .from("pedidos")
    .select("id")
    .eq("archivo_origen", archivoOrigen)
    .is("eliminado_definitivo_en", null)
    .maybeSingle<{ id: string }>();
  if (!pedido) return porFila;

  const { data: activa } = await supabase
    .from("pedido_versiones")
    .select("id")
    .eq("pedido_id", pedido.id)
    .eq("es_version_activa", true)
    .maybeSingle<{ id: string }>();
  if (!activa) return porFila;

  const items = await paginarTodo<{ id: string; fila_excel_origen: number | null }>(
    (desde, hasta) =>
      supabase
        .from("planeacion_items")
        .select("id, fila_excel_origen")
        .eq("pedido_version_id", activa.id)
        .order("id")
        .range(desde, hasta),
    { contexto: "los ítems de la versión activa" }
  );
  const filaDe = new Map(items.flatMap((i) => (i.fila_excel_origen ? [[i.id, i.fila_excel_origen] as const] : [])));

  const imagenes: { planeacion_item_id: string; storage_path: string; orden: number }[] = [];
  for (const lote of enLotes([...filaDe.keys()])) {
    const { data, error } = await supabase
      .from("planeacion_item_imagenes")
      .select("planeacion_item_id, storage_path, orden")
      .in("planeacion_item_id", lote);
    if (error) throw new Error(`No se pudieron leer las imágenes de la versión activa: ${error.message}`);
    imagenes.push(...(data ?? []));
  }
  imagenes.sort((a, b) => a.orden - b.orden);
  for (const img of imagenes) {
    const fila = filaDe.get(img.planeacion_item_id);
    if (!fila) continue;
    porFila.set(fila, [...(porFila.get(fila) ?? []), img.storage_path]);
  }
  return porFila;
}
