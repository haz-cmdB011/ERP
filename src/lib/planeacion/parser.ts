import ExcelJS from "exceljs";
import type { FaseTaller } from "./fases-taller";
import {
  COLUMNAS_REQUERIDAS,
  COLUMNAS_TOLERADAS,
  diagnosticarEncabezados,
  letraColumna,
  nombreCanonico,
  normalize,
} from "./formato";
import type {
  CategoriaComponente,
  FilaError,
  ImagenExtraida,
  ParseResult,
  PlaneacionItemParsed,
  PlaneacionMetadata,
  TipoRegistroItem,
} from "./types";

/**
 * Parser del Excel "PEDIDO DE MANUFACTURA" de Planeación.
 *
 * Formato esperado (ver muestra real PM 107-26 SMART FIT PLAZA PALMIRA):
 * - Metadata en las primeras ~8 filas como pares etiqueta/valor
 *   ("PROYECTO:", "CLIENTE:", "No. PEDIDO", "FECHA:", "FECHA DE ENTREGA:").
 * - Una fila de encabezados de columna (contiene "ITEM" y "CANTIDAD TOTAL").
 * - Filas de datos jerárquicas por la forma del ITEM: entero = mueble
 *   (MO, padre), decimal (ej. 1.01) = componente (FU) hijo del mueble con
 *   ese mismo entero.
 * - La columna COMPONENTE (MOB/MO, FUN/FU, PER...) es una CATEGORÍA
 *   independiente del rol padre/hijo: un PER puede aparecer como padre
 *   (ITEM entero) y su despiece puede venir etiquetado MOB o FUN — el rol
 *   padre/hijo lo decide la forma del ITEM. Única excepción: un ITEM con
 *   decimales marcado MO cuyo entero no existe en la hoja es un mueble
 *   suelto (MO), no un componente huérfano.
 * - Se leen todas las hojas con ese formato, también las ocultas.
 */

const METADATA_LABELS: Record<string, keyof PlaneacionMetadata> = {
  "NO. PEDIDO": "numero_pedido",
  PROYECTO: "proyecto_nombre",
  CLIENTE: "cliente",
  FECHA: "fecha_pedido",
  "FECHA DE ENTREGA": "fecha_entrega",
};

const MAX_HEADER_SCAN_ROWS = 15;

// Cuántas columnas obligatorias debe traer una hoja para contarse como PM. Por
// debajo, es una hoja de notas o cálculo y se ignora. Por encima pero sin todas,
// es un PM con encabezados mal escritos: se rechaza con el detalle.
const UMBRAL_HOJA_PM = 4;

type CellValue = ExcelJS.CellValue;

// exceljs no siempre expone `result` en `cell.value` para celdas de
// fórmula compartida ("shared formula"): las celdas "esclavas" de un
// rango compartido (y a veces hasta la propia maestra) devuelven un
// objeto sin `result`, aunque el valor cacheado sí existe en el modelo
// interno de la celda (`cell.model.result`). Sin este fallback, cualquier
// columna calculada por fórmula (común en CANTIDAD TOTAL cuando depende
// de la cantidad del mueble padre) se leería como no numérica.
function resolvedValue(cell: ExcelJS.Cell): CellValue {
  const value = cell.value;
  const esObjetoSinResultado =
    value !== null &&
    typeof value === "object" &&
    !(value instanceof Date) &&
    !("richText" in value) &&
    !("text" in value) &&
    !("result" in value);

  if (esObjetoSinResultado) {
    const model = cell.model as { result?: CellValue } | undefined;
    if (model && "result" in model) {
      return model.result as CellValue;
    }
  }
  return value;
}

function cellText(value: CellValue): string | null {
  if (value === null || value === undefined) return null;
  // Una fórmula rota (#REF!) con formato de fecha llega como Date inválida: se lee como vacía en vez de
  // lanzar "Invalid time value" y tumbar la carga.
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((rt) => rt.text).join("").trim() || null;
    }
    if ("result" in value) return cellText(value.result as CellValue);
    if ("text" in value && typeof value.text === "string") return value.text.trim() || null;
  }
  const text = String(value).trim();
  return text.length > 0 ? text : null;
}

