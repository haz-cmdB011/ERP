// Ruta de Producción: la lista ordenada de procesos por los que pasa algo (Armado →
// Superficie Sólida → Barniz → Electrificación...). Los pasos se pueden repetir (Armado →
// Barniz → Armado). La ruta es del mueble completo (migración ruta_por_mueble_completo); las
// partes de su despiece solo conservan la que tenían cuando se asignaban aparte (migración
// rutas_por_parte). Las reglas reales viven en la base (guardar_ruta_produccion,
// crear_asignacion_produccion); aquí solo lo que comparte la interfaz.

import { type Proceso } from "./asignaciones";
import { admiteElectrificacion } from "./electrificacion";
import { lineaDeProceso, nombreProceso, procesosDeLineas, type Linea } from "./procesos";
import { admiteSuperficieSolida } from "./superficie-solida";

// Mismo límite que valida la base: por línea (Madera y Metal), migración lineas_madera_metal.
export const MAX_PASOS = 12;

// Lo que decide la ruta sugerida de un mueble: si lleva Superficie Sólida y Electrificación
// (por su descripción o la de sus componentes) y su material (METAL / HIBRIDO llevan los
// procesos de Metal). armado y barniz quedan por compatibilidad: siempre van en Madera.
export interface AplicaRuta {
  superficie_solida: boolean;
  electrificacion: boolean;
  armado?: boolean;
  barniz?: boolean;
  material?: string | null;
}

export function aplicaDeMueble(
  descripcion: string | null | undefined,
  hijos: readonly string[] | undefined,
  material: string | null | undefined
): AplicaRuta {
  return {
    armado: true,
    barniz: true,
    electrificacion: admiteElectrificacion(descripcion ?? null, hijos ?? []),
    superficie_solida: admiteSuperficieSolida(descripcion ?? null, hijos ?? []),
    material: material ?? null,
  };
}

// Un paso de la ruta. id es null mientras la ruta no se ha guardado (es la
// sugerida): la base la crea con la primera asignación o al guardarla.
export interface PasoRuta {
  id: string | null;
  proceso: Proceso;
}

// La sugerida. Madera: Armado y Barniz siempre; S.S. y Electrificación solo si el mueble las
// lleva (por su descripción o la de sus componentes). Metal: sus procesos activos, en su orden,
// si el mueble es de METAL o HÍBRIDO; un mueble solo de METAL ya no lleva Madera (mientras no
// haya procesos de Metal, sigue con la de Madera). Espejo de ruta_sugerida_produccion.
export function rutaSugerida(aplica: AplicaRuta): PasoRuta[] {
  const material = (aplica.material ?? "").trim().toUpperCase();
  const metal = procesosDeLineas(["metal"]).map((p) => p.clave);
  const madera = [
    "armado",
    ...(aplica.superficie_solida ? ["superficie_solida"] : []),
    "barniz",
    ...(aplica.electrificacion ? ["electrificacion"] : []),
  ];
  const procesos = [
    ...(material === "METAL" && metal.length > 0 ? [] : madera),
    ...(material === "METAL" || material === "HIBRIDO" ? metal : []),
  ];
  return procesos.map((proceso) => ({ id: null, proceso }));
}

// Los procesos que se pueden agregar a una ruta, en orden: los activos de las líneas dadas.
export function procesosParaRuta(lineas: readonly Linea[]): Proceso[] {
  return procesosDeLineas(lineas).map((p) => p.clave);
}

// Los pasos de una línea (carril) de la ruta, en su orden.
export function pasosDeLinea<T extends { proceso: Proceso }>(ruta: readonly T[], linea: Linea): T[] {
  return ruta.filter((p) => lineaDeProceso(p.proceso) === linea);
}

// Une lo que se editó de una línea con los pasos de las demás, como lo guarda la base: Madera
// primero y Metal después (el orden solo importa dentro de cada línea).
export function unirLinea<T extends { proceso: Proceso }>(
  ruta: readonly T[],
  linea: Linea,
  nuevos: readonly T[]
): T[] {
  const madera = linea === "madera" ? [...nuevos] : pasosDeLinea(ruta, "madera");
  const metal = linea === "metal" ? [...nuevos] : pasosDeLinea(ruta, "metal");
  return [...madera, ...metal];
}

// La ruta del mueble completo: la guardada o, si aún no tiene, la sugerida. Es la única
// ruta del mueble aunque tenga despiece (migración ruta_por_mueble_completo): se elige en
// el carrito y el mueble se asigna completo. Solo un mueble que ya trabajaba por partes
// (de antes) puede tener la suya vacía. Espejo de asegurar_ruta_produccion.
export function rutaDelMueble(
  guardada: PasoRuta[] | undefined,
  aplica: AplicaRuta,
  partesConRuta: boolean
): PasoRuta[] {
  if (guardada && (guardada.length > 0 || partesConRuta)) return guardada;
  return rutaSugerida(aplica);
}

