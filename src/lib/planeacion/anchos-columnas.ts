import { claveCelda, type HojaVista } from "./vista-excel-tipos";

/**
 * Ancho de cada columna del visor como el "Autoajustar ancho de columna" de Excel: el del texto más
 * largo de la columna (o el del archivo, si es mayor), con un tope. Lo que pase del tope se acomoda en
 * varias líneas y la fila crece. Muchos PM traen columnas muy angostas u ocultas que en Excel se
 * leen bien porque el texto se desborda a la celda vecina; en el visor quedaban cortadas con "…".
 */

export const ANCHO_MINIMO = 40;
export const ANCHO_MAXIMO = 320;
// Relleno de la celda (px-1 a cada lado), su borde y el triángulo de la marca.
const RELLENO = 16;

/** Mide en píxeles un texto de una línea (negrita o no). */
export type MedirTexto = (texto: string, negrita: boolean) => number;

// Sin navegador (pruebas): aproximación de 7 px por carácter, como en el cálculo del archivo.
export const medirAproximado: MedirTexto = (texto, negrita) => texto.length * (negrita ? 7.6 : 7);

export function anchosAjustados(
  hoja: Pick<HojaVista, "anchos" | "filas" | "estilos" | "combinadas" | "columnasOcultas">,
  medir: MedirTexto = medirAproximado,
  // Texto corregido por "fila:columna": una corrección más larga también ensancha su columna.
  corregidas?: Map<string, string>
): number[] {
  // Una celda combinada a lo ancho reparte su texto entre varias columnas: no ensancha ninguna.
  const anchasCombinadas = new Set(
    hoja.combinadas.filter((m) => m.columnas > 1).map((m) => claveCelda(m.fila, m.columna))
  );
  const ocultas = new Set(hoja.columnasOcultas ?? []);
  const necesario = hoja.anchos.map(() => 0);

  const considerar = (fila: number, columna: number, texto: string) => {
    if (!texto || columna > necesario.length) return;
    const clave = claveCelda(fila, columna);
    if (anchasCombinadas.has(clave)) return;
    const negrita = !!hoja.estilos[clave]?.negrita;
    // Con saltos de línea manda el renglón más largo.
    const largo = Math.max(...texto.split("\n").map((linea) => medir(linea, negrita)));
    necesario[columna - 1] = Math.max(necesario[columna - 1], largo + RELLENO);
  };

  hoja.filas.forEach((celdas, i) => celdas.forEach((texto, j) => considerar(i + 1, j + 1, texto)));
  for (const [clave, texto] of corregidas ?? []) {
    const [fila, columna] = clave.split(":").map(Number);
    considerar(fila, columna, texto);
  }

  return hoja.anchos.map((delArchivo, i) => {
    // Una oculta solo ocupa lo que necesita su texto: su ancho en el archivo no dice nada.
    const base = ocultas.has(i + 1) ? 0 : delArchivo;
    const ancho = Math.max(base, necesario[i]);
    return Math.round(Math.min(ANCHO_MAXIMO, Math.max(ocultas.has(i + 1) && !necesario[i] ? 24 : ANCHO_MINIMO, ancho)));
  });
}
