import type ExcelJS from "exceljs";
import {
  buscarEncabezados,
  errorDeCelda,
  numeroDeCelda,
  textoDeCelda,
  textoParaVista,
  type HojaPM,
} from "./parser";
import { diagnosticarEncabezados, type ColumnaEncabezado } from "./formato";
import { validarItemsParaRecibos } from "./validar-para-recibos";
import {
  claveCelda,
  ordenarMarcas,
  type CeldaCombinada,
  type EstiloCelda,
  type HojaVista,
  type MarcaCelda,
  type VistaArchivo,
} from "./vista-excel-tipos";

export * from "./vista-excel-tipos";

/**
 * Vista del Excel tal como se abriría en Excel (letras de columna, números de
 * fila, anchos, celdas combinadas, negritas y rellenos), con las celdas que
 * tienen un problema marcadas: en rojo lo que impide la carga y en ámbar los
 * avisos (se carga igual, pero conviene revisarlo). Se arma al subir cada PM,
 * haya salido bien o no.
 */

// Topes: suficientes para un PM real (cientos de renglones) sin volver pesada
// la respuesta de la carga.
export const MAX_FILAS_VISTA = 2500;
const MAX_COLUMNAS_VISTA = 60;
const ANCHO_POR_OMISION = 9; // caracteres, como Excel
// Un número escrito como texto sin nada más: "12", "3.01", "3,01".
const NUMERO_LIMPIO = /^\s*-?\d+(?:[.,]\d+)?\s*$/;

/** Marcas que salen de leer la hoja: errores que impiden cargarla o avisos. */
export function marcasDelParseo(hoja: HojaPM): MarcaCelda[] {
  const r = hoja.resultado;
  if (!r.ok) {
    return r.errores.map((e) => ({
      fila: e.fila,
      columna: e.columna ?? null,
      nivel: "error",
      mensaje: e.mensaje,
    }));
  }
  const avisos = [
    ...r.avisos,
    // Todos, sin resumir: cada uno marca su celda.
    ...validarItemsParaRecibos(r.items, { columnas: r.columnas, maxPorTipo: Infinity }),
  ];
  return avisos.map((a) => ({
    fila: a.fila,
    columna: a.columna ?? null,
    nivel: "aviso",
    mensaje: a.mensaje,
  }));
}

/**
 * Revisión celda por celda de lo que el parser no reporta: errores de fórmula
 * de Excel, un ITEM escrito como texto (esa fila no se carga), cantidades que
 * no son número y columnas del encabezado que no se reconocen.
 */