function cellNumber(value: CellValue): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") {
    if ("result" in value) return cellNumber(value.result as CellValue);
  }
  const raw = typeof value === "number" ? value : String(value).trim().replace(",", ".");
  const n = typeof raw === "number" ? raw : parseFloat(raw);
  if (!Number.isFinite(n)) return null;
  // Redondea artefactos de precisión flotante (ej. 5.029999999999999 -> 5.03).
  return Math.round(n * 100) / 100;
}

const VALORES_VERDADEROS = new Set(["1", "X", "SI", "S", "TRUE", "OK"]);

// Banderas de validación (INGENIERIA, SUMINISTRO DE MATS, fases de taller):
// en la práctica se marcan con "1", "X" o similar, no siempre con booleanos
// reales de Excel. Todo lo que no sea un valor reconocido como verdadero
// (vacío, "0", "NO"...) se trata como falso.
function cellFlag(value: CellValue): boolean {
  const num = cellNumber(value);
  if (num !== null) return num === 1;
  const text = cellText(value);
  if (!text) return false;
  return VALORES_VERDADEROS.has(normalize(text));
}

// Coincidencia por PREFIJO, no exacta: en la práctica los archivos reales
// usan variaciones ("MO", "MOB", "MOBILIARIO", "FU", "FUN", "PER"...).
// Siempre van a aparecer variantes nuevas, así que se acepta cualquier
// texto que empiece por estos prefijos en vez de una lista cerrada.
function normalizeCategoriaComponente(raw: string): CategoriaComponente | null {
  const norm = normalize(raw);
  if (norm.startsWith("MO")) return "MOBILIARIO";
  if (norm.startsWith("FU")) return "FUNCION";
  if (norm.startsWith("PE")) return "PERIMETRO";
  return null;
}

// Fechas escritas como texto en vez de fecha de Excel: "08.07.26",
// "04/11/2025", "4-11-25" (día, mes, año).
const PATRON_FECHA_TEXTO = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/;

function cellDateISO(value: CellValue): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  if (typeof value === "object" && "result" in value) {
    return cellDateISO(value.result as CellValue);
  }
  const m = cellText(value)?.match(PATRON_FECHA_TEXTO);
  if (!m) return null;
  const [dia, mes] = [Number(m[1]), Number(m[2])];
  if (dia < 1 || dia > 31 || mes < 1 || mes > 12) return null;
  const anio = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

// Título con el número de PM en las primeras filas cuando el archivo no
// trae la etiqueta "No. PEDIDO" (ej. "168-25 REMODELACIÓN PH MONTERREY",
// "PM 107-26 SMART FIT", "2PM134-26 ..."). Solo texto: una fecha de Excel
// ("2025-11-04") no cuenta.
const PATRON_TITULO_PM = /^\s*(?:\d{1,3}\s*)?(?:PM\s*[-_ ]?\s*)?\d{1,5}\s*-\s*(?:\d{4}|\d{2})(?!\d)/i;

// Las imágenes de la columna IMAGEN no son valores de celda: Excel las
// ancla como objetos flotantes (drawing) sobre un rango de celdas, vía
// worksheet.getImages(). Se filtran por cercanía a la columna IMAGEN para
// no capturar objetos ajenos (ej. el logo del encabezado, anclado en otra
// columna) y se agrupan por fila de origen porque un mismo ítem puede
// tener varias imágenes ancladas (se observaron hasta 6 en archivos reales).
function extraerImagenesPorFila(
  worksheet: ExcelJS.Worksheet,
  workbook: ExcelJS.Workbook,
  imagenColIndex: number | undefined
): Map<number, ImagenExtraida[]> {
  const porFila = new Map<number, ImagenExtraida[]>();
  if (!imagenColIndex) return porFila;

  const imagenColZeroBased = imagenColIndex - 1;
  const media = workbook.model.media;

  for (const img of worksheet.getImages()) {
    const tlCol = Math.floor(img.range.tl.nativeCol);
    // br puede faltar en anclas de una sola celda (oneCellAnchor); en ese
    // caso se trata la imagen como si ocupara solo la celda de tl.
    const brCol = img.range.br ? Math.ceil(img.range.br.nativeCol) : tlCol;
    if (imagenColZeroBased < tlCol - 1 || imagenColZeroBased > brCol + 1) continue;

    const asset = media[Number(img.imageId)];
    if (!asset?.buffer) continue;

    const excelRow = Math.round(img.range.tl.nativeRow) + 1;
    const lista = porFila.get(excelRow) ?? [];
    lista.push({ buffer: Buffer.from(asset.buffer), extension: asset.extension ?? "png" });
    porFila.set(excelRow, lista);
  }

  return porFila;
}

