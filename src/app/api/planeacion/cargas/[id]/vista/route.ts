import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { parsePlaneacionLibro } from "@/lib/planeacion/parser";
import { construirVistaArchivo } from "@/lib/planeacion/vista-excel";
import { claveDeHoja, hojasParaCargar } from "@/lib/planeacion/hojas-carga";
import { validarContenidoExcel } from "@/lib/seguridad/excel";
import { consumirLimite, respuestaLimite, segundosParaReabrir } from "@/lib/seguridad/limite-tasa";
import type { FilaError } from "@/lib/planeacion/types";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * El Excel de una carga de Planeación como se vería en Excel, con las celdas que tienen un error o un
 * aviso marcadas (vista-excel.ts). Se arma de la copia archivada en Storage: sirve para ver un PM ya
 * cargado (`?pedido=` deja solo sus hojas) o un archivo que se rechazó, y corregirlo desde ahí.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });

  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Carga no válida." }, { status: 400 });
  const pedidoId = new URL(request.url).searchParams.get("pedido");

  // Leer un Excel completo es de lo más pesado del servidor: tope por persona.
  const tope = { clave: `vista-pm:${user.id}`, maximo: 60, ventanaSegundos: 600 };
  if (!(await consumirLimite(tope))) {
    return respuestaLimite("Abriste muchos archivos en poco tiempo. Espera unos minutos.", segundosParaReabrir(tope.ventanaSegundos));
  }

  // RLS: solo el personal lee las cargas y su archivo.
  const { data: carga } = await supabase
    .from("cargas_archivo")
    .select("id, nombre_archivo, storage_path, area, estado, errores, cargado_en")
    .eq("id", id)
    .maybeSingle<{
      id: string;
      nombre_archivo: string;
      storage_path: string | null;
      area: string;
      estado: string;
      errores: FilaError[] | null;
      cargado_en: string;
    }>();
  if (!carga || carga.area !== "planeacion") {
    return NextResponse.json({ error: "No se encontró esa carga." }, { status: 404 });
  }
  if (!carga.storage_path) {
    return NextResponse.json({ error: "Esta carga no guardó su archivo." }, { status: 404 });
  }

  const { data: descargado, error: descargaError } = await supabase.storage
    .from("cargas-excel")
    .download(carga.storage_path);
  if (descargaError || !descargado) {
    return NextResponse.json(
      { error: `No se pudo leer el archivo guardado: ${descargaError?.message ?? "no encontrado"}` },
      { status: 404 }
    );
  }
  const buffer = Buffer.from(await descargado.arrayBuffer());
  const contenido = validarContenidoExcel(buffer);
  if (!contenido.ok) return NextResponse.json({ error: contenido.motivo }, { status: 422 });

  const libro = await parsePlaneacionLibro(buffer, { nombreArchivo: carga.nombre_archivo });

  // Las hojas del PM pedido (por su clave de archivo); sin pedido, las que se cargarían.
  let hojas = hojasParaCargar(libro.hojas, true).cargar;
  if (pedidoId) {
    const { data: pedido } = await supabase
      .from("pedidos")
      .select("archivo_origen")
      .eq("id", pedidoId)
      .maybeSingle<{ archivo_origen: string | null }>();
    const delPedido = pedido?.archivo_origen
      ? hojas.filter((h) => claveDeHoja(carga.nombre_archivo, libro.hojas, h) === pedido.archivo_origen)
      : [];
    if (delPedido.length > 0) hojas = delPedido;
  }

  let vista;
  try {
    vista = construirVistaArchivo(libro.workbook, hojas);
  } catch (err) {
    console.error("No se pudo armar la vista del archivo.", err);
    return NextResponse.json({ error: "No se pudo armar la vista del archivo." }, { status: 500 });
  }

  // Errores o avisos de la carga que no son de una celda (número de PM, proyecto que cambió…) y que el
  // visor no muestra ya por su cuenta (los del lector salen arriba de la hoja; aquí pueden venir con
  // "Hoja …:" adelante).
  const delVisor = vista.hojas.flatMap((h) => h.marcas.filter((m) => m.fila <= 0).map((m) => m.mensaje));
  const mensajesGenerales = (carga.errores ?? [])
    .filter((e) => !(e.fila > 0))
    .map((e) => e.mensaje)
    .filter((mensaje) => !delVisor.some((m) => mensaje.endsWith(m)));

  return NextResponse.json({
    cargaId: carga.id,
    nombreArchivo: carga.nombre_archivo,
    estado: carga.estado,
    cargadoEn: carga.cargado_en,
    mensajesGenerales,
    vista,
  });
}
