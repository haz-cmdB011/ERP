import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { parsePlaneacionLibro } from "@/lib/planeacion/parser";
import { construirVistaArchivo, type VistaArchivo } from "@/lib/planeacion/vista-excel";
import type { FilaError, PlaneacionItemParsed } from "@/lib/planeacion/types";
import {
  comprimirImagenGrande,
  comprimirImagenItem,
  quitarImagenesDelExcel,
} from "@/lib/planeacion/optimizar-almacenamiento";
import { createHash } from "node:crypto";
import { rutaImagenGrande, rutaImagenPorContenido } from "@/lib/compartido/imagenes";
import { validarContenidoExcel } from "@/lib/seguridad/excel";
import { consumirLimite, respuestaLimite, segundosParaReabrir } from "@/lib/seguridad/limite-tasa";
import { claveDeHoja, hojasParaCargar } from "@/lib/planeacion/hojas-carga";
import { pmsDeLasHojas } from "@/lib/planeacion/numero-pm";
import { validarItemsParaRecibos } from "@/lib/planeacion/validar-para-recibos";
import { analizarImpactoCarga, versionSinCambios, type HojaParaImpacto } from "@/lib/planeacion/impacto-db";
import { aplicarEdiciones, ErrorEdicion, leerEdiciones } from "@/lib/planeacion/editar-excel";
import { imagenesDeVersionActiva } from "@/lib/planeacion/imagenes-version-activa";

export const runtime = "nodejs";
// Un Excel grande (muchas imágenes que se comprimen y suben por tandas) tarda.
export const maxDuration = 300;

const MAX_FILE_BYTES = 40 * 1024 * 1024; // 40 MB
// .xlsm (Excel con macros) tiene el mismo formato interno que .xlsx: se lee
// igual y las macros simplemente se ignoran (no se ejecutan).
const ALLOWED_EXTENSIONS = [".xlsx", ".xlsm"];
const CONTENT_TYPE_EXCEL: Record<string, string> = {
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xlsm": "application/vnd.ms-excel.sheet.macroEnabled.12",
};
const BUCKET_IMAGENES_ITEMS = "planeacion-item-imagenes";

type ItemParaIngesta = Omit<PlaneacionItemParsed, "imagenes"> & {
  imagen_paths: string[];
};

// Un PM (una hoja del Excel) ya ingerido; los campos de la versión vienen
// del RPC ingest_planeacion_version.
interface PedidoCargado {
  hoja: string;
  numero_pedido: string;
  filas: number;
  pedido_id: string;
  pedido_version_id: string;
  numero_version: number;
  items_mo: number;
  items_fu: number;
  // El PM ya existía con otro proyecto o cliente (ej. un error de dedo que se
  // corrigió en el Excel): quedó con el de esta versión.
  proyecto_anterior: { nombre: string; cliente: string } | null;
  // El archivo ya se había subido con los mismos ítems: no se creó versión
  // (numero_version es la activa).
  sin_cambios?: boolean;
}

// Cuántos ítems suben sus imágenes al mismo tiempo. Subirlas todas de golpe
// (un Excel grande trae cientos) agota las conexiones de Storage a la base
// de datos: "Too many connections issued to the database".
const SUBIDAS_SIMULTANEAS = 4;
const REINTENTOS_SUBIDA = 4;

// Como Promise.all(items.map(fn)), pero con a lo más `limite` en curso.
async function mapConLimite<T, R>(
  items: T[],
  limite: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const resultados = new Array<R>(items.length);
  let siguiente = 0;
  const trabajadores = Array.from({ length: Math.min(limite, items.length) }, async () => {
    while (siguiente < items.length) {
      const i = siguiente++;
      resultados[i] = await fn(items[i]);
    }
  });
  await Promise.all(trabajadores);
  return resultados;
}

// Sube a Storage reintentando con espera creciente: la saturación de
// conexiones es pasajera, así que un error aislado no debe tirar la carga.
async function subirConReintentos(
  supabase: Awaited<ReturnType<typeof createClient>>,
  path: string,
  cuerpo: Buffer,
  contentType: string
): Promise<{ message: string } | null> {
  let ultimoError: { message: string } | null = null;
  for (let intento = 0; intento < REINTENTOS_SUBIDA; intento++) {
    if (intento > 0) {
      await new Promise((r) => setTimeout(r, 500 * 2 ** (intento - 1)));
    }
    const { error } = await supabase.storage
      .from(BUCKET_IMAGENES_ITEMS)
      // upsert: un intento anterior pudo haber subido el archivo aunque
      // respondiera con error. El archivo nunca cambia (su nombre es su
      // huella), así que el navegador puede guardarlo en caché un año.
      .upload(path, cuerpo, { contentType, upsert: true, cacheControl: "31536000" });
    if (!error) return null;
    ultimoError = error;
  }
  return ultimoError;
}