/** Fila de encabezados de una hoja y cuántas columnas obligatorias trae. */
export interface EncabezadosHoja {
  headerRowNumber: number;
  columnMap: Record<string, number>;
  coincidencias: number;
}

// Fila de encabezados de columna: en las primeras filas, la que tiene "ITEM" y
// más columnas obligatorias. Los nombres se comparan exactos (normalizados).
export function buscarEncabezados(worksheet: ExcelJS.Worksheet): EncabezadosHoja | null {
  let mejor: EncabezadosHoja | null = null;
  for (let r = 1; r <= Math.min(worksheet.rowCount, MAX_HEADER_SCAN_ROWS); r++) {
    const row = worksheet.getRow(r);
    const map: Record<string, number> = {};
    const textos: [number, string][] = [];
    for (let c = 1; c <= row.cellCount; c++) {
      const text = cellText(resolvedValue(row.getCell(c)));
      if (!text) continue;
      textos.push([c, text]);
      // 1.º los nombres exactos (normalizados): son los que mandan.
      const nombre = normalize(text);
      if (!(nombre in map)) map[nombre] = c;
    }
    if (!map["ITEM"]) continue;
    // Para decidir si la hoja es un PM solo cuentan los nombres exactos: así una hoja de notas con "TOTAL" o
    // "COMP" no pasa a contarse como PM por sus alias.
    const coincidencias = COLUMNAS_REQUERIDAS.filter((h) => map[h]).length;
    // 2.º los alias (plantillas anteriores), solo para lo que no tiene su nombre exacto.
    for (const [c, text] of textos) {
      const canonico = nombreCanonico(text);
      if (!(canonico in map)) map[canonico] = c;
    }
    if (!mejor || coincidencias > mejor.coincidencias) {
      mejor = { headerRowNumber: r, columnMap: map, coincidencias };
    }
  }
  return mejor;
}

// Una hoja es un PM si su encabezado trae suficientes columnas obligatorias.
function esHojaPM(encabezados: EncabezadosHoja | null): boolean {
  return encabezados !== null && encabezados.coincidencias >= UMBRAL_HOJA_PM;
}

/** Texto de una celda, tal como lo ve el parser (para la vista previa). */
export function textoDeCelda(cell: ExcelJS.Cell): string {
  return cellText(resolvedValue(cell)) ?? "";
}

/** Número de una celda como lo lee el parser, o null si no es numérica. */
export function numeroDeCelda(cell: ExcelJS.Cell): number | null {
  return cellNumber(resolvedValue(cell));
}

/** Error de Excel de la celda ("#REF!", "#N/A"...), propio o de su fórmula. */
export function errorDeCelda(cell: ExcelJS.Cell): string | null {
  const valor = resolvedValue(cell);
  if (!valor || typeof valor !== "object" || valor instanceof Date) return null;
  if ("error" in valor && typeof valor.error === "string") return valor.error;
  if ("result" in valor) {
    const r = valor.result as unknown;
    if (r && typeof r === "object" && "error" in r && typeof r.error === "string") return r.error;
  }
  return null;
}

/** Texto de la celda como se vería en Excel: fechas dd/mm/aaaa, errores tal cual. */
export function textoParaVista(cell: ExcelJS.Cell): string {
  const error = errorDeCelda(cell);
  if (error) return error;
  let valor = resolvedValue(cell);
  if (valor && typeof valor === "object" && !(valor instanceof Date) && "result" in valor) {
    valor = valor.result as CellValue;
  }
  if (valor instanceof Date) {
    const dia = String(valor.getUTCDate()).padStart(2, "0");
    const mes = String(valor.getUTCMonth() + 1).padStart(2, "0");
    return `${dia}/${mes}/${valor.getUTCFullYear()}`;
  }
  if (typeof valor === "number") return String(Math.round(valor * 100) / 100);
  return cellText(valor) ?? "";
}


/** Una hoja del archivo con formato de PM y el resultado de leerla. */
export interface HojaPM {
  nombreHoja: string;
  // Posición de la hoja en el archivo (0 = primera); distingue las rutas
  // de las imágenes de cada hoja en Storage.
  indiceHoja: number;
  // Oculta en Excel ("hidden" o "veryHidden"): la carga pregunta si se sube.
  oculta: boolean;
  resultado: ParseResult;
}

