"use client";

import Link from "next/link";
import { describirCambios, type ImpactoPm } from "@/lib/planeacion/impacto-version";
import { referenciaCelda, type EdicionCelda, type VistaArchivo } from "@/lib/planeacion/vista-excel-tipos";
import VisorExcel, { type CorreccionVisor } from "./visor-excel";

// Lo que comparten la pantalla de carga y la corrección de un PM ya cargado (o de un archivo
// rechazado): la llamada a /api/planeacion/upload, las preguntas que puede hacer antes de cargar y
// cómo se muestra el resultado, con el Excel a la vista.

export interface FilaError {
  fila: number;
  columna?: number;
  mensaje: string;
}

// Un PM cargado: cada hoja del Excel con formato de PM es uno.
export interface PedidoCargado {
  hoja: string;
  numero_pedido: string;
  pedido_id: string;
  numero_version: number;
  items_mo: number;
  items_fu: number;
  // Ya estaba cargado con los mismos ítems: no se creó versión nueva.
  sin_cambios?: boolean;
}

export interface UploadOk {
  ok: true;
  cargaId: string;
  pedidos: PedidoCargado[];
  // Hojas del archivo sin formato de PM (notas, cálculos): no se cargan.
  hojasIgnoradas?: string[];
  // Hojas ocultas con formato de PM que se decidió no subir.
  ocultasOmitidas?: string[];
  // Datos incompletos o dudosos que se guardaron igual (ver parser), y cambios
  // de proyecto o cliente de un PM que ya existía.
  avisos?: FilaError[];
  // El archivo como en Excel, con las celdas con aviso marcadas (vista-excel.ts).
  vistaArchivo?: VistaArchivo | null;
}

export interface UploadError {
  error: string;
  detalles?: FilaError[];
  // El archivo como en Excel, con las celdas con error marcadas (vista-excel.ts).
  vistaArchivo?: VistaArchivo | null;
  cargaId?: string;
  // El servidor topó el límite de cargas (429): segundos para reintentar. El
  // archivo no tiene nada malo; vuelve a quedar en espera.
  esperarSegundos?: number;
}

export type UploadResult = UploadOk | UploadError;

// El servidor espera una decisión antes de cargar: el archivo trae hojas
// ocultas con formato de PM (`hojasOcultas`: ¿se suben?) o un PM con trabajo
// en marcha (`impactos`: liberado, asignado, evaluado). El Excel sigue en
// Storage en `storagePath` (o es la carga `desdeCarga`).
export interface RequiereConfirmacion {
  requiereConfirmacion: true;
  impactos?: ImpactoPm[];
  hojasOcultas?: string[];
  storagePath?: string;
  desdeCarga?: string;
}

// Lo que ya decidió la persona sobre el archivo, para el siguiente envío.
export interface OpcionesCarga {
  confirmarImpacto?: boolean;
  incluirOcultas?: boolean;
  // Celdas corregidas en el visor (todas las de este archivo, no solo las últimas).
  ediciones?: EdicionCelda[];
}

// De dónde toma el servidor el Excel: el que el navegador acaba de subir a "entrantes/" o la copia
// archivada de una carga anterior (para corregirla).
export type OrigenCarga =
  | { storagePath: string; nombreArchivo: string }
  | { desdeCarga: string; soloHojas?: string[] };

export type Decision = "cargar" | "omitir" | "incluirOcultas" | "soloVisibles";

// La persona decidió no cargar el archivo tras ver el aviso.
export interface UploadOmitido {
  omitido: true;
}

export function esError(r: UploadResult | UploadOmitido): r is UploadError {
  return "error" in r;
}

export function esOmitido(r: UploadResult | UploadOmitido): r is UploadOmitido {
  return "omitido" in r;
}

export function pideConfirmacion(r: UploadResult | RequiereConfirmacion): r is RequiereConfirmacion {
  return "requiereConfirmacion" in r;
}

// Tiempos límite de red: con el Wi-Fi caído una petición puede quedarse
// esperando para siempre y la pantalla, en "Procesando...", sin dejar subir
// nada más. El servidor tiene hasta 300 s para procesar (maxDuration de la
// ruta); se le da un margen.
export const ESPERA_PROCESAR_MS = 330_000;
export const ESPERA_CORTA_MS = 20_000;

export const MENSAJE_SIN_RED = "Se perdió la conexión al subir el archivo. Revisa la red e intenta de nuevo.";