export function revisarCeldas(ws: ExcelJS.Worksheet, ultimaFila: number, ultimaColumna: number): MarcaCelda[] {
  const marcas: MarcaCelda[] = [];

  for (let r = 1; r <= ultimaFila; r++) {
    const fila = ws.getRow(r);
    fila.eachCell((celda, c) => {
      if (c > ultimaColumna) return;
      const error = errorDeCelda(celda);
      if (error) {
        marcas.push({
          fila: r,
          columna: c,
          nivel: "aviso",
          mensaje: `La celda tiene un error de Excel (${error}); revisa su fórmula.`,
        });
      }
    });
  }

  const encabezados = buscarEncabezados(ws);
  if (!encabezados) return marcas;
  const { headerRowNumber, columnMap } = encabezados;

  const columnasEncabezado: ColumnaEncabezado[] = [];
  const filaEncabezado = ws.getRow(headerRowNumber);
  for (let c = 1; c <= Math.min(filaEncabezado.cellCount, ultimaColumna); c++) {
    const texto = textoDeCelda(filaEncabezado.getCell(c));
    if (texto) columnasEncabezado.push({ columna: c, texto });
  }
  const { desconocidas, faltantes } = diagnosticarEncabezados(columnasEncabezado);
  // Las parecidas a una obligatoria ya las marca el parser como error.
  const sugeridas = new Set(faltantes.flatMap((f) => (f.sugerida ? [f.sugerida.columna] : [])));
  for (const d of desconocidas) {
    if (sugeridas.has(d.columna)) continue;
    marcas.push({
      fila: headerRowNumber,
      columna: d.columna,
      nivel: "aviso",
      mensaje: `La columna "${d.texto}" no es del formato: sus datos no se cargan.`,
    });
  }

  const colItem = columnMap["ITEM"];
  const colModelo = columnMap["MODELO"];
  const colDescripcion = columnMap["DESCRIPCION"];
  const colXMueble = columnMap["CANTIDAD X MUEBLE"];
  for (let r = headerRowNumber + 1; r <= ultimaFila; r++) {
    const fila = ws.getRow(r);
    if (fila.cellCount === 0) continue;
    const tiene = (c: number | undefined) => !!c && textoDeCelda(fila.getCell(c)) !== "";

    if (colItem) {
      const celdaItem = fila.getCell(colItem);
      const textoItem = textoDeCelda(celdaItem);
      const conDatos = tiene(colModelo) || tiene(colDescripcion);
      const numeroItem = numeroDeCelda(celdaItem);
      if (textoItem && conDatos && numeroItem === null && !errorDeCelda(celdaItem)) {
        marcas.push({
          fila: r,
          columna: colItem,
          nivel: "aviso",
          mensaje: `El ITEM "${textoItem}" no es un número: esta fila no se cargó.`,
        });
      } else if (numeroItem !== null && typeof celdaItem.value === "string" && !NUMERO_LIMPIO.test(textoItem)) {
        // "3,O1" (con letra O) se lee como 3: se carga, pero quizá no como se quería.
        marcas.push({
          fila: r,
          columna: colItem,
          nivel: "aviso",
          mensaje: `El ITEM "${textoItem}" tiene caracteres que no son número; se leyó como ${numeroItem}.`,
        });
      }
    }
    if (colXMueble) {
      const celda = fila.getCell(colXMueble);
      const texto = textoDeCelda(celda);
      if (texto && numeroDeCelda(celda) === null && !errorDeCelda(celda)) {
        marcas.push({
          fila: r,
          columna: colXMueble,
          nivel: "aviso",
          mensaje: `CANTIDAD X MUEBLE "${texto}" no es un número; se guardó vacía.`,
        });
      }
    }
  }

  return marcas;
}

function colorDe(color: Partial<ExcelJS.Color> | undefined): string | undefined {
  const argb = color?.argb;
  if (!argb || !/^[0-9A-F]{8}$/i.test(argb)) return undefined;
  return `#${argb.slice(2).toUpperCase()}`;
}

function estiloDe(celda: ExcelJS.Cell): EstiloCelda | null {
  const estilo: EstiloCelda = {};
  if (celda.font?.bold) estilo.negrita = true;
  const color = colorDe(celda.font?.color);
  if (color && color !== "#000000") estilo.color = color;
  const relleno = celda.fill;
  if (relleno?.type === "pattern" && relleno.pattern === "solid") {
    const fondo = colorDe(relleno.fgColor);
    if (fondo && fondo !== "#FFFFFF") estilo.fondo = fondo;
  }
  const h = celda.alignment?.horizontal;
  if (h === "center" || h === "centerContinuous") estilo.alineacion = "center";
  else if (h === "right") estilo.alineacion = "right";
  if (celda.alignment?.wrapText) estilo.ajustar = true;
  return Object.keys(estilo).length > 0 ? estilo : null;
}

// "B2:D3" → fila 2, columna 2, 2 filas, 3 columnas.
function leerRango(rango: string): CeldaCombinada | null {
  const m = rango.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i);
  if (!m) return null;
  const col = (letras: string) =>
    letras.toUpperCase().split("").reduce((n, l) => n * 26 + (l.charCodeAt(0) - 64), 0);
  const [c1, r1, c2, r2] = [col(m[1]), Number(m[2]), col(m[3]), Number(m[4])];
  return {
    fila: Math.min(r1, r2),
    columna: Math.min(c1, c2),
    filas: Math.abs(r2 - r1) + 1,
    columnas: Math.abs(c2 - c1) + 1,
  };
}