// Imágenes ya resueltas en esta petición, por huella: el mismo mueble suele
// repetirse en varias filas (y en varias hojas), y así se procesa una vez
// aunque dos ítems la pidan al mismo tiempo.
type ImagenesResueltas = Map<string, Promise<string | null>>;

// Deja en Storage una imagen del Excel y devuelve su ruta (null si no es una
// foto válida). Si ya estaba (otra versión u otro PM con la misma imagen), no
// la comprime ni la sube otra vez: comprimir con sharp es lo que más CPU gasta
// del servidor.
async function resolverImagen(
  supabase: Awaited<ReturnType<typeof createClient>>,
  original: { buffer: Buffer; extension: string },
  huella: string,
  fila: number
): Promise<string | null> {
  // Casi todas quedan en WebP (ver comprimirImagenItem); si existe, ya se hizo.
  const rutaWebp = rutaImagenPorContenido(huella, "webp");
  const { data: yaEsta } = await supabase.storage.from(BUCKET_IMAGENES_ITEMS).exists(rutaWebp);
  if (yaEsta) return rutaWebp;

  // La miniatura (la de las tablas y el visor) se redimensiona antes de
  // subir (ver comprimirImagenItem): el original embebido en el Excel puede
  // pesar varios cientos de KB.
  const imagen = await comprimirImagenItem(original.buffer, original.extension);
  // Formato que no es una foto válida (ver comprimirImagenItem): se omite.
  if (!imagen) return null;
  const path = rutaImagenPorContenido(huella, imagen.extension);

  // La versión grande va primero: si la miniatura existe, la grande ya se
  // intentó (la revisión de arriba solo mira la miniatura). Es un extra: si no
  // se pudo generar o subir, la carga sigue y se usará la miniatura.
  const grande = await comprimirImagenGrande(original.buffer);
  if (grande) {
    await subirConReintentos(supabase, rutaImagenGrande(path), grande, "image/webp");
  }
  const error = await subirConReintentos(
    supabase,
    path,
    imagen.buffer,
    `image/${imagen.extension === "jpg" ? "jpeg" : imagen.extension}`
  );
  if (error) {
    throw new Error(`No se pudo subir una imagen de la fila ${fila}: ${error.message}`);
  }
  return path;
}

// Las imágenes extraídas por el parser traen el buffer binario en memoria
// (no son jsonb-safe): se suben a Storage aquí, antes de llamar al RPC de
// ingestión, que solo recibe las rutas resultantes.
async function subirImagenesDeItems(
  supabase: Awaited<ReturnType<typeof createClient>>,
  items: PlaneacionItemParsed[],
  resueltas: ImagenesResueltas
): Promise<ItemParaIngesta[]> {
  return mapConLimite(items, SUBIDAS_SIMULTANEAS, async ({ imagenes, ...resto }) => {
    const imagenPaths: string[] = [];
    // Las imágenes de un mismo ítem, una tras otra.
    for (const imagenOriginal of imagenes) {
      const huella = createHash("sha256").update(imagenOriginal.buffer).digest("hex");
      let ruta = resueltas.get(huella);
      if (!ruta) {
        ruta = resolverImagen(supabase, imagenOriginal, huella, resto.fila_excel_origen);
        resueltas.set(huella, ruta);
      }
      const path = await ruta;
      if (path) imagenPaths.push(path);
    }
    return { ...resto, imagen_paths: imagenPaths };
  });
}

// Supabase Storage rechaza keys con acentos, espacios u otros caracteres
// fuera de [A-Za-z0-9._-]. El nombre original se conserva tal cual en
// cargas_archivo.nombre_archivo (columna de texto, sin esa restricción);
// esto solo sanitiza la ruta física del objeto en el bucket.
function extensionDe(nombre: string): string {
  return nombre.slice(nombre.lastIndexOf(".")).toLowerCase();
}

function sanitizarNombreArchivo(nombre: string): string {
  const normalizado = nombre
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, ""); // quita acentos
  return normalizado.replace(/[^A-Za-z0-9._-]+/g, "_");
}