// Como `promesa`, pero si tarda más de `ms` se rinde con un error.
export function conTiempoLimite<T>(promesa: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolver, rechazar) => {
    const t = setTimeout(() => rechazar(new Error("tiempo agotado")), ms);
    promesa.then(
      (v) => {
        clearTimeout(t);
        resolver(v);
      },
      (e) => {
        clearTimeout(t);
        rechazar(e);
      }
    );
  });
}

// Manda al servidor procesar un Excel que ya está en Storage, con lo que la
// persona ya decidió (hojas ocultas, trabajo en marcha, celdas corregidas).
// Nunca lanza: los errores vuelven como UploadError.
export async function procesarEnServidor(
  origen: OrigenCarga,
  opciones: OpcionesCarga = {}
): Promise<UploadResult | RequiereConfirmacion> {
  try {
    const res = await fetch("/api/planeacion/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...origen, ...opciones }),
      signal: AbortSignal.timeout(ESPERA_PROCESAR_MS),
    });
    const data: UploadResult | RequiereConfirmacion | null = await res.json().catch(() => null);
    if (res.status === 409 && data && pideConfirmacion(data)) return data;
    if (res.status === 429) {
      return {
        error: data && "error" in data ? data.error : "Has cargado muchos archivos en poco tiempo.",
        esperarSegundos: Number(res.headers.get("Retry-After")) || 60,
      };
    }
    return (
      data ?? {
        error:
          res.status === 504
            ? "El archivo tardó demasiado en procesarse. Intenta de nuevo."
            : `El servidor respondió con un error (${res.status}).`,
      }
    );
  } catch (e) {
    // Si se agotó la espera el servidor pudo terminar igual: al reintentar, un
    // archivo ya cargado sale "sin cambios" en vez de duplicarse.
    return e instanceof DOMException && e.name === "TimeoutError"
      ? { error: "El servidor no respondió a tiempo. Intenta de nuevo: si ya se había cargado, saldrá sin cambios." }
      : { error: MENSAJE_SIN_RED };
  }
}

// Quita de Storage un archivo que esperaba confirmación y no se va a cargar.
export async function descartarEntrante(storagePath: string, nombreArchivo: string): Promise<void> {
  try {
    await fetch("/api/planeacion/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ storagePath, nombreArchivo, descartar: true }),
      signal: AbortSignal.timeout(ESPERA_CORTA_MS),
    });
  } catch {
    // Si falla, a lo más queda un archivo suelto en "entrantes/".
  }
}

/** Junta correcciones: las nuevas pisan a las anteriores de la misma celda. */
export function juntarEdiciones(anteriores: EdicionCelda[], nuevas: EdicionCelda[]): EdicionCelda[] {
  const porCelda = new Map<string, EdicionCelda>();
  for (const e of [...anteriores, ...nuevas]) porCelda.set(`${e.hoja}\u0000${e.fila}:${e.columna}`, e);
  return [...porCelda.values()];
}

function plural(n: number, uno: string, varios: string): string {
  return `${n} ${n === 1 ? uno : varios}`;
}

// Aviso cuando el Excel trae hojas ocultas con formato de PM: suelen ser de
// apoyo (incidencias, fechas), así que se pregunta si se suben como PM aparte.
export function ConfirmarOcultas({
  hojas,
  onIncluir,
  onSoloVisibles,
  onOmitir,
}: {
  hojas: string[];
  onIncluir: () => void;
  onSoloVisibles: () => void;
  onOmitir: () => void;
}) {
  return (
    <div
      role="alert"
      className="mt-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
    >
      <p className="font-medium">
        {hojas.length === 1
          ? "Este archivo tiene una hoja oculta con formato de PM:"
          : `Este archivo tiene ${hojas.length} hojas ocultas con formato de PM:`}{" "}
        {hojas.map((h) => `“${h}”`).join(", ")}.
      </p>
      <p className="mt-1 text-xs">
        Suelen ser hojas de apoyo. Si las subes, cada una se carga como un PM aparte, con el nombre de la
        hoja en el título.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onSoloVisibles}
          className="rounded-lg bg-amber-600 px-3 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-amber-700"
        >
          Subir solo las visibles
        </button>
        <button
          type="button"
          onClick={onIncluir}
          className="rounded-lg border border-amber-400 bg-white px-3 py-2 text-sm text-amber-900 transition-colors hover:bg-amber-100"
        >
          Subir también las ocultas
        </button>
        <button
          type="button"
          onClick={onOmitir}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 transition-colors hover:bg-brand-50"
        >
          No subir el archivo
        </button>
      </div>
    </div>
  );
}

