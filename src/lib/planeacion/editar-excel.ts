import JSZip from "jszip";
import { letraColumna } from "./formato";
import type { EdicionCelda } from "./vista-excel-tipos";

/**
 * Corrige celdas de un Excel ya subido (las que la persona editó en el visor) tocando solo el XML de
 * esas celdas: imágenes, formatos, celdas combinadas, macros y lo demás del archivo quedan como
 * estaban. Con exceljs habría que leer y reescribir el libro completo, y en esa vuelta se pierden
 * cosas (formas, algunos formatos) y se gasta mucha memoria con un PM grande.
 *
 * Una celda corregida queda con el valor escrito: si tenía fórmula, se quita. Las fórmulas que
 * dependen de ella no se recalculan aquí (se lee el último valor que guardó Excel); por eso el libro
 * queda marcado para recalcularse completo la próxima vez que se abra en Excel.
 */

export const MAX_EDICIONES = 1000;
export const MAX_LARGO_VALOR = 1000;
const MAX_FILA_EXCEL = 1_048_576;
const MAX_COLUMNA_EXCEL = 16_384;
const MAX_LARGO_HOJA = 100;

export class ErrorEdicion extends Error {}

/** Revisa lo que llega del navegador: lista de { hoja, fila, columna, valor }. */
export function leerEdiciones(crudo: unknown): EdicionCelda[] | { error: string } {
  if (crudo === undefined || crudo === null) return [];
  if (!Array.isArray(crudo)) return { error: "Las correcciones no tienen el formato esperado." };
  if (crudo.length > MAX_EDICIONES) {
    return { error: `Son demasiadas correcciones a la vez (máximo ${MAX_EDICIONES}).` };
  }
  // La última corrección de una celda es la que vale.
  const porCelda = new Map<string, EdicionCelda>();
  for (const e of crudo) {
    if (!e || typeof e !== "object") return { error: "Una corrección no tiene el formato esperado." };
    const { hoja, fila, columna, valor } = e as Record<string, unknown>;
    if (typeof hoja !== "string" || !hoja || hoja.length > MAX_LARGO_HOJA) {
      return { error: "Una corrección no dice en qué hoja va." };
    }
    if (!Number.isInteger(fila) || (fila as number) < 1 || (fila as number) > MAX_FILA_EXCEL) {
      return { error: "Una corrección trae una fila inválida." };
    }
    if (!Number.isInteger(columna) || (columna as number) < 1 || (columna as number) > MAX_COLUMNA_EXCEL) {
      return { error: "Una corrección trae una columna inválida." };
    }
    if (typeof valor !== "string" || valor.length > MAX_LARGO_VALOR) {
      return { error: `El texto de una corrección es demasiado largo (máximo ${MAX_LARGO_VALOR} caracteres).` };
    }
    const edicion = { hoja, fila: fila as number, columna: columna as number, valor };
    porCelda.set(`${hoja}\u0000${edicion.fila}:${edicion.columna}`, edicion);
  }
  return [...porCelda.values()];
}

// ---------------------------------------------------------------------------
// XML

function escaparXml(texto: string): string {
  return texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function desescaparXml(texto: string): string {
  return texto
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}

// Caracteres que XML 1.0 no admite (controles salvo tabulador y saltos de línea).
const CONTROLES_INVALIDOS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function atributo(etiqueta: string, nombre: string): string | null {
  const m = etiqueta.match(new RegExp(`\\s${nombre}\\s*=\\s*"([^"]*)"`)) ?? etiqueta.match(new RegExp(`\\s${nombre}\\s*=\\s*'([^']*)'`));
  return m ? m[1] : null;
}

// "AB12" → { fila: 12, columna: 28 }.
function leerReferencia(ref: string): { fila: number; columna: number } | null {
  const m = ref.match(/^([A-Z]+)(\d+)$/i);
  if (!m) return null;
  const columna = m[1].toUpperCase().split("").reduce((n, l) => n * 26 + (l.charCodeAt(0) - 64), 0);
  return { fila: Number(m[2]), columna };
}

// Un número escrito tal cual ("12", "-3.5", "0.25"): se guarda como número para que se lea igual que
// si se hubiera tecleado en Excel. Lo demás (incluido "3,5" o "007") queda como texto.
const NUMERO = /^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,10})?$/;