export async function POST(request: Request) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  }

  // Antes de descargar o analizar nada: solo Planeación (o desarrollador) carga
  // pedidos. La base lo exige igual al guardar, pero así una cuenta sin permiso no
  // gasta CPU del servidor analizando un Excel de hasta 40 MB.
  const { data: puedeCargar } = await supabase.rpc("is_planeacion");
  if (!puedeCargar) {
    return NextResponse.json({ error: "Tu usuario no tiene permiso para cargar pedidos." }, { status: 403 });
  }

  // El navegador sube el Excel directo a Storage (carpeta "entrantes/") y
  // aquí solo llega su ruta: Vercel rechaza cuerpos de más de 4.5 MB, y un
  // Excel con muchas imágenes los pasa fácilmente (el navegador lo veía
  // como "error de red"). Se acepta también el archivo en el cuerpo
  // (multipart) para archivos chicos / desarrollo local.
  let nombreArchivo: string;
  let tamanoBytes: number;
  let buffer: Buffer;
  let rutaEntrante: string | null = null;
  // La persona ya vio qué trabajo en marcha deja atrás la versión nueva y
  // confirmó cargarla (ver el aviso 409 más abajo).
  let confirmarImpacto = false;
  // Qué decidió la persona sobre las hojas ocultas con formato de PM: subirlas
  // (true), solo las visibles (false) o aún no se le preguntó (null).
  let incluirOcultas: boolean | null = null;

  const esJson = (request.headers.get("content-type") ?? "").includes("application/json");
  const body = esJson ? await request.json().catch(() => null) : null;
  const rutaEnCuerpo = typeof body?.storagePath === "string" ? body.storagePath : "";
  const nombreEnCuerpo = typeof body?.nombreArchivo === "string" ? body.nombreArchivo : "";
  // Volver a cargar un archivo ya subido (su copia archivada en cargas_archivo), con las celdas que la
  // persona corrigió en el visor. Es lo que usa "Corregir" en un pedido o en un archivo rechazado.
  const desdeCarga = typeof body?.desdeCarga === "string" ? body.desdeCarga : "";
  // Celdas corregidas en el visor: se aplican al Excel antes de leerlo (ver editar-excel.ts).
  const edicionesLeidas = leerEdiciones(body?.ediciones);
  if ("error" in edicionesLeidas) {
    return NextResponse.json({ error: edicionesLeidas.error }, { status: 400 });
  }
  const ediciones = edicionesLeidas;
  // Solo estas hojas (las del PM que se corrige desde su página): las demás del archivo no se tocan.
  const soloHojas: string[] | null =
    desdeCarga && Array.isArray(body?.soloHojas) && body.soloHojas.every((h: unknown) => typeof h === "string")
      ? (body.soloHojas as string[]).slice(0, 50)
      : null;
  if (desdeCarga) {
    if (!/^[0-9a-f-]{36}$/i.test(desdeCarga)) {
      return NextResponse.json({ error: "Archivo no válido." }, { status: 400 });
    }
    confirmarImpacto = body.confirmarImpacto === true;
    if (typeof body.incluirOcultas === "boolean") incluirOcultas = body.incluirOcultas;
  } else if (esJson) {
    // Solo archivos que el propio usuario subió a su carpeta de entrantes.
    if (!rutaEnCuerpo.startsWith(`${user.id}/entrantes/`) || rutaEnCuerpo.includes("..") || !nombreEnCuerpo) {
      return NextResponse.json({ error: "Archivo no válido." }, { status: 400 });
    }
    // La persona decidió no cargar el archivo que esperaba su confirmación: se
    // quita de "entrantes/" (service role: el usuario no puede borrar en Storage).
    // No cuenta para el tope: no analiza nada.
    if (body.descartar === true) {
      await createAdminClient().storage.from("cargas-excel").remove([rutaEnCuerpo]);
      return NextResponse.json({ ok: true, descartado: true });
    }
    confirmarImpacto = body.confirmarImpacto === true;
    if (typeof body.incluirOcultas === "boolean") incluirOcultas = body.incluirOcultas;
  }

  // Analizar un Excel es lo más pesado del servidor: tope por persona. Cuenta
  // archivos, no envíos: volver a mandar un archivo con lo que la persona
  // decidió (hojas ocultas, trabajo en marcha) va a otro contador, más holgado,
  // para que un archivo con preguntas no gaste el tope de varios.
  // Volver a cargar con correcciones también va al contador holgado: es el mismo archivo.
  const esConfirmacion = confirmarImpacto || incluirOcultas !== null || ediciones.length > 0 || !!desdeCarga;
  const tope = esConfirmacion
    ? { clave: `upload-confirmar:${user.id}`, maximo: 80, ventanaSegundos: 600 }
    : { clave: `upload:${user.id}`, maximo: 40, ventanaSegundos: 600 };
  if (!(await consumirLimite(tope))) {
    // El navegador ya subió el Excel: no se queda suelto en "entrantes/" (la
    // pantalla lo vuelve a subir al reintentar).
    if (rutaEnCuerpo) await createAdminClient().storage.from("cargas-excel").remove([rutaEnCuerpo]);
    const espera = segundosParaReabrir(tope.ventanaSegundos);
    const minutos = Math.max(1, Math.ceil(espera / 60));
    return respuestaLimite(
      `Has cargado muchos archivos en poco tiempo. Espera ${minutos === 1 ? "1 minuto" : `${minutos} minutos`} e inténtalo de nuevo.`,
      espera
    );
  }

  if (desdeCarga) {
    // La copia archivada de una carga de Planeación (RLS: la lee el personal).
    const { data: origen } = await supabase
      .from("cargas_archivo")
      .select("nombre_archivo, storage_path, area")
      .eq("id", desdeCarga)
      .maybeSingle<{ nombre_archivo: string; storage_path: string | null; area: string }>();
    if (!origen || origen.area !== "planeacion" || !origen.storage_path) {
      return NextResponse.json({ error: "No se encontró el archivo de esa carga." }, { status: 404 });
    }
    const { data: descargado, error: descargaError } = await supabase.storage
      .from("cargas-excel")
      .download(origen.storage_path);
    if (descargaError || !descargado) {
      return NextResponse.json(
        { error: `No se pudo leer el archivo guardado: ${descargaError?.message ?? "no encontrado"}` },
        { status: 400 }
      );
    }
    nombreArchivo = origen.nombre_archivo;
    buffer = Buffer.from(await descargado.arrayBuffer());
    tamanoBytes = buffer.length;
  } else if (esJson) {
    nombreArchivo = nombreEnCuerpo;
    const { data: descargado, error: descargaError } = await supabase.storage
      .from("cargas-excel")
      .download(rutaEnCuerpo);
    if (descargaError || !descargado) {
      return NextResponse.json(
        { error: `No se pudo leer el archivo subido: ${descargaError?.message ?? "no encontrado"}` },
        { status: 400 }
      );
    }
    rutaEntrante = rutaEnCuerpo;
    buffer = Buffer.from(await descargado.arrayBuffer());
    tamanoBytes = buffer.length;
  } else {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No se envió ningún archivo." }, { status: 400 });
    }
    nombreArchivo = file.name;
    tamanoBytes = file.size;
    buffer = Buffer.from(await file.arrayBuffer());
  }

  // El original de "entrantes/" ya no se necesita al terminar (se archiva
  // abajo una copia sin imágenes). Service role: Storage no deja borrar al
  // usuario. Si falla, a lo más queda un archivo suelto.
  const limpiarEntrante = async () => {
    if (rutaEntrante) await createAdminClient().storage.from("cargas-excel").remove([rutaEntrante]);
  };

  const extensionValida = ALLOWED_EXTENSIONS.some((ext) =>
    nombreArchivo.toLowerCase().endsWith(ext)
  );
  if (!extensionValida) {
    await limpiarEntrante();
    return NextResponse.json(
      { error: "Formato de archivo no soportado. Solo se aceptan archivos de Excel .xlsx o .xlsm." },
      { status: 400 }
    );
  }

  if (tamanoBytes > MAX_FILE_BYTES) {
    await limpiarEntrante();
    return NextResponse.json(
      { error: `El archivo excede el tamaño máximo permitido (${MAX_FILE_BYTES / (1024 * 1024)} MB).` },
      { status: 400 }
    );
  }

  // Se confía en los bytes, no en la extensión: tiene que ser de verdad un libro
  // de Excel (ZIP con sus partes) y no una bomba de descompresión.
  const contenido = validarContenidoExcel(buffer);
  if (!contenido.ok) {
    await limpiarEntrante();
    return NextResponse.json({ error: contenido.motivo }, { status: 400 });
  }

  // Las celdas corregidas en el visor se escriben en el Excel; desde aquí todo sigue como con un
  // archivo recién subido (se valida, se archiva esta copia corregida y se carga).
  if (ediciones.length > 0) {
    try {
      buffer = await aplicarEdiciones(buffer, ediciones);
    } catch (err) {
      await limpiarEntrante();
      const mensaje = err instanceof ErrorEdicion ? err.message : "No se pudieron aplicar las correcciones al archivo.";
      if (!(err instanceof ErrorEdicion)) console.error("No se pudieron aplicar las correcciones.", err);
      return NextResponse.json({ error: mensaje }, { status: 400 });
    }
    const corregido = validarContenidoExcel(buffer);
    if (!corregido.ok) {
      await limpiarEntrante();
      return NextResponse.json({ error: corregido.motivo }, { status: 400 });
    }
  }

  // A dónde vuelve la pantalla para mandar lo que la persona decida (hojas ocultas, trabajo en
  // marcha): el Excel en "entrantes/" o la carga de la que se toma.
  const reenvio = rutaEntrante ? { storagePath: rutaEntrante } : desdeCarga ? { desdeCarga } : null;

  // 1. Parseo y validación de estructura ANTES de tocar la base de datos.
  //    Usa el buffer ORIGINAL (con imágenes): de ahí es de donde el parser
  //    extrae la imagen de cada fila. Se leen todas las hojas: un mismo
  //    Excel puede traer varios PM (ej. "PEDIDO" y "SDC-1"), uno por hoja.
  const libro = await parsePlaneacionLibro(buffer, { nombreArchivo });

  // Hojas ocultas con formato de PM (ej. "incidencias", "X FECHAS"): suelen ser
  // de apoyo, así que se pregunta si se suben (409, el Excel se queda en
  // "entrantes/"). Sin el archivo en Storage (carga directa) no se puede
  // preguntar y se suben solo las visibles.
  // Al corregir un PM desde su página se cargan solo sus hojas (`soloHojas`): no se pregunta.
  const ocultas = libro.hojas.filter((h) => h.oculta).map((h) => h.nombreHoja);
  if (ocultas.length > 0 && incluirOcultas === null && reenvio && !soloHojas) {
    return NextResponse.json({ requiereConfirmacion: true, hojasOcultas: ocultas, ...reenvio }, { status: 409 });
  }
  const { cargar: hojasCargar, omitidas: ocultasOmitidas } = soloHojas
    ? { cargar: hojasParaCargar(libro.hojas, true).cargar.filter((h) => soloHojas.includes(h.nombreHoja)), omitidas: [] }
    : hojasParaCargar(libro.hojas, incluirOcultas === true);
  // La primera hoja del archivo (la que toma el número de PM del nombre del archivo), aunque se
  // carguen solo algunas.
  const primeraHoja = hojasParaCargar(libro.hojas, incluirOcultas === true || !!soloHojas).cargar[0];

  // El archivo como se vería en Excel, con las celdas con error o aviso
  // marcadas: va en toda respuesta final, haya cargado o no. Si falla, la carga
  // sigue igual, solo sin la vista.
  const vistaArchivo = (): VistaArchivo | null => {
    try {
      return construirVistaArchivo(libro.workbook, hojasCargar.length > 0 ? hojasCargar : libro.hojas);
    } catch (err) {
      console.error("No se pudo armar la vista del archivo.", err);
      return null;
    }
  };

  if (hojasCargar.length === 0) {
    await limpiarEntrante();
    return NextResponse.json(
      {
        error: soloHojas
          ? `El archivo ya no tiene la hoja de este PM (${soloHojas.map((h) => `“${h}”`).join(", ")}).`
          : `El archivo solo trae hojas ocultas con formato de PM (${ocultas.map((h) => `“${h}”`).join(", ")}); elige subirlas para cargarlo.`,
        vistaArchivo: vistaArchivo(),
      },
      { status: 422 }
    );
  }

  // Un PM se reconoce por el archivo del que viene (y la hoja, si hay
  // varias): el mismo nombre es una versión nueva; otro, un PM nuevo.
  const archivoDeHoja = (hoja: (typeof libro.hojas)[number]) =>
    claveDeHoja(nombreArchivo, libro.hojas, hoja);

  // El título del PM siempre se guarda como "PM<NUMERO>-<AÑO>", sin importar
  // cómo venga escrito en la celda "No. PEDIDO" o en el nombre del archivo.
  // Si la celda y el nombre del archivo no coinciden en el número de PM, se
  // avisa al terminar la carga (ver avisoNumeroPM).
  const avisoPmPorHoja = new Map<string, string>();
  const hojasOk = hojasCargar.flatMap((hoja) =>
    hoja.resultado.ok ? [{ hoja, metadata: hoja.resultado.metadata }] : []
  );
  const pms = pmsDeLasHojas(
    hojasOk.map(({ hoja, metadata }) => ({
      nombreHoja: hoja.nombreHoja,
      numeroPedido: metadata.numero_pedido,
      opciones: {
        // El nombre del archivo solo aplica a la primera hoja (ver parser).
        nombreArchivo: hoja === primeraHoja ? nombreArchivo : undefined,
        fechaPedido: metadata.fecha_pedido,
        // Distingue a los PM sin número por el nombre del archivo.
        proyecto: metadata.proyecto_nombre,
      },
    }))
  );
  hojasOk.forEach(({ hoja, metadata }, i) => {
    const { pm, aviso } = pms[i];
    if (aviso) avisoPmPorHoja.set(hoja.nombreHoja, aviso);
    metadata.numero_pedido = pm;
  });

  // Todo o nada al validar: si una hoja tiene errores (o dos hojas dan el
  // mismo PM aun con el nombre de la hoja, que se pisarían como versiones)
  // no se carga ninguna.
  const varias = hojasCargar.length > 1;
  const conHoja = (nombreHoja: string, mensaje: string) =>
    varias ? `Hoja "${nombreHoja}": ${mensaje}` : mensaje;
  const erroresValidacion: FilaError[] = [];
  const hojaPorPm = new Map<string, string>();
  for (const hoja of hojasCargar) {
    if (!hoja.resultado.ok) {
      for (const e of hoja.resultado.errores) {
        erroresValidacion.push({ ...e, mensaje: conHoja(hoja.nombreHoja, e.mensaje) });
      }
      continue;
    }
    const pm = hoja.resultado.metadata.numero_pedido;
    const otraHoja = hojaPorPm.get(pm);
    if (otraHoja) {
      erroresValidacion.push({
        fila: 0,
        mensaje: `Las hojas "${otraHoja}" y "${hoja.nombreHoja}" tienen el mismo No. PEDIDO (${pm}).`,
      });
    }
    hojaPorPm.set(pm, hoja.nombreHoja);
  }
  const filasTotales = hojasCargar.reduce((suma, h) => suma + h.resultado.filasTotales, 0);

  // 1a. Un archivo es un PM: si ya se subió y sus ítems no cambiaron respecto
  //     a la versión activa, esa hoja no crea versión nueva (ni pide
  //     confirmación). Si la revisión falla, se carga como siempre.
  const sinCambios = new Map<string, NonNullable<Awaited<ReturnType<typeof versionSinCambios>>>>();
  if (erroresValidacion.length === 0) {
    for (const hoja of hojasCargar) {
      if (!hoja.resultado.ok) continue;
      try {
        const igual = await versionSinCambios(supabase, archivoDeHoja(hoja), hoja.resultado.items);
        if (igual) sinCambios.set(hoja.nombreHoja, igual);
      } catch (err) {
        console.error("No se pudo comparar con la versión activa; se carga igual.", err);
      }
    }
  }

  // 1b. Antes de escribir nada: si algún PM del archivo ya tiene trabajo en
  //     marcha (liberado a Producción, asignado o evaluado por Calidad), la
  //     versión nueva lo deja atrás —sus ítems nacen pendientes—, así que se
  //     avisa y se espera la confirmación (409). El Excel se queda en
  //     "entrantes/" para no tener que subirlo otra vez. Solo con el archivo ya
  //     en Storage (la carga de siempre) y si el análisis falla, se carga igual.
  if (erroresValidacion.length === 0 && !confirmarImpacto && reenvio) {
    try {
      const hojasPm: HojaParaImpacto[] = [];
      for (const hoja of hojasCargar) {
        if (!hoja.resultado.ok || sinCambios.has(hoja.nombreHoja)) continue;
        hojasPm.push({
          nombreHoja: hoja.nombreHoja,
          numeroPedido: hoja.resultado.metadata.numero_pedido,
          archivoOrigen: archivoDeHoja(hoja),
          items: hoja.resultado.items,
        });
      }
      const impactos = await analizarImpactoCarga(supabase, hojasPm);
      if (impactos.length > 0) {
        return NextResponse.json(
          { requiereConfirmacion: true, impactos, ...reenvio },
          { status: 409 }
        );
      }
    } catch (err) {
      console.error("No se pudo analizar el impacto de la carga; se carga sin preguntar.", err);
    }
  }

  // 2. Subir a Storage, para auditoría y siempre (haya sido válido o no),
  //    una copia del archivo SIN las imágenes embebidas: son puro peso
  //    redundante ahí, porque esas mismas imágenes ya quedan guardadas
  //    (más livianas) por ítem en el paso 3. Los datos/fórmulas/texto del
  //    Excel quedan 100% intactos — solo las imágenes se verían "rotas" si
  //    alguien abre este archivo archivado directamente en Excel.
  const bufferArchivo = await quitarImagenesDelExcel(buffer);
  const storagePath = `${user.id}/${Date.now()}-${sanitizarNombreArchivo(nombreArchivo)}`;
  const { error: storageError } = await supabase.storage
    .from("cargas-excel")
    .upload(storagePath, bufferArchivo, {
      contentType: CONTENT_TYPE_EXCEL[extensionDe(nombreArchivo)] ?? CONTENT_TYPE_EXCEL[".xlsx"],
      upsert: false,
    });

  await limpiarEntrante();

  if (storageError) {
    return NextResponse.json(
      { error: `No se pudo guardar el archivo: ${storageError.message}` },
      { status: 500 }
    );
  }

  const valido = erroresValidacion.length === 0;
  const { data: carga, error: cargaError } = await supabase
    .from("cargas_archivo")
    .insert({
      area: "planeacion",
      nombre_archivo: nombreArchivo,
      storage_path: storagePath,
      tamano_bytes: bufferArchivo.length,
      cargado_por: user.id,
      estado: valido ? "procesando" : "error",
      filas_totales: filasTotales,
      filas_error: valido ? 0 : erroresValidacion.length,
      errores: valido ? null : erroresValidacion,
      procesado_en: valido ? null : new Date().toISOString(),
    })
    .select("id")
    .single();

  if (cargaError || !carga) {
    return NextResponse.json(
      { error: `No se pudo registrar la carga: ${cargaError?.message ?? "error desconocido"}` },
      { status: 500 }
    );
  }

  if (!valido) {
    return NextResponse.json(
      {
        error: "El archivo no cumple el formato esperado.",
        detalles: erroresValidacion,
        cargaId: carga.id,
        vistaArchivo: vistaArchivo(),
      },
      { status: 422 }
    );
  }

  // 3 y 4. Por cada hoja: subir sus imágenes (el RPC solo recibe jsonb, no
  //    buffers) e ingerirla como su propio PM, vía la función RPC atómica.
  //    Una hoja tras otra; si una falla, las anteriores ya quedaron cargadas
  //    y se reporta cuál falló.
  const pedidos: PedidoCargado[] = [];
  const avisos: FilaError[] = [];
  let errorCarga: string | null = null;
  // Compartido entre hojas: la misma imagen en dos hojas se procesa una vez.
  const imagenesResueltas: ImagenesResueltas = new Map();

  for (const hoja of hojasCargar) {
    if (!hoja.resultado.ok) continue; // ya validado arriba
    const { metadata, items } = hoja.resultado;

    const igual = sinCambios.get(hoja.nombreHoja);
    if (igual) {
      pedidos.push({
        hoja: hoja.nombreHoja,
        numero_pedido: igual.numeroPedido,
        filas: items.length,
        pedido_id: igual.pedidoId,
        pedido_version_id: "",
        numero_version: igual.numeroVersion,
        items_mo: items.filter((i) => i.tipo_registro === "MO").length,
        items_fu: items.filter((i) => i.tipo_registro === "FU").length,
        proyecto_anterior: null,
        sin_cambios: true,
      });
      continue;
    }

    let itemsParaIngesta: ItemParaIngesta[];
    try {
      itemsParaIngesta = await subirImagenesDeItems(supabase, items, imagenesResueltas);
      // La copia archivada no trae imágenes: cada mueble conserva las de su fila en la versión activa.
      if (desdeCarga) {
        const previas = await imagenesDeVersionActiva(supabase, archivoDeHoja(hoja)).catch((err) => {
          console.error("No se pudieron leer las imágenes de la versión activa; se carga sin ellas.", err);
          return new Map<number, string[]>();
        });
        itemsParaIngesta = itemsParaIngesta.map((item) =>
          item.imagen_paths.length === 0 && previas.has(item.fila_excel_origen)
            ? { ...item, imagen_paths: previas.get(item.fila_excel_origen)! }
            : item
        );
      }
    } catch (err) {
      errorCarga = conHoja(hoja.nombreHoja, err instanceof Error ? err.message : "error desconocido");
      break;
    }

    const { data: ingestData, error: ingestError } = await supabase.rpc(
      "ingest_planeacion_version",
      {
        p_proyecto_nombre: metadata.proyecto_nombre,
        p_cliente: metadata.cliente,
        p_numero_pedido: metadata.numero_pedido,
        // ?? null explícito: un valor undefined desaparece al serializar el
        // body de la llamada RPC, y Postgres responde "no encuentra la
        // función" en vez de un error claro sobre el argumento faltante.
        p_fecha_pedido: metadata.fecha_pedido ?? null,
        p_fecha_entrega: metadata.fecha_entrega ?? null,
        p_carga_id: carga.id,
        p_items: itemsParaIngesta,
        p_archivo_origen: archivoDeHoja(hoja),
      }
    );

    if (ingestError) {
      errorCarga = conHoja(hoja.nombreHoja, `No se pudo ingerir el pedido: ${ingestError.message}`);
      break;
    }

    const resultado = ingestData as {
      numero_pedido?: string;
      titulo_repetido?: string | null;
      proyecto_anterior?: PedidoCargado["proyecto_anterior"];
    };
    // Título con el que quedó: el del PM existente si el archivo ya se había
    // subido, o numerado si otro PM ya usaba el calculado.
    const titulo = resultado.numero_pedido ?? metadata.numero_pedido;
    pedidos.push({
      hoja: hoja.nombreHoja,
      filas: items.length,
      ...ingestData,
      numero_pedido: titulo,
    });
    if (resultado.titulo_repetido) {
      avisos.push({
        fila: 0,
        mensaje: conHoja(
          hoja.nombreHoja,
          `Ya existe otro PM ${resultado.titulo_repetido}, cargado desde otro archivo; este archivo se cargó como un PM nuevo: ${titulo}.`
        ),
      });
    }
    const avisoPm = avisoPmPorHoja.get(hoja.nombreHoja);
    if (avisoPm) avisos.push({ fila: 0, mensaje: conHoja(hoja.nombreHoja, avisoPm) });
    for (const aviso of hoja.resultado.avisos) {
      avisos.push({ ...aviso, mensaje: conHoja(hoja.nombreHoja, aviso.mensaje) });
    }
    // Datos que luego causan descuadres en el generador de recibos (cantidades
    // negativas, en cero o con decimales, muebles sin modelo, componentes sin
    // padre; ver validar-para-recibos.ts). No bloquean la carga.
    for (const aviso of validarItemsParaRecibos(items, { columnas: hoja.resultado.columnas })) {
      avisos.push({ ...aviso, mensaje: conHoja(hoja.nombreHoja, aviso.mensaje) });
    }
    const anterior = resultado.proyecto_anterior;
    if (anterior) {
      avisos.push({
        fila: 0,
        mensaje: conHoja(
          hoja.nombreHoja,
          `El PM ${titulo} ya existía con el proyecto «${anterior.nombre}» (cliente ${anterior.cliente}); ahora queda con «${metadata.proyecto_nombre}» (cliente ${metadata.cliente}).`
        ),
      });
    }
  }

  await supabase
    .from("cargas_archivo")
    .update({
      // Con varios PM la carga queda ligada al primero (cada versión de cada
      // PM guarda su carga_id, que es el vínculo que se consulta).
      pedido_id: pedidos[0]?.pedido_id ?? null,
      estado: errorCarga ? "error" : "exitoso",
      filas_exitosas: pedidos.reduce((suma, p) => suma + p.filas, 0),
      filas_error: errorCarga ? 1 : 0,
      // Avisos de datos incompletos (la carga fue exitosa igual) o el error.
      errores: errorCarga
        ? [{ fila: 0, mensaje: errorCarga }, ...avisos]
        : avisos.length > 0
          ? avisos
          : null,
      procesado_en: new Date().toISOString(),
    })
    .eq("id", carga.id);

  if (errorCarga) {
    return NextResponse.json(
      {
        error: errorCarga,
        cargaId: carga.id,
        pedidos,
        hojasIgnoradas: libro.hojasIgnoradas,
        ocultasOmitidas,
        vistaArchivo: vistaArchivo(),
      },
      { status: 500 }
    );
  }

  const [primero] = pedidos;
  return NextResponse.json({
    ok: true,
    cargaId: carga.id,
    avisos,
    hojasIgnoradas: libro.hojasIgnoradas,
    // Hojas ocultas con formato de PM que se decidió no subir.
    ocultasOmitidas,
    pedidos,
    vistaArchivo: vistaArchivo(),
    // Campos del primer PM, como cuando el archivo traía uno solo.
    ...primero,
  });
}
