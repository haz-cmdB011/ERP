// Catálogo de procesos de Producción (migración lineas_madera_metal). Cada proceso es de una
// línea: Madera o Metal. Los 4 de siempre (Armado, Superficie Sólida, Barniz y Electrificación)
// son de Madera y no cambian de clave; los demás se dan de alta desde la app
// (/produccion/equipos/procesos, RPC guardar_proceso_produccion).
//
// El catálogo es el mismo para todos, así que vive aquí como registro del módulo: el servidor lo
// carga al armar la página (cargarCatalogoProcesos) y el navegador lo recibe del layout
// (CatalogoProcesos). Mientras no haya catálogo —o si la base aún no tiene la tabla— se usan los
// 4 de base, así una etiqueta nunca sale vacía.
//
// Qué ve cada quien: un usuario de Producción tiene su línea (perfiles.linea_produccion) y solo
// ve la suya; el desarrollador (sin línea) ve las dos. Las reglas reales viven en la base.

export type Linea = "madera" | "metal";
export const LINEAS: readonly Linea[] = ["madera", "metal"];
export const LINEA_LABELS: Record<Linea, string> = { madera: "Madera", metal: "Metal" };

export function esLinea(valor: unknown): valor is Linea {
  return valor === "madera" || valor === "metal";
}

export interface ProcesoCatalogo {
  clave: string;
  nombre: string;
  linea: Linea;
  orden: number;
  activo: boolean;
  es_base: boolean;
}

// Los de siempre, en el orden de la ruta sugerida de Madera. Espejo de la siembra de la migración.
export const PROCESOS_BASE: readonly ProcesoCatalogo[] = [
  { clave: "armado", nombre: "Armado", linea: "madera", orden: 1, activo: true, es_base: true },
  { clave: "superficie_solida", nombre: "Superficie Sólida", linea: "madera", orden: 2, activo: true, es_base: true },
  { clave: "barniz", nombre: "Barniz", linea: "madera", orden: 3, activo: true, es_base: true },
  { clave: "electrificacion", nombre: "Electrificación", linea: "madera", orden: 4, activo: true, es_base: true },
];

let catalogoActual: readonly ProcesoCatalogo[] = PROCESOS_BASE;

// Ordena: Madera primero, luego Metal; dentro de cada línea por su orden.
export function ordenarCatalogo(lista: readonly ProcesoCatalogo[]): ProcesoCatalogo[] {
  return [...lista].sort(
    (a, b) =>
      LINEAS.indexOf(a.linea) - LINEAS.indexOf(b.linea) ||
      a.orden - b.orden ||
      a.clave.localeCompare(b.clave)
  );
}

// Deja el catálogo que se usará en este proceso (servidor) o pestaña (navegador). Siempre trae
// los de base aunque la lista llegue vacía.
export function usarCatalogo(lista: readonly ProcesoCatalogo[] | null | undefined): void {
  const validos = (lista ?? []).filter((p) => p && typeof p.clave === "string" && esLinea(p.linea));
  const claves = new Set(validos.map((p) => p.clave));
  catalogoActual = ordenarCatalogo([...validos, ...PROCESOS_BASE.filter((p) => !claves.has(p.clave))]);
}

export function catalogoProcesos(): readonly ProcesoCatalogo[] {
  return catalogoActual;
}

export function procesoDe(clave: string): ProcesoCatalogo | undefined {
  return catalogoActual.find((p) => p.clave === clave);
}

// "Armado", o la clave tal cual si el proceso no está en el catálogo (nunca vacío).
export function nombreProceso(clave: string): string {
  return procesoDe(clave)?.nombre ?? clave;
}

// Un proceso desconocido se toma como Madera: así se comportaba todo antes de las líneas.
export function lineaDeProceso(clave: string): Linea {
  return procesoDe(clave)?.linea ?? "madera";
}

export function esProcesoConocido(valor: unknown): valor is string {
  return typeof valor === "string" && catalogoActual.some((p) => p.clave === valor);
}

// Procesos de una o varias líneas, en orden. Por omisión solo los activos.
export function procesosDeLineas(
  lineas: readonly Linea[],
  opciones: { incluirInactivos?: boolean } = {}
): ProcesoCatalogo[] {
  return catalogoActual.filter((p) => lineas.includes(p.linea) && (opciones.incluirInactivos || p.activo));
}

// Las claves de todos los procesos activos, en orden (Madera y luego Metal).
export function clavesActivas(): string[] {
  return catalogoActual.filter((p) => p.activo).map((p) => p.clave);
}

// Líneas que ve un usuario: la suya, o las dos si no tiene (desarrollador).
export function lineasVisibles(lineaUsuario: Linea | null | undefined): Linea[] {
  return lineaUsuario ? [lineaUsuario] : [...LINEAS];
}

export function procesoVisible(clave: string, lineaUsuario: Linea | null | undefined): boolean {
  return !lineaUsuario || lineaDeProceso(clave) === lineaUsuario;
}

// ¿Un mueble de este material (MADERA, METAL, HIBRIDO... del PM) le toca a la línea? Metal: los
// de METAL y los HÍBRIDOS; Madera: todos menos los solo de METAL. Sirve para lo que aún no tiene
// ruta (por liberar); con ruta manda la ruta.
export function materialEsDeLinea(material: string | null | undefined, linea: Linea | null | undefined): boolean {
  if (!linea) return true;
  const m = (material ?? "").trim().toUpperCase();
  return linea === "metal" ? m === "METAL" || m === "HIBRIDO" : m !== "METAL";
}