function celdaNueva(prefijo: string, ref: string, estilo: string | null, valor: string): string {
  const s = estilo !== null ? ` s="${escaparXml(estilo)}"` : "";
  const limpio = valor.replace(CONTROLES_INVALIDOS, "");
  const recortado = limpio.trim();
  if (recortado === "") return `<${prefijo}c r="${ref}"${s}/>`;
  if (NUMERO.test(recortado)) return `<${prefijo}c r="${ref}"${s}><${prefijo}v>${recortado}</${prefijo}v></${prefijo}c>`;
  return (
    `<${prefijo}c r="${ref}"${s} t="inlineStr"><${prefijo}is><${prefijo}t xml:space="preserve">` +
    `${escaparXml(limpio)}</${prefijo}t></${prefijo}is></${prefijo}c>`
  );
}

interface Encontrado {
  inicio: number;
  fin: number;
  texto: string;
}

// Elementos <tag ...>...</tag> o <tag .../> de primer nivel dentro de `xml` (sin anidarse entre sí,
// como <row> dentro de <sheetData> o <c> dentro de <row>).
function* elementos(xml: string, tag: string): Generator<Encontrado & { apertura: string }> {
  const abre = new RegExp(`<${tag}(?=[\\s/>])[^>]*>`, "g");
  let m: RegExpExecArray | null;
  while ((m = abre.exec(xml))) {
    const apertura = m[0];
    const inicio = m.index;
    let fin: number;
    if (apertura.endsWith("/>")) {
      fin = inicio + apertura.length;
    } else {
      const cierre = `</${tag}>`;
      const i = xml.indexOf(cierre, inicio + apertura.length);
      if (i < 0) throw new ErrorEdicion("El archivo tiene una hoja mal formada.");
      fin = i + cierre.length;
    }
    yield { inicio, fin, texto: xml.slice(inicio, fin), apertura };
    abre.lastIndex = fin;
  }
}

// Si la celda era la principal de una fórmula compartida, las celdas que la usaban se quedan con su
// último valor (sin la fórmula): sin la principal, Excel y el lector no sabrían qué fórmula era.
function soltarFormulaCompartida(xmlHoja: string, prefijo: string, si: string): string {
  const compartida = new RegExp(`<${prefijo}f(?=[\\s/>])[^>]*\\bt\\s*=\\s*"shared"[^>]*\\bsi\\s*=\\s*"${si}"[^>]*?(?:/>|>[^<]*</${prefijo}f>)`, "g");
  const compartidaInversa = new RegExp(`<${prefijo}f(?=[\\s/>])[^>]*\\bsi\\s*=\\s*"${si}"[^>]*\\bt\\s*=\\s*"shared"[^>]*?(?:/>|>[^<]*</${prefijo}f>)`, "g");
  return xmlHoja.replace(compartida, "").replace(compartidaInversa, "");
}