// La ruta de una parte del despiece: solo la que guardó cuando las partes se asignaban
// aparte (de antes). Las demás no llevan procesos propios.
export function rutaDeParte(guardada: PasoRuta[] | undefined): PasoRuta[] {
  return guardada ?? [];
}

// Los pasos a guardar para una lista de procesos elegida (en el carrito), conservando el
// id de los pasos guardados que siguen: el n-ésimo Armado nuevo es el n-ésimo guardado.
// Así un paso con asignaciones no se quita solo por volver a elegir la misma ruta.
export function pasosConIds(procesos: readonly Proceso[], guardada: readonly PasoRuta[]): PasoRuta[] {
  const usados = new Set<string>();
  return procesos.map((proceso) => {
    const previo = guardada.find((p) => p.proceso === proceso && !!p.id && !usados.has(p.id));
    if (previo?.id) usados.add(previo.id);
    return { id: previo?.id ?? null, proceso };
  });
}

// "Armado" si el proceso va una sola vez en la ruta; "Armado 1", "Armado 2"
// si se repite (un proceso es de una sola línea, así que cuenta igual dentro de su carril).
export function etiquetaPaso(ruta: PasoRuta[], indice: number): string {
  const proceso = ruta[indice].proceso;
  const veces = ruta.filter((p) => p.proceso === proceso).length;
  if (veces <= 1) return nombreProceso(proceso);
  const n = ruta.slice(0, indice + 1).filter((p) => p.proceso === proceso).length;
  return `${nombreProceso(proceso)} ${n}`;
}

// "Armado → Barniz → Armado".
export function textoRuta(ruta: PasoRuta[]): string {
  return ruta.map((p) => nombreProceso(p.proceso)).join(" → ");
}

// Lo que se manda a guardar_ruta_produccion.
export function pasosParaGuardar(ruta: PasoRuta[]): { id: string | null; proceso: Proceso }[] {
  return ruta.map((p) => ({ id: p.id, proceso: p.proceso }));
}

// Mueve un paso una posición (-1 arriba, +1 abajo). Fuera de rango no cambia.
export function moverPaso<T>(ruta: T[], indice: number, direccion: -1 | 1): T[] {
  const destino = indice + direccion;
  if (indice < 0 || indice >= ruta.length || destino < 0 || destino >= ruta.length) return ruta;
  const nueva = [...ruta];
  [nueva[indice], nueva[destino]] = [nueva[destino], nueva[indice]];
  return nueva;
}

// ¿Se puede mover el paso? Dos pasos con asignaciones no cambian de orden entre sí (lo
// listo y lo adelantado de cada uno dependen de su paso anterior); la base también lo
// rechaza (guardar_ruta_produccion).
export function puedeMover(pasos: readonly { bloqueado: boolean }[], indice: number, direccion: -1 | 1): boolean {
  const destino = indice + direccion;
  if (indice < 0 || indice >= pasos.length || destino < 0 || destino >= pasos.length) return false;
  return !(pasos[indice].bloqueado && pasos[destino].bloqueado);
}

// Todos los pasos guardados de un mueble para elegir uno (a dónde regresa lo rechazado en
// la revisión final, o dónde nació la falla): primero los de cada parte y después los del
// mueble completo. Los de la sugerida (sin id) no salen.
export function pasosDeTodasLasRutas(
  ruta: PasoRuta[],
  partes: readonly { descripcion: string; ruta: PasoRuta[] }[]
): { id: string; etiqueta: string }[] {
  const de = (pasos: PasoRuta[], prefijo: string) =>
    pasos.flatMap((p, n) => (p.id ? [{ id: p.id, etiqueta: `${prefijo}${n + 1}. ${etiquetaPaso(pasos, n)}` }] : []));
  if (partes.length === 0) return de(ruta, "");
  return [...partes.flatMap((p) => de(p.ruta, `${p.descripcion} · `)), ...de(ruta, "Mueble completo · ")];
}

// El paso anterior de la misma línea (Madera y Metal son carriles que avanzan cada uno por su
// cuenta); -1 si es el primero de su línea. Espejo de crear_asignacion_produccion.
export function indiceAnteriorEnLinea(ruta: readonly { proceso: Proceso }[], indice: number): number {
  if (indice < 0 || indice >= ruta.length) return -1;
  const linea = lineaDeProceso(ruta[indice].proceso);
  for (let j = indice - 1; j >= 0; j--) {
    if (lineaDeProceso(ruta[j].proceso) === linea) return j;
  }
  return -1;
}

// El último paso de cada línea que la ruta lleve (índices, en orden). La revisión final
// espera a todos. Espejo de piezas_listas_revision_final.
export function ultimosPorLinea(ruta: readonly { proceso: Proceso }[]): number[] {
  const ultimo = new Map<Linea, number>();
  ruta.forEach((p, i) => ultimo.set(lineaDeProceso(p.proceso), i));
  return [...ultimo.values()].sort((a, b) => a - b);
}
