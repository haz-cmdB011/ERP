import { letraColumna } from "./formato";

// Tipos y ayudantes de la vista del Excel sin exceljs: los usa la pantalla.
// La vista se arma en el servidor con vista-excel.ts.

export type NivelMarca = "error" | "aviso";

export interface MarcaCelda {
  // Fila de Excel (desde 1); 0 = del archivo en general, sin celda.
  fila: number;
  // Columna (desde 1); null = toda la fila.
  columna: number | null;
  nivel: NivelMarca;
  mensaje: string;
}

export interface EstiloCelda {
  negrita?: true;
  // Colores "#RRGGBB" del propio Excel.
  fondo?: string;
  color?: string;
  alineacion?: "left" | "center" | "right";
  ajustar?: true;
}

export interface CeldaCombinada {
  fila: number;
  columna: number;
  filas: number;
  columnas: number;
}

export interface HojaVista {
  nombre: string;
  oculta: boolean;
  filaEncabezado: number | null;
  // Ancho en píxeles de cada columna, desde la A.
  anchos: number[];
  // Columnas (desde 1) ocultas en Excel: se muestran igual (sus datos sí se leen), marcadas.
  columnasOcultas?: number[];
  // Una entrada por fila desde la 1; cada una con el texto de sus celdas desde
  // la A (sin las vacías del final).
  filas: string[][];
  // Filas del archivo; si son más que las que trae `filas`, la vista se cortó.
  filasArchivo: number;
  // Por "fila:columna", solo las celdas con formato distinto al normal.
  estilos: Record<string, EstiloCelda>;
  combinadas: CeldaCombinada[];
  // "fila:columna" de las celdas donde empieza una imagen del Excel.
  imagenes: string[];
  // "fila:columna" de las celdas con fórmula: al corregirlas queda el valor escrito.
  formulas: string[];
  marcas: MarcaCelda[];
}

export interface VistaArchivo {
  hojas: HojaVista[];
}

// Una celda corregida en el visor: se aplica al Excel (editar-excel.ts) y el archivo se vuelve a cargar.
export interface EdicionCelda {
  hoja: string;
  fila: number;
  columna: number;
  valor: string;
}

export function claveCelda(fila: number, columna: number): string {
  return `${fila}:${columna}`;
}

export function referenciaCelda(fila: number, columna: number | null): string {
  return columna ? `${letraColumna(columna)}${fila}` : `Fila ${fila}`;
}

export function ordenarMarcas(marcas: MarcaCelda[]): MarcaCelda[] {
  return [...marcas].sort(
    (a, b) =>
      a.fila - b.fila ||
      (a.columna ?? 0) - (b.columna ?? 0) ||
      (a.nivel === b.nivel ? 0 : a.nivel === "error" ? -1 : 1)
  );
}