/** Arma la vista de una hoja con sus marcas (las del parseo más las de celda). */
export function construirHojaVista(
  ws: ExcelJS.Worksheet,
  marcasParseo: MarcaCelda[]
): HojaVista {
  // Hasta dónde llega lo escrito: la última fila y columna con texto.
  let ultimaFila = 0;
  let ultimaColumna = 0;
  ws.eachRow({ includeEmpty: false }, (fila, r) => {
    fila.eachCell({ includeEmpty: false }, (celda, c) => {
      if (textoParaVista(celda) === "") return;
      ultimaFila = Math.max(ultimaFila, r);
      ultimaColumna = Math.max(ultimaColumna, c);
    });
  });
  // Una marca fuera de lo escrito (ej. CANTIDAD TOTAL vacía al final) también se ve.
  for (const m of marcasParseo) {
    ultimaFila = Math.max(ultimaFila, m.fila);
    if (m.columna) ultimaColumna = Math.max(ultimaColumna, m.columna);
  }
  const filasArchivo = ultimaFila;
  ultimaFila = Math.min(ultimaFila, MAX_FILAS_VISTA);
  ultimaColumna = Math.min(ultimaColumna, MAX_COLUMNAS_VISTA);

  const filas: string[][] = [];
  const estilos: Record<string, EstiloCelda> = {};
  const formulas: string[] = [];
  for (let r = 1; r <= ultimaFila; r++) {
    const fila = ws.getRow(r);
    const celdas: string[] = [];
    fila.eachCell({ includeEmpty: false }, (celda, c) => {
      if (c > ultimaColumna) return;
      // Solo la celda principal de una combinada lleva el texto.
      if (celda.isMerged && celda.master !== celda) return;
      const texto = textoParaVista(celda);
      if (texto !== "") {
        while (celdas.length < c - 1) celdas.push("");
        celdas[c - 1] = texto;
      }
      const estilo = estiloDe(celda);
      if (estilo) estilos[claveCelda(r, c)] = estilo;
      const valor = celda.value;
      if (valor && typeof valor === "object" && ("formula" in valor || "sharedFormula" in valor)) {
        formulas.push(claveCelda(r, c));
      }
    });
    filas.push(celdas);
  }

  // El ancho que trae el archivo; la pantalla lo agranda si el texto no cabe (anchos-columnas.ts).
  const anchos: number[] = [];
  const columnasOcultas: number[] = [];
  for (let c = 1; c <= ultimaColumna; c++) {
    const columna = ws.getColumn(c);
    if (columna.hidden) columnasOcultas.push(c);
    const caracteres = columna.hidden ? 2 : (columna.width ?? ANCHO_POR_OMISION);
    anchos.push(Math.max(24, Math.min(360, Math.round(caracteres * 7 + 5))));
  }

  const merges = (ws.model as { merges?: string[] }).merges ?? [];
  const combinadas = merges
    .map(leerRango)
    .filter((m): m is CeldaCombinada => m !== null && m.fila <= ultimaFila && m.columna <= ultimaColumna)
    .map((m) => ({
      ...m,
      filas: Math.min(m.filas, ultimaFila - m.fila + 1),
      columnas: Math.min(m.columnas, ultimaColumna - m.columna + 1),
    }));

  const imagenes = new Set<string>();
  for (const img of ws.getImages()) {
    const r = Math.round(img.range.tl.nativeRow) + 1;
    const c = Math.floor(img.range.tl.nativeCol) + 1;
    if (r <= ultimaFila && c <= ultimaColumna) imagenes.add(claveCelda(r, c));
  }

  const marcas = [...marcasParseo, ...revisarCeldas(ws, ultimaFila, ultimaColumna)];

  return {
    nombre: ws.name,
    oculta: ws.state !== "visible",
    filaEncabezado: buscarEncabezados(ws)?.headerRowNumber ?? null,
    anchos,
    columnasOcultas,
    filas,
    filasArchivo,
    estilos,
    combinadas,
    imagenes: [...imagenes],
    formulas,
    marcas: ordenarMarcas(marcas),
  };
}

/** Vista de las hojas que se intentaron cargar, cada una con sus marcas. */
export function construirVistaArchivo(workbook: ExcelJS.Workbook, hojas: HojaPM[]): VistaArchivo {
  return {
    hojas: hojas.flatMap((hoja) => {
      const ws = workbook.worksheets[hoja.indiceHoja];
      return ws ? [construirHojaVista(ws, marcasDelParseo(hoja))] : [];
    }),
  };
}