export interface ResultadoLibro {
  // El libro ya leído, para armar la vista del archivo sin volver a leerlo.
  workbook: ExcelJS.Workbook;
  // Hojas con formato de PM, en el orden del archivo. Si ninguna lo tiene,
  // trae solo la primera hoja con sus errores de formato.
  hojas: HojaPM[];
  // Hojas sin formato de PM (notas, cálculos): no se cargan.
  hojasIgnoradas: string[];
}

/**
 * Lee TODAS las hojas del archivo: algunos PM traen más de un pedido en el
 * mismo Excel (ej. la hoja "PEDIDO" y una hoja "SDC-1" con su propio
 * encabezado y No. PEDIDO). Cada hoja con formato de PM se lee por separado.
 */
export async function parsePlaneacionLibro(
  buffer: Buffer | ArrayBuffer,
  opciones: { nombreArchivo?: string } = {}
): Promise<ResultadoLibro> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as ExcelJS.Buffer);

  const hojas: HojaPM[] = [];
  const hojasIgnoradas: string[] = [];
  workbook.worksheets.forEach((worksheet, indiceHoja) => {
    // Las hojas ocultas también se leen si tienen formato de PM (ej. "PEDIDO
    // (2)" en el PM 102-24-2, "incidencias"), marcadas: quien carga decide si
    // se suben.
    if (!esHojaPM(buscarEncabezados(worksheet))) {
      hojasIgnoradas.push(worksheet.name);
      return;
    }
    hojas.push({
      nombreHoja: worksheet.name,
      indiceHoja,
      oculta: worksheet.state !== "visible",
      resultado: parsearHoja(worksheet, workbook, {
        // El nombre del archivo solo sirve de respaldo para el No. PEDIDO de
        // la primera hoja: en las demás daría el mismo PM que la primera.
        nombreArchivo: hojas.length === 0 ? opciones.nombreArchivo : undefined,
      }),
    });
  });

  // Ninguna hoja con formato: se reporta la primera con sus errores, igual
  // que un archivo de una sola hoja.
  if (hojas.length === 0) {
    const primera = workbook.worksheets[0];
    return {
      hojas: [
        {
          nombreHoja: primera?.name ?? "",
          indiceHoja: 0,
          oculta: false,
          resultado: primera
            ? parsearHoja(primera, workbook, opciones)
            : {
                ok: false,
                errores: [{ fila: 0, mensaje: "El archivo no contiene ninguna hoja." }],
                filasTotales: 0,
              },
        },
      ],
      hojasIgnoradas: [],
      workbook,
    };
  }

  return { hojas, hojasIgnoradas, workbook };
}

/** Lee solo la primera hoja del archivo. */
export async function parsePlaneacionExcel(
  buffer: Buffer | ArrayBuffer,
  // Respaldo para el número de PM si el archivo no lo trae en el encabezado.
  opciones: { nombreArchivo?: string } = {}
): Promise<ParseResult> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as ExcelJS.Buffer);

  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    return {
      ok: false,
      errores: [{ fila: 0, mensaje: "El archivo no contiene ninguna hoja." }],
      filasTotales: 0,
    };
  }
  return parsearHoja(worksheet, workbook, opciones);
}