/** Aplica las correcciones a una hoja (su XML) y devuelve el XML nuevo. */
export function editarXmlHoja(xmlHoja: string, ediciones: { fila: number; columna: number; valor: string }[]): string {
  const datos = xmlHoja.match(/<(\w+:)?sheetData(?=[\s/>])[^>]*?(\/?)>/);
  if (!datos) throw new ErrorEdicion("No se encontró la tabla de datos de la hoja.");
  const prefijo = datos[1] ?? "";
  let xml = xmlHoja;
  // <sheetData/> vacía: se abre para poder meter filas.
  if (datos[2] === "/") {
    xml = xml.replace(datos[0], `<${prefijo}sheetData></${prefijo}sheetData>`);
  }

  // Por fila, y dentro de cada fila por columna, para insertar en orden.
  const ordenadas = [...ediciones].sort((a, b) => a.fila - b.fila || a.columna - b.columna);
  const compartidasSueltas = new Set<string>();

  for (const e of ordenadas) {
    const ref = `${letraColumna(e.columna)}${e.fila}`;
    const abreDatos = xml.search(new RegExp(`<${prefijo}sheetData(?=[\\s>])[^>]*>`));
    const inicioDatos = xml.indexOf(">", abreDatos) + 1;
    const finDatos = xml.indexOf(`</${prefijo}sheetData>`, inicioDatos);
    const cuerpo = xml.slice(inicioDatos, finDatos);

    let filaEncontrada: (Encontrado & { apertura: string }) | null = null;
    let insertarFilaEn = cuerpo.length;
    for (const fila of elementos(cuerpo, `${prefijo}row`)) {
      const r = Number(atributo(fila.apertura, "r"));
      if (!r) throw new ErrorEdicion("La hoja tiene filas sin número; no se puede corregir desde aquí.");
      if (r === e.fila) {
        filaEncontrada = fila;
        break;
      }
      if (r > e.fila) {
        insertarFilaEn = fila.inicio;
        break;
      }
    }

    let cuerpoNuevo: string;
    if (!filaEncontrada) {
      const filaNueva = `<${prefijo}row r="${e.fila}">${celdaNueva(prefijo, ref, null, e.valor)}</${prefijo}row>`;
      cuerpoNuevo = cuerpo.slice(0, insertarFilaEn) + filaNueva + cuerpo.slice(insertarFilaEn);
    } else {
      const fila = filaEncontrada;
      const autocerrada = fila.apertura.endsWith("/>");
      const aperturaFila = autocerrada ? fila.apertura.replace(/\s*\/>$/, ">") : fila.apertura;
      const celdas = autocerrada ? "" : fila.texto.slice(fila.apertura.length, fila.texto.length - `</${prefijo}row>`.length);
      // Estilo de la fila (si lo tiene) para una celda que no existía.
      const estiloFila = atributo(fila.apertura, "customFormat") === "1" ? atributo(fila.apertura, "s") : null;

      let celdasNuevas: string | null = null;
      let insertarCeldaEn = celdas.length;
      for (const c of elementos(celdas, `${prefijo}c`)) {
        const pos = leerReferencia(atributo(c.apertura, "r") ?? "");
        if (!pos) throw new ErrorEdicion("La hoja tiene celdas sin referencia; no se puede corregir desde aquí.");
        if (pos.columna === e.columna) {
          // Fórmula compartida de la que esta celda es la principal (lleva ref="A1:A9").
          const formula = c.texto.match(new RegExp(`<${prefijo}f(?=[\\s/>])[^>]*>`));
          if (formula && atributo(formula[0], "t") === "shared" && atributo(formula[0], "ref")) {
            const si = atributo(formula[0], "si");
            if (si !== null) compartidasSueltas.add(si);
          }
          celdasNuevas = celdas.slice(0, c.inicio) + celdaNueva(prefijo, ref, atributo(c.apertura, "s"), e.valor) + celdas.slice(c.fin);
          break;
        }
        if (pos.columna > e.columna) {
          insertarCeldaEn = c.inicio;
          break;
        }
      }
      if (celdasNuevas === null) {
        celdasNuevas =
          celdas.slice(0, insertarCeldaEn) + celdaNueva(prefijo, ref, estiloFila, e.valor) + celdas.slice(insertarCeldaEn);
      }
      // `spans` dice qué columnas usa la fila; es opcional y una celda nueva podría quedar fuera.
      const aperturaSinSpans = aperturaFila.replace(/\sspans\s*=\s*"[^"]*"/, "");
      const filaNueva = `${aperturaSinSpans}${celdasNuevas}</${prefijo}row>`;
      cuerpoNuevo = cuerpo.slice(0, fila.inicio) + filaNueva + cuerpo.slice(fila.fin);
    }
    xml = xml.slice(0, inicioDatos) + cuerpoNuevo + xml.slice(finDatos);
  }

  for (const si of compartidasSueltas) xml = soltarFormulaCompartida(xml, prefijo, si);
  // El rango usado (<dimension>) es opcional: se quita para que no quede corto si se escribió fuera.
  xml = xml.replace(new RegExp(`<${prefijo}dimension(?=[\\s/>])[^>]*/>`), "");
  return xml;
}

// ---------------------------------------------------------------------------
// Libro

function resolverRuta(base: string, destino: string): string {
  if (destino.startsWith("/")) return destino.slice(1);
  const partes = base.split("/").slice(0, -1);
  for (const p of destino.split("/")) {
    if (p === "..") partes.pop();
    else if (p !== ".") partes.push(p);
  }
  return partes.join("/");
}

