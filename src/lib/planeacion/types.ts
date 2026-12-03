import type { FaseTaller } from "./fases-taller";

export type TipoRegistroItem = "MO" | "FU";

export type CategoriaComponente = "MOBILIARIO" | "FUNCION" | "PERIMETRO";

// Imagen embebida como objeto flotante en la columna IMAGEN del Excel,
// extraída en memoria durante el parseo. No es jsonb-safe (trae el buffer
// binario): se sube a Storage antes de llamar al RPC de ingestión, que solo
// recibe las rutas resultantes (ver imagen_paths en route.ts).
export interface ImagenExtraida {
  buffer: Buffer;
  extension: string;
}

export type EstadoLiberacion = "pendiente" | "enviado_a_produccion";

export interface PlaneacionItemParsed {
  item_code: number;
  // MO (padre) / FU (hijo) se determina por la forma del ITEM (entero vs
  // decimal), no por el texto de la columna COMPONENTE. Excepción: un
  // decimal marcado MO sin su entero en la hoja es MO (ver parser).
  tipo_registro: TipoRegistroItem;
  // Categoría real de la columna COMPONENTE (MOB/MO, FUN/FU, PER...),
  // independiente de si la fila es padre o hijo: un PER puede ser padre,
  // y sus hijos pueden venir etiquetados MOB o FUN indistintamente.
  // Es opcional: algunos proyectos usan esa columna para otra cosa (ej.
  // códigos de modelo) y no siguen esta clasificación en absoluto.
  categoria_componente: CategoriaComponente | null;
  tipo_material: string | null;
  etapa: string | null;
  nivel: string | null;
  departamento: string | null;
  elevacion: string | null;
  modelo: string | null;
  descripcion: string | null;
  cantidad_x_mueble: number | null;
  unidad: string | null;
  cantidad_total: number;
  acabados: string | null;
  observaciones: string | null;
  fila_excel_origen: number;
  // Imágenes ancladas a esta fila en la columna IMAGEN (puede haber varias
  // sobre el mismo ítem; se observaron hasta 6 en archivos reales).
  imagenes: ImagenExtraida[];
  // Banderas de validación de Planeación (Filtros Rápidos de Liberación).
  // null = la columna no existe en este archivo (no todos los PM la traen),
  // distinto de false = existe y está marcada como no cumplida.
  ingenieria: boolean | null;
  lista_insumos: string | null;
  suministro_mats: boolean | null;
  // Solo incluye las fases cuya columna existe en el archivo.
  fases_taller: Partial<Record<FaseTaller, boolean>>;
}

export interface PlaneacionMetadata {
  proyecto_nombre: string;
  cliente: string;
  numero_pedido: string;
  fecha_pedido: string | null; // ISO date (YYYY-MM-DD)
  fecha_entrega: string | null; // ISO date (YYYY-MM-DD)
}

export interface FilaError {
  fila: number;
  // Columna (desde 1) de la celda con el problema, si se sabe: la vista del
  // archivo marca esa celda (ver vista-excel.ts).
  columna?: number;
  mensaje: string;
}

export interface ParseResultOk {
  ok: true;
  metadata: PlaneacionMetadata;
  items: PlaneacionItemParsed[];
  filasTotales: number;
  // Datos incompletos que no impiden la carga (ej. un ítem sin descripción
  // o sin cantidad): se guardan igual y se muestran para revisarlos.
  avisos: FilaError[];
  // Columna (desde 1) de cada encabezado reconocido, por su nombre canónico.
  columnas: Record<string, number>;
}

export interface ParseResultError {
  ok: false;
  errores: FilaError[];
  filasTotales: number;
}

export type ParseResult = ParseResultOk | ParseResultError;