function parsearHoja(
  worksheet: ExcelJS.Worksheet,
  workbook: ExcelJS.Workbook,
  opciones: { nombreArchivo?: string }
): ParseResult {
  const errores: FilaError[] = [];

  // ---- 1. Metadata (pares etiqueta/valor en las primeras filas) ----------
  // fecha_pedido/fecha_entrega arrancan en null (no undefined): si faltan,
  // el objeto igual debe tener la clave — de lo contrario, al serializar la
  // llamada al RPC de ingestión, JSON.stringify elimina las claves con
  // valor undefined y Postgres recibe menos argumentos de los que espera.
  const metadata: Partial<PlaneacionMetadata> = {
    fecha_pedido: null,
    fecha_entrega: null,
  };
  const metadataScanLimit = Math.min(worksheet.rowCount, MAX_HEADER_SCAN_ROWS);

  for (let r = 1; r <= metadataScanLimit; r++) {
    const row = worksheet.getRow(r);
    for (let c = 1; c <= row.cellCount; c++) {
      const raw = cellText(resolvedValue(row.getCell(c)));
      if (!raw) continue;
      const label = normalize(raw.replace(/:\s*$/, ""));
      const key = METADATA_LABELS[label];
      if (!key) continue;

      // valor = siguiente celda no vacía a la derecha, en la misma fila
      for (let vc = c + 1; vc <= row.cellCount; vc++) {
        const cellVal = resolvedValue(row.getCell(vc));
        if (key === "fecha_pedido" || key === "fecha_entrega") {
          const iso = cellDateISO(cellVal);
          if (iso) {
            metadata[key] = iso;
            break;
          }
        } else {
          const text = cellText(cellVal);
          if (text) {
            metadata[key as "numero_pedido" | "proyecto_nombre" | "cliente"] = text;
            break;
          }
        }
      }
    }
  }

  // Sin etiqueta "No. PEDIDO": el número de PM del título de las primeras
  // filas y, si tampoco, del nombre del archivo (lo normaliza la ruta).
  if (!metadata.numero_pedido) {
    for (let r = 1; r <= metadataScanLimit && !metadata.numero_pedido; r++) {
      const row = worksheet.getRow(r);
      for (let c = 1; c <= row.cellCount; c++) {
        const valor = resolvedValue(row.getCell(c));
        if (typeof valor !== "string" && !(valor && typeof valor === "object" && "richText" in valor)) {
          continue;
        }
        const texto = cellText(valor);
        if (texto && PATRON_TITULO_PM.test(texto)) {
          metadata.numero_pedido = texto;
          break;
        }
      }
    }
  }
  if (!metadata.numero_pedido && opciones.nombreArchivo && /\d/.test(opciones.nombreArchivo)) {
    metadata.numero_pedido = opciones.nombreArchivo.replace(/\.xls[xm]$/i, "");
  }

  for (const [label, key] of Object.entries(METADATA_LABELS)) {
    if ((key === "numero_pedido" || key === "proyecto_nombre" || key === "cliente") && !metadata[key]) {
      errores.push({
        fila: 0,
        mensaje: `No se encontró la etiqueta "${label}" con su valor en el encabezado del archivo.`,
      });
    }
  }

  // ---- 2. Fila de encabezados de columna ----------------------------------
  const encabezados = buscarEncabezados(worksheet);

  if (encabezados === null) {
    errores.push({
      fila: 0,
      mensaje:
        'No se encontró la fila de encabezados: se esperaba una columna "ITEM" con los nombres de columna del formato.',
    });
    return { ok: false, errores, filasTotales: 0 };
  }
  const { headerRowNumber, columnMap } = encabezados;

  // Cada columna obligatoria que no está con su nombre exacto es un error.
  // Si hay una columna parecida, se dice en qué letra está para corregirla.
  const filaEncabezado = worksheet.getRow(headerRowNumber);
  const columnasEncabezado: { columna: number; texto: string }[] = [];
  for (let c = 1; c <= filaEncabezado.cellCount; c++) {
    const texto = textoDeCelda(filaEncabezado.getCell(c));
    if (texto) columnasEncabezado.push({ columna: c, texto });
  }
  const diagnostico = diagnosticarEncabezados(columnasEncabezado);
  // Avisos (recuadro amarillo) sobre el encabezado: lo que se leyó por otro nombre y lo que la plantilla anterior no
  // traía. Cargan igual; solo piden revisar.
  const avisosEncabezado: FilaError[] = [];
  // Una entrega antes del pedido casi siempre es el año mal escrito (la plantilla del año anterior): sin este aviso
  // el tablero de Producción la marcaría como atrasada desde el primer día.
  if (metadata.fecha_pedido && metadata.fecha_entrega && metadata.fecha_entrega < metadata.fecha_pedido) {
    const dmy = (iso: string) => iso.split("-").reverse().join("/");
    avisosEncabezado.push({
      fila: 0,
      mensaje: `La FECHA DE ENTREGA (${dmy(metadata.fecha_entrega)}) es anterior a la FECHA del pedido (${dmy(metadata.fecha_pedido)}). ¿El año está bien? Con esa fecha el pedido aparecerá como atrasado.`,
    });
  }
  for (const eq of diagnostico.equivalentes) {
    avisosEncabezado.push({
      fila: headerRowNumber,
      columna: eq.columna,
      mensaje: `La columna ${letraColumna(eq.columna)} se llama "${eq.texto.replace(/\s+/g, " ")}"; se leyó como ${eq.nombre}. Si no es lo mismo, corrígelo en el Excel.`,
    });
  }
  for (const falta of diagnostico.faltantes) {
    if (COLUMNAS_TOLERADAS.includes(falta.nombre)) {
      avisosEncabezado.push({
        fila: headerRowNumber,
        mensaje: `El archivo no trae la columna ${falta.nombre} (es de una plantilla anterior): los componentes se guardaron sin categoría (MOB/FUN/PER).`,
      });
      continue;
    }
    const pista = falta.sugerida
      ? ` En la columna ${letraColumna(falta.sugerida.columna)} dice "${falta.sugerida.texto}".`
      : "";
    errores.push({
      fila: headerRowNumber,
      ...(falta.sugerida ? { columna: falta.sugerida.columna } : {}),
      mensaje: `Falta la columna "${falta.nombre}".${pista} Debe llamarse exactamente "${falta.nombre}".`,
    });
  }

  if (errores.length > 0) {
    return { ok: false, errores, filasTotales: 0 };
  }

  // ---- 3. Filas de datos ---------------------------------------------------
  const items: PlaneacionItemParsed[] = [];
  const avisos: FilaError[] = [...avisosEncabezado];
  let filasTotales = 0;

  const col = (name: (typeof COLUMNAS_REQUERIDAS)[number] | string) => columnMap[name];
  const imagenesPorFila = extraerImagenesPorFila(worksheet, workbook, columnMap["IMAGEN"]);

  for (let r = headerRowNumber + 1; r <= worksheet.rowCount; r++) {
    const row = worksheet.getRow(r);
    if (row.cellCount === 0) continue;

    const itemCode = cellNumber(resolvedValue(row.getCell(col("ITEM"))));
    const descripcion = cellText(resolvedValue(row.getCell(col("DESCRIPCION"))));
    const modelo = cellText(resolvedValue(row.getCell(col("MODELO"))));
    // Sin la columna COMPONENTE (plantilla anterior) la categoría queda vacía.
    const componenteRaw = col("COMPONENTE") ? cellText(resolvedValue(row.getCell(col("COMPONENTE")))) : null;

    const filaTieneContenido = itemCode !== null || descripcion || modelo || componenteRaw;
    if (!filaTieneContenido) continue; // fila vacía / separador, se ignora

    filasTotales++;

    if (itemCode === null) {
      // fila con contenido pero sin ITEM numérico (ej. fila de "pesos" de avance): se ignora
      continue;
    }

    // El rol padre/hijo lo decide la forma del ITEM, no el texto de
    // COMPONENTE: entero = MO (padre), con decimales = FU (hijo).
    const tipoRegistro: TipoRegistroItem =
      Number.isInteger(itemCode) ? "MO" : "FU";

    // Best-effort: si COMPONENTE no coincide con MOB/FUN/PER (algunos
    // proyectos usan esa columna para otra cosa, ej. códigos de modelo),
    // se guarda como null en vez de rechazar la fila — no es un campo
    // estructural, el rol padre/hijo ya lo decidió el ITEM arriba.
    const categoriaComponente = componenteRaw
      ? normalizeCategoriaComponente(componenteRaw)
      : null;

    const cantidadTotal = cellNumber(resolvedValue(row.getCell(col("CANTIDAD TOTAL"))));

    // Renglón de relleno: solo trae el número de ITEM (y quizá "N/A" en
    // otras columnas), sin modelo, descripción ni cantidad. No es un ítem.
    if (!descripcion && !modelo && cantidadTotal === null) {
      filasTotales--;
      continue;
    }

    // Datos incompletos en archivos reales: el ítem se guarda igual y se
    // avisa, en vez de rechazar todo el archivo por un renglón.
    const etiquetaItem = `Ítem ${itemCode}${modelo ? ` (${modelo})` : ""}`;
    if (!descripcion) {
      avisos.push({
        fila: r,
        columna: col("DESCRIPCION"),
        mensaje: `${etiquetaItem}: sin DESCRIPCION; se guardó sin descripción.`,
      });
    }

    const cantidadXMueble = cellNumber(resolvedValue(row.getCell(col("CANTIDAD X MUEBLE"))));
    let cantidadFinal = cantidadTotal;
    if (cantidadFinal === null) {
      cantidadFinal = cantidadXMueble ?? 0;
      avisos.push({
        fila: r,
        columna: col("CANTIDAD TOTAL"),
        mensaje: `${etiquetaItem}: CANTIDAD TOTAL vacía o no numérica; se guardó ${cantidadFinal}${
          cantidadXMueble !== null ? " (la CANTIDAD X MUEBLE)" : ""
        }. Revísala.`,
      });
    }

    // Nota: item_code NO es único por fila. Es habitual que un mismo mueble
    // (ej. "1.03") tenga varias filas FU con distinto material (madera,
    // metal, tapiz...). La identidad única de la fila es fila_excel_origen.

    // Las fases de taller no se leen por ahora (ver FASES_TALLER_COLUMNS).
    const fasesTaller: Partial<Record<FaseTaller, boolean>> = {};

    items.push({
      item_code: itemCode,
      tipo_registro: tipoRegistro,
      categoria_componente: categoriaComponente,
      tipo_material: cellText(resolvedValue(row.getCell(col("TIPO")))),
      etapa: col("ETAPA") ? cellText(resolvedValue(row.getCell(col("ETAPA")))) : null,
      nivel: col("NIVEL") ? cellText(resolvedValue(row.getCell(col("NIVEL")))) : null,
      departamento: col("DEPARTAMENTO") ? cellText(resolvedValue(row.getCell(col("DEPARTAMENTO")))) : null,
      elevacion: col("ELEVACION/UBICACION")
        ? cellText(resolvedValue(row.getCell(col("ELEVACION/UBICACION"))))
        : null,
      modelo,
      descripcion,
      cantidad_x_mueble: cantidadXMueble,
      unidad: cellText(resolvedValue(row.getCell(col("UNIDAD")))),
      cantidad_total: cantidadFinal,
      acabados: col("ACABADOS") ? cellText(resolvedValue(row.getCell(col("ACABADOS")))) : null,
      observaciones: col("OBSERVACIONES") ? cellText(resolvedValue(row.getCell(col("OBSERVACIONES")))) : null,
      fila_excel_origen: r,
      imagenes: imagenesPorFila.get(r) ?? [],
      ingenieria: col("INGENIERIA") ? cellFlag(resolvedValue(row.getCell(col("INGENIERIA")))) : null,
      lista_insumos: col("LISTA DE INSUMOS")
        ? cellText(resolvedValue(row.getCell(col("LISTA DE INSUMOS"))))
        : null,
      suministro_mats: col("SUMINISTRO DE MATS")
        ? cellFlag(resolvedValue(row.getCell(col("SUMINISTRO DE MATS"))))
        : null,
      fases_taller: fasesTaller,
    });
  }

  // ITEM con decimales sin mueble padre en la hoja pero marcado como mueble
  // en COMPONENTE (ej. 8.1–8.4 "MO" sin ITEM 8 en el PM 102-24-2): son
  // muebles por sí mismos, no componentes sueltos, y cuentan en el PM.
  const muebles = new Set(items.filter((i) => i.tipo_registro === "MO").map((i) => i.item_code));
  for (const item of items) {
    if (
      item.tipo_registro === "FU" &&
      item.categoria_componente === "MOBILIARIO" &&
      !muebles.has(Math.floor(item.item_code))
    ) {
      item.tipo_registro = "MO";
    }
  }

  // Un mismo número de mueble en varios renglones (ej. el componente 12.07
  // capturado como "13"): la carga liga los componentes 13.xx a uno solo de
  // ellos, sin distinguir cuál. Se guarda igual, pero se avisa.
  const filasPorMueble = new Map<number, number[]>();
  for (const item of items) {
    if (item.tipo_registro !== "MO") continue;
    filasPorMueble.set(item.item_code, [...(filasPorMueble.get(item.item_code) ?? []), item.fila_excel_origen]);
  }
  for (const [codigo, filas] of filasPorMueble) {
    if (filas.length < 2) continue;
    avisos.push({
      fila: filas[1],
      columna: columnMap["ITEM"],
      mensaje: `El ítem ${codigo} aparece como mueble en ${filas.length} renglones (filas ${filas.join(", ")}); sus componentes se ligarán a uno solo. Revisa si alguno es un componente con el número mal capturado.`,
    });
  }

  if (errores.length === 0 && items.length === 0) {
    errores.push({ fila: 0, mensaje: "El archivo no contiene filas de datos." });
  }

  if (errores.length > 0) {
    return { ok: false, errores, filasTotales };
  }

  return {
    ok: true,
    metadata: metadata as PlaneacionMetadata,
    items,
    filasTotales,
    avisos,
    columnas: columnMap,
  };
}