/** Ruta dentro del ZIP del XML de cada hoja, por su nombre visible. */
async function rutasDeHojas(zip: JSZip): Promise<Map<string, string>> {
  const libro = await zip.file("xl/workbook.xml")?.async("string");
  const rels = await zip.file("xl/_rels/workbook.xml.rels")?.async("string");
  if (!libro || !rels) throw new ErrorEdicion("El archivo no parece un libro de Excel.");

  const destinos = new Map<string, string>();
  for (const m of rels.matchAll(/<(?:\w+:)?Relationship\b[^>]*>/g)) {
    const id = atributo(m[0], "Id");
    const destino = atributo(m[0], "Target");
    if (id && destino) destinos.set(id, resolverRuta("xl/workbook.xml", desescaparXml(destino)));
  }
  const rutas = new Map<string, string>();
  for (const m of libro.matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)) {
    const nombre = atributo(m[0], "name");
    const id = m[0].match(/\s(?:\w+:)?id\s*=\s*"([^"]*)"/)?.[1];
    const ruta = id ? destinos.get(id) : undefined;
    if (nombre !== null && ruta) rutas.set(desescaparXml(nombre), ruta);
  }
  return rutas;
}

// La cadena de cálculo (calcChain) lista las celdas con fórmula; si se quitó una fórmula y sigue ahí,
// Excel pide "reparar" el archivo. Es opcional: Excel la rehace sola.
async function quitarCadenaDeCalculo(zip: JSZip): Promise<void> {
  if (!zip.file("xl/calcChain.xml")) return;
  zip.remove("xl/calcChain.xml");
  const tipos = await zip.file("[Content_Types].xml")?.async("string");
  if (tipos) {
    zip.file("[Content_Types].xml", tipos.replace(/<Override\b[^>]*PartName\s*=\s*"\/xl\/calcChain\.xml"[^>]*\/>/, ""));
  }
  const rels = await zip.file("xl/_rels/workbook.xml.rels")?.async("string");
  if (rels) {
    zip.file(
      "xl/_rels/workbook.xml.rels",
      rels.replace(/<(?:\w+:)?Relationship\b[^>]*Target\s*=\s*"(?:\/xl\/)?calcChain\.xml"[^>]*\/>/, "")
    );
  }
}

// Que Excel recalcule todo al abrir el archivo corregido (las fórmulas que dependían de una celda
// corregida guardan el valor de antes).
async function recalcularAlAbrir(zip: JSZip): Promise<void> {
  const libro = await zip.file("xl/workbook.xml")?.async("string");
  if (!libro) return;
  const calc = libro.match(/<(\w+:)?calcPr\b[^>]*?\/?>/);
  if (!calc || /fullCalcOnLoad/.test(calc[0])) return;
  const nuevo = calc[0].replace(/^<(\w+:)?calcPr\b/, (inicio) => `${inicio} fullCalcOnLoad="1"`);
  zip.file("xl/workbook.xml", libro.replace(calc[0], nuevo));
}

/** Devuelve el Excel con las celdas corregidas. Lanza ErrorEdicion si no se puede. */
export async function aplicarEdiciones(buffer: Buffer, ediciones: EdicionCelda[]): Promise<Buffer> {
  if (ediciones.length === 0) return buffer;
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new ErrorEdicion("No se pudo abrir el archivo para corregirlo.");
  }
  const rutas = await rutasDeHojas(zip);

  const porHoja = new Map<string, EdicionCelda[]>();
  for (const e of ediciones) porHoja.set(e.hoja, [...(porHoja.get(e.hoja) ?? []), e]);

  for (const [hoja, lista] of porHoja) {
    const ruta = rutas.get(hoja);
    const archivo = ruta ? zip.file(ruta) : null;
    if (!archivo) throw new ErrorEdicion(`El archivo no tiene una hoja llamada “${hoja}”.`);
    const xml = await archivo.async("string");
    zip.file(ruta!, editarXmlHoja(xml, lista));
  }

  await quitarCadenaDeCalculo(zip);
  await recalcularAlAbrir(zip);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