// Aviso antes de cargar un Excel sobre un PM que ya tiene trabajo en marcha:
// la versión nueva empieza con todo pendiente y lo liberado, asignado y
// evaluado se queda en la versión anterior.
export function ConfirmarImpacto({
  impactos,
  onCargar,
  onOmitir,
  textoOmitir = "Omitir este archivo",
}: {
  impactos: ImpactoPm[];
  onCargar: () => void;
  onOmitir: () => void;
  textoOmitir?: string;
}) {
  return (
    <div
      role="alert"
      className="mt-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
    >
      <p className="font-medium">
        {impactos.length === 1
          ? "Este PM ya tiene trabajo en marcha."
          : `${impactos.length} PM de este archivo ya tienen trabajo en marcha.`}
      </p>
      <ul className="mt-2 flex flex-col gap-3">
        {impactos.map((i) => {
          const m = i.enMarcha;
          const detalle = [
            m.itemsLiberados > 0 ? `${plural(m.itemsLiberados, "ítem liberado", "ítems liberados")} a Producción` : null,
            m.asignaciones > 0
              ? `${plural(m.asignaciones, "asignación", "asignaciones")}${
                  m.asignacionesConEntregas > 0 ? ` (${m.asignacionesConEntregas} con entregas)` : ""
                }`
              : null,
            m.itemsEvaluados > 0 ? `${plural(m.itemsEvaluados, "ítem evaluado", "ítems evaluados")} por Calidad` : null,
          ].filter(Boolean);
          return (
            <li key={`${i.hoja}-${i.numeroPedido}`}>
              <p className="font-medium">
                <span className="font-mono">{i.numeroPedido}</span> · v{i.versionActiva} → v{i.versionNueva}
                {impactos.length > 1 && <span className="font-normal text-amber-800"> · hoja “{i.hoja}”</span>}
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
                <li>
                  {i.igual
                    ? "El Excel es igual a la versión activa, pero cargarlo igual reinicia la liberación."
                    : `Cambios: ${describirCambios(i.cambios)}.`}
                </li>
                {i.mueblesLiberadosQueCambian + i.mueblesLiberadosQuitados > 0 && (
                  <li>
                    De los muebles ya liberados:{" "}
                    {[
                      i.mueblesLiberadosQueCambian > 0 ? `${i.mueblesLiberadosQueCambian} cambian` : null,
                      i.mueblesLiberadosQuitados > 0 ? `${i.mueblesLiberadosQuitados} se quitan` : null,
                    ]
                      .filter(Boolean)
                      .join(" y ")}
                    .
                  </li>
                )}
                {i.mueblesAsignadosQuitados > 0 && (
                  <li>
                    {plural(i.mueblesAsignadosQuitados, "mueble con asignaciones", "muebles con asignaciones")} ya no{" "}
                    {i.mueblesAsignadosQuitados === 1 ? "está" : "están"} en el Excel.
                  </li>
                )}
                <li>Hoy hay: {detalle.join(", ")}.</li>
              </ul>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs">
        La versión nueva empieza con todo pendiente: hay que volver a liberarla y recibirá folios nuevos. Lo
        liberado, asignado y evaluado queda en la versión anterior.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onCargar}
          className="rounded-lg bg-amber-600 px-3 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-amber-700"
        >
          Cargar de todos modos
        </button>
        <button
          type="button"
          onClick={onOmitir}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 transition-colors hover:bg-brand-50"
        >
          {textoOmitir}
        </button>
      </div>
    </div>
  );
}

// El resultado de una carga: qué PM quedaron (o por qué no se cargó), los avisos y el archivo como en
// Excel. Con `correccion`, desde ese mismo visor se corrigen las celdas y se vuelve a cargar.
export function ResultadoCarga({
  resultado,
  correccion,
}: {
  resultado: UploadResult | UploadOmitido;
  correccion?: CorreccionVisor;
}) {
  if (esOmitido(resultado)) {
    return (
      <p className="mt-2 rounded border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">
        No se cargó: lo omitiste. El pedido sigue en su versión actual.
      </p>
    );
  }
  if (esError(resultado)) {
    const detalles = resultado.detalles ?? [];
    return (
      <>
        <div className="mt-2 rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          <p className="font-medium">{resultado.error}</p>
          {detalles.length > 0 && (
            <ul className="mt-2 list-disc pl-5">
              {detalles.map((d, i) => (
                <li key={i}>
                  {ubicacion(d)}
                  {d.mensaje}
                </li>
              ))}
            </ul>
          )}
          {resultado.vistaArchivo && correccion && (
            <p className="mt-2 text-xs">Corrige las celdas marcadas aquí abajo y vuelve a cargarlo, sin salir de esta pantalla.</p>
          )}
        </div>
        {resultado.vistaArchivo && (
          <VisorExcel
            key={resultado.cargaId ?? "sin-carga"}
            vista={resultado.vistaArchivo}
            abiertoInicial
            correccion={correccion && { ...correccion, editarInicial: true }}
          />
        )}
      </>
    );
  }

  return (
    <>
      <div className="mt-2 rounded border border-green-300 bg-green-50 p-3 text-sm text-green-800">
        <p className="font-medium">
          {resultado.pedidos.every((p) => p.sin_cambios)
            ? "Este archivo ya estaba cargado y sus ítems no cambiaron: no se creó una versión nueva."
            : resultado.pedidos.length === 1
              ? "Pedido cargado correctamente."
              : `${resultado.pedidos.length} pedidos cargados correctamente (uno por hoja).`}
        </p>
        <ul className="mt-3 flex flex-col gap-2">
          {resultado.pedidos.map((p) => (
            <li
              key={p.pedido_id}
              className="flex flex-col gap-3 rounded-lg border border-green-200 bg-white/70 p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="font-semibold text-green-900">{p.numero_pedido}</p>
                <p className="text-xs text-green-700">
                  {resultado.pedidos.length > 1 && <>hoja &ldquo;{p.hoja}&rdquo; · </>}
                  {p.sin_cambios ? (
                    <>sin cambios: sigue en la versión {p.numero_version}</>
                  ) : (
                    <>versión {p.numero_version}</>
                  )}{" "}
                  · {p.items_mo} muebles y {p.items_fu} componentes
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link
                  href={`/planeacion/pedidos/${p.pedido_id}`}
                  className="inline-flex min-h-11 items-center rounded-lg bg-brand-500 px-5 text-sm font-semibold text-on-brand shadow-sm transition-colors hover:bg-brand-400"
                >
                  Abrir pedido
                </Link>
                {p.numero_version > 1 && !p.sin_cambios && (
                  <Link
                    href={`/planeacion/pedidos/${p.pedido_id}/cambios?a=${p.numero_version}`}
                    className="inline-flex min-h-11 items-center rounded-lg border border-green-300 bg-white px-4 text-sm font-medium text-green-900 hover:bg-green-50"
                  >
                    Ver qué cambió
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
        {resultado.hojasIgnoradas && resultado.hojasIgnoradas.length > 0 && (
          <p className="mt-2 text-xs text-green-700">
            Hojas sin formato de PM que no se cargaron:{" "}
            {resultado.hojasIgnoradas.map((h) => `“${h}”`).join(", ")}.
          </p>
        )}
        {resultado.ocultasOmitidas && resultado.ocultasOmitidas.length > 0 && (
          <p className="mt-2 text-xs text-green-700">
            Hojas ocultas que no se subieron:{" "}
            {resultado.ocultasOmitidas.map((h) => `“${h}”`).join(", ")}.
          </p>
        )}
      </div>
      {resultado.avisos && resultado.avisos.length > 0 && (
        <div className="mt-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">
            Se cargó, pero revisa estos avisos del Excel: datos incompletos o que causarán
            descuadres en los recibos ({resultado.avisos.length}):
          </p>
          <ul className="mt-2 list-disc pl-5">
            {resultado.avisos.map((d, i) => (
              <li key={i}>
                {ubicacion(d)}
                {d.mensaje}
              </li>
            ))}
          </ul>
          {resultado.vistaArchivo && correccion && (
            <p className="mt-2 text-xs">
              Puedes corregirlos en el visor de abajo (“Corregir celdas”): el PM se vuelve a cargar como una versión nueva.
            </p>
          )}
        </div>
      )}
      {resultado.vistaArchivo && (
        <VisorExcel key={resultado.cargaId} vista={resultado.vistaArchivo} correccion={correccion} />
      )}
    </>
  );
}

// "Celda H12: " si se sabe la columna, "Fila 12: " si no.
export function ubicacion(d: FilaError): string {
  if (d.fila <= 0) return "";
  return d.columna ? `Celda ${referenciaCelda(d.fila, d.columna)}: ` : `Fila ${d.fila}: `;
}
