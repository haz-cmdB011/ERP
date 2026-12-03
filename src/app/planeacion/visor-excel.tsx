"use client";

import { useMemo, useRef, useState } from "react";
import { letraColumna } from "@/lib/planeacion/formato";
import { anchosAjustados, medirAproximado, type MedirTexto } from "@/lib/planeacion/anchos-columnas";
import {
  claveCelda,
  referenciaCelda,
  type EdicionCelda,
  type HojaVista,
  type MarcaCelda,
  type NivelMarca,
  type VistaArchivo,
} from "@/lib/planeacion/vista-excel-tipos";

// El Excel de un PM como se vería abierto en Excel, con las celdas que tienen un error (rojo: impide la
// carga) o un aviso (ámbar: se cargó, pero revísalo) marcadas. Al tocar una celda, arriba sale su texto
// completo y su problema. Con `correccion`, las celdas se pueden corregir (como en Excel: se elige la
// celda y se escribe) y el archivo corregido se vuelve a cargar. Quien lo usa le cambia la `key` al
// llegar la vista nueva (ya trae los valores corregidos): así empieza sin correcciones pendientes.

const FILAS_POR_TANDA = 300;
const ANCHO_NUMERO_FILA = 44;

export interface CorreccionVisor {
  // Texto del botón que manda las correcciones ("Volver a cargar con las correcciones").
  accion: string;
  // Qué pasará al mandarlas (versión nueva, sin imágenes…).
  nota?: React.ReactNode;
  // Mientras se vuelve a cargar: no se puede editar ni volver a mandar.
  ocupado?: boolean;
  onAplicar: (ediciones: EdicionCelda[]) => void;
  // Abre ya en modo de corrección (p. ej. cuando el archivo no se cargó).
  editarInicial?: boolean;
}

type Seleccion = { fila: number; columna: number | null };

function claveEdicion(hoja: string, fila: number, columna: number): string {
  return `${hoja}\u0000${claveCelda(fila, columna)}`;
}

export default function VisorExcel({
  vista,
  abiertoInicial,
  correccion,
}: {
  vista: VistaArchivo;
  abiertoInicial?: boolean;
  correccion?: CorreccionVisor;
}) {
  const totales = useMemo(() => contarMarcas(vista.hojas.flatMap((h) => h.marcas)), [vista]);
  const [abierto, setAbierto] = useState(abiertoInicial ?? totales.error + totales.aviso > 0);
  const [indiceHoja, setIndiceHoja] = useState(() => {
    // Abre en la primera hoja con errores; si no, la primera con avisos.
    const conError = vista.hojas.findIndex((h) => h.marcas.some((m) => m.nivel === "error"));
    if (conError >= 0) return conError;
    return Math.max(0, vista.hojas.findIndex((h) => h.marcas.length > 0));
  });
  const [editando, setEditando] = useState(!!correccion?.editarInicial);
  // Correcciones de todas las hojas, por hoja + celda.
  const [ediciones, setEdiciones] = useState<Map<string, EdicionCelda>>(new Map());

  if (vista.hojas.length === 0) return null;
  const hoja = vista.hojas[Math.min(indiceHoja, vista.hojas.length - 1)];
  const puedeEditar = !!correccion && editando && !correccion.ocupado;

  function editar(nombreHoja: string, fila: number, columna: number, valor: string, original: string) {
    setEdiciones((prev) => {
      const nuevo = new Map(prev);
      const clave = claveEdicion(nombreHoja, fila, columna);
      // Volver al valor original quita la corrección.
      if (valor === original) nuevo.delete(clave);
      else nuevo.set(clave, { hoja: nombreHoja, fila, columna, valor });
      return nuevo;
    });
  }

  const edicionesHoja = new Map<string, string>();
  for (const e of ediciones.values()) {
    if (e.hoja === hoja.nombre) edicionesHoja.set(claveCelda(e.fila, e.columna), e.valor);
  }

  return (
    <div className="mt-3 rounded-lg border border-slate-300 bg-white text-slate-800">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setAbierto((a) => !a)}
          aria-expanded={abierto}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-2 rounded text-left text-sm hover:text-brand-800"
        >
          <IconoHoja />
          <span className="font-medium">{abierto ? "Ocultar el archivo" : "Ver el pedido como en Excel"}</span>
          <ResumenMarcas error={totales.error} aviso={totales.aviso} />
          <span className="text-xs text-slate-500" aria-hidden>
            {abierto ? "▲" : "▼"}
          </span>
        </button>
        {correccion && (
          <button
            type="button"
            onClick={() => {
              setAbierto(true);
              setEditando((e) => !e);
            }}
            disabled={correccion.ocupado}
            aria-pressed={editando}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors disabled:opacity-50 ${
              editando
                ? "border-sky-500 bg-sky-50 text-sky-900"
                : "border-slate-300 bg-white text-slate-700 hover:bg-brand-50"
            }`}
          >
            <IconoLapiz />
            {editando ? "Corrigiendo celdas" : "Corregir celdas"}
          </button>
        )}
      </div>

      {abierto && (
        <div className="border-t border-slate-200">
          {correccion && editando && (
            <BarraCorreccion
              correccion={correccion}
              total={ediciones.size}
              onDeshacer={() => setEdiciones(new Map())}
              onAplicar={() => correccion.onAplicar([...ediciones.values()])}
            />
          )}
          {vista.hojas.length > 1 && (
            <div className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50 px-2 pt-2" role="tablist">
              {vista.hojas.map((h, i) => {
                const n = contarMarcas(h.marcas);
                const activa = i === indiceHoja;
                const corregidas = [...ediciones.values()].filter((e) => e.hoja === h.nombre).length;
                return (
                  <button
                    key={`${h.nombre}-${i}`}
                    type="button"
                    role="tab"
                    aria-selected={activa}
                    onClick={() => setIndiceHoja(i)}
                    className={`flex shrink-0 items-center gap-1.5 rounded-t border border-b-0 px-3 py-1 text-xs pointer-coarse:min-h-11 ${
                      activa ? "border-slate-300 bg-white font-medium" : "border-transparent text-slate-600 hover:bg-white"
                    }`}
                  >
                    {h.nombre}
                    {h.oculta && <span className="text-slate-400">(oculta)</span>}
                    <ResumenMarcas error={n.error} aviso={n.aviso} compacto />
                    {corregidas > 0 && (
                      <span className="rounded bg-sky-100 px-1.5 py-0.5 text-xs font-medium text-sky-900">{corregidas}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
          {/* key: al cambiar de hoja se reinicia la selección y el filtro. */}
          <VisorHoja
            key={`${hoja.nombre}-${indiceHoja}`}
            hoja={hoja}
            editable={puedeEditar}
            ediciones={edicionesHoja}
            onEditar={(fila, columna, valor, original) => editar(hoja.nombre, fila, columna, valor, original)}
          />
        </div>
      )}
    </div>
  );
}

function BarraCorreccion({
  correccion,
  total,
  onDeshacer,
  onAplicar,
}: {
  correccion: CorreccionVisor;
  total: number;
  onDeshacer: () => void;
  onAplicar: () => void;
}) {
  return (
    // Arriba de la hoja y sin quedarse fija: fija abajo tapaba las celdas en pantallas bajas.
    <div className="flex flex-col gap-1.5 border-b border-sky-200 bg-sky-50 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-sky-950" aria-live="polite">
          {total === 0 ? "Sin correcciones todavía" : `${total} ${total === 1 ? "celda corregida" : "celdas corregidas"}`}
        </span>
        <span className="flex-1" />
        {total > 0 && (
          <button
            type="button"
            onClick={onDeshacer}
            disabled={correccion.ocupado}
            className="min-h-10 rounded-lg px-3 text-sm text-slate-600 hover:text-red-700 hover:underline disabled:opacity-50"
          >
            Deshacer todo
          </button>
        )}
        <button
          type="button"
          onClick={onAplicar}
          disabled={total === 0 || correccion.ocupado}
          title={total === 0 ? "Corrige al menos una celda." : undefined}
          className="min-h-10 rounded-lg bg-brand-500 px-4 text-sm font-semibold text-on-brand shadow-sm transition-colors hover:bg-brand-400 disabled:opacity-50"
        >
          {correccion.ocupado ? "Cargando…" : correccion.accion}
        </button>
      </div>
      <details className="text-xs text-sky-900">
        <summary className="cursor-pointer select-none">Cómo corregir</summary>
        <p className="mt-1">
          Elige una celda y escribe el valor correcto: Enter lo guarda y baja, Esc deja la celda como estaba, Supr la
          vacía. Las fórmulas no se recalculan aquí: si corriges una cantidad, corrige también las celdas que dependen
          de ella.
        </p>
      </details>
      {correccion.nota && <div className="text-xs text-sky-900">{correccion.nota}</div>}
    </div>
  );
}

function VisorHoja({
  hoja,
  editable,
  ediciones,
  onEditar,
}: {
  hoja: HojaVista;
  editable: boolean;
  // Valor corregido por "fila:columna".
  ediciones: Map<string, string>;
  onEditar: (fila: number, columna: number, valor: string, original: string) => void;
}) {
  const [seleccion, setSeleccion] = useState<Seleccion | null>(null);
  const [soloMarcadas, setSoloMarcadas] = useState(false);
  const [limite, setLimite] = useState(FILAS_POR_TANDA);
  // Lo que se está escribiendo en la barra de fórmulas (null = no se está escribiendo).
  const [borrador, setBorradorEstado] = useState<string | null>(null);
  // Copia para los manejadores: al salir del campo con Esc, el blur que sigue no debe guardar lo escrito.
  const borradorRef = useRef<string | null>(null);
  const setBorrador = (valor: string | null) => {
    borradorRef.current = valor;
    setBorradorEstado(valor);
  };
  const campoRef = useRef<HTMLInputElement>(null);
  const tablaRef = useRef<HTMLDivElement>(null);

  const columnas = hoja.anchos.length;

  // Marcas por celda ("fila:columna") y por fila completa ("fila:0").
  const marcasPorCelda = useMemo(() => {
    const mapa = new Map<string, MarcaCelda[]>();
    for (const m of hoja.marcas) {
      if (m.fila <= 0) continue;
      const clave = claveCelda(m.fila, m.columna ?? 0);
      mapa.set(clave, [...(mapa.get(clave) ?? []), m]);
    }
    return mapa;
  }, [hoja]);
  const filasMarcadas = useMemo(
    () => new Set(hoja.marcas.filter((m) => m.fila > 0).map((m) => m.fila)),
    [hoja]
  );
  const generales = hoja.marcas.filter((m) => m.fila <= 0);
  const conCelda = hoja.marcas.filter((m) => m.fila > 0);
  const imagenes = useMemo(() => new Set(hoja.imagenes), [hoja]);
  const formulas = useMemo(() => new Set(hoja.formulas ?? []), [hoja]);
  const ocultas = useMemo(() => new Set(hoja.columnasOcultas ?? []), [hoja]);

  // Anchos como "Autoajustar" de Excel (ver anchos-columnas.ts), medidos con la fuente de la pantalla;
  // los que la persona cambió arrastrando el borde mandan sobre esos.
  const ajustados = useMemo(() => anchosAjustados(hoja, medidorDeTexto(), ediciones), [hoja, ediciones]);
  const [anchosManuales, setAnchosManuales] = useState<Map<number, number>>(new Map());
  const anchos = ajustados.map((a, i) => anchosManuales.get(i + 1) ?? a);

  function empezarArrastre(e: React.PointerEvent<HTMLSpanElement>, columna: number, anchoInicial: number) {
    e.preventDefault();
    e.stopPropagation();
    const asa = e.currentTarget;
    asa.setPointerCapture(e.pointerId);
    const inicio = e.clientX;
    const mover = (ev: PointerEvent) => {
      const ancho = Math.round(Math.min(800, Math.max(24, anchoInicial + ev.clientX - inicio)));
      setAnchosManuales((prev) => new Map(prev).set(columna, ancho));
    };
    const soltar = () => {
      asa.removeEventListener("pointermove", mover);
      asa.removeEventListener("pointerup", soltar);
      asa.removeEventListener("pointercancel", soltar);
    };
    asa.addEventListener("pointermove", mover);
    asa.addEventListener("pointerup", soltar);
    asa.addEventListener("pointercancel", soltar);
  }

  function autoajustar(columna: number) {
    setAnchosManuales((prev) => {
      const nuevo = new Map(prev);
      nuevo.delete(columna);
      return nuevo;
    });
  }

  // Celdas combinadas: la principal lleva su tamaño y las demás no se pintan.
  const { tamanos, cubiertas } = useMemo(() => {
    const tamanos = new Map<string, { filas: number; columnas: number }>();
    const cubiertas = new Set<string>();
    for (const m of hoja.combinadas) {
      tamanos.set(claveCelda(m.fila, m.columna), { filas: m.filas, columnas: m.columnas });
      for (let r = m.fila; r < m.fila + m.filas; r++) {
        for (let c = m.columna; c < m.columna + m.columnas; c++) {
          if (r !== m.fila || c !== m.columna) cubiertas.add(claveCelda(r, c));
        }
      }
    }
    return { tamanos, cubiertas };
  }, [hoja]);

  const numerosDeFila = useMemo(() => {
    const todas = hoja.filas.map((_, i) => i + 1);
    if (!soloMarcadas) return todas.slice(0, limite);
    const filasCorregidas = new Set([...ediciones.keys()].map((clave) => Number(clave.split(":")[0])));
    return todas.filter((n) => filasMarcadas.has(n) || filasCorregidas.has(n) || n === hoja.filaEncabezado);
  }, [hoja, soloMarcadas, limite, filasMarcadas, ediciones]);
  const restantes = soloMarcadas ? 0 : hoja.filas.length - numerosDeFila.length;

  const original = (fila: number, columna: number) => hoja.filas[fila - 1]?.[columna - 1] ?? "";
  const valorDe = (fila: number, columna: number) => ediciones.get(claveCelda(fila, columna)) ?? original(fila, columna);

  function mostrar(fila: number, columna: number | null) {
    requestAnimationFrame(() => {
      document
        .getElementById(idCelda(hoja.nombre, fila, columna))
        ?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    });
  }

  function elegir(sel: Seleccion) {
    // Al cambiar de celda, lo escrito en la anterior se guarda (como en Excel).
    guardarBorrador();
    setSeleccion(sel);
  }

  function guardarBorrador() {
    const escrito = borradorRef.current;
    if (escrito === null || !seleccion?.columna) return;
    onEditar(seleccion.fila, seleccion.columna, escrito, original(seleccion.fila, seleccion.columna));
    setBorrador(null);
  }

  function empezarAEscribir(inicial?: string) {
    if (!editable || !seleccion?.columna) return;
    setBorrador(inicial ?? valorDe(seleccion.fila, seleccion.columna));
    requestAnimationFrame(() => {
      const campo = campoRef.current;
      if (!campo) return;
      campo.focus();
      const fin = campo.value.length;
      campo.setSelectionRange(fin, fin);
    });
  }

  // Mover la selección con las flechas, saltando las celdas tapadas por una combinada.
  function mover(dFila: number, dColumna: number) {
    const actual = seleccion ?? { fila: hoja.filaEncabezado ?? 1, columna: 1 };
    const fila = Math.min(Math.max(1, actual.fila + dFila), hoja.filas.length || 1);
    let columna = Math.min(Math.max(1, (actual.columna ?? 1) + dColumna), Math.max(1, columnas));
    while (columna > 1 && cubiertas.has(claveCelda(fila, columna))) columna--;
    if (!soloMarcadas && fila > limite) setLimite(fila + 50);
    elegir({ fila, columna });
    mostrar(fila, columna);
  }

  function teclaEnTabla(e: React.KeyboardEvent) {
    if (e.target !== e.currentTarget) return;
    const flechas: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    if (flechas[e.key]) {
      e.preventDefault();
      mover(...flechas[e.key]);
      return;
    }
    if (!editable || !seleccion?.columna) return;
    if (e.key === "Enter" || e.key === "F2") {
      e.preventDefault();
      empezarAEscribir();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      onEditar(seleccion.fila, seleccion.columna, "", original(seleccion.fila, seleccion.columna));
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Escribir sobre una celda elegida la reemplaza, como en Excel.
      e.preventDefault();
      empezarAEscribir(e.key);
    }
  }

  function teclaEnCampo(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      guardarBorrador();
      // Enter baja a la celda de abajo, como en Excel.
      tablaRef.current?.focus();
      mover(1, 0);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setBorrador(null);
      tablaRef.current?.focus();
    } else if (e.key === "Tab") {
      e.preventDefault();
      guardarBorrador();
      tablaRef.current?.focus();
      mover(0, e.shiftKey ? -1 : 1);
    }
  }

  function irA(marca: MarcaCelda) {
    elegir({ fila: marca.fila, columna: marca.columna });
    if (!soloMarcadas && marca.fila > limite) setLimite(marca.fila + 50);
    // Después de pintar las filas que faltaban.
    requestAnimationFrame(() => {
      const id = idCelda(hoja.nombre, marca.fila, marca.columna);
      document.getElementById(id)?.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
      tablaRef.current?.focus({ preventScroll: true });
    });
  }

  const marcasSeleccion = seleccion
    ? [
        ...(marcasPorCelda.get(claveCelda(seleccion.fila, seleccion.columna ?? 0)) ?? []),
        ...(seleccion.columna ? (marcasPorCelda.get(claveCelda(seleccion.fila, 0)) ?? []) : []),
      ]
    : [];
  const claveSeleccion = seleccion?.columna ? claveCelda(seleccion.fila, seleccion.columna) : null;
  const textoSeleccion = seleccion?.columna ? valorDe(seleccion.fila, seleccion.columna) : "";
  const seleccionCorregida = claveSeleccion !== null && ediciones.has(claveSeleccion);
  const seleccionConFormula = claveSeleccion !== null && formulas.has(claveSeleccion);

  return (
    <div>
      {generales.length > 0 && (
        <ul className="flex flex-col gap-1 border-b border-slate-200 px-3 py-2 text-sm">
          {generales.map((m, i) => (
            <li key={i} className={m.nivel === "error" ? "text-red-800" : "text-amber-900"}>
              <PuntoNivel nivel={m.nivel} /> {m.mensaje}
            </li>
          ))}
        </ul>
      )}

      {/* Barra de fórmulas: la celda elegida, su texto completo y su problema. Al corregir, es donde se escribe. */}
      <div className="flex min-h-9 items-stretch border-b border-slate-200 text-xs">
        <span className="flex w-16 shrink-0 items-center justify-center border-r border-slate-200 bg-slate-50 font-mono text-slate-600">
          {seleccion ? referenciaCelda(seleccion.fila, seleccion.columna) : ""}
        </span>
        <div className="min-w-0 flex-1 px-2 py-1.5">
          {seleccion ? (
            <>
              {editable && seleccion.columna ? (
                <input
                  ref={campoRef}
                  type="text"
                  value={borrador ?? textoSeleccion}
                  onFocus={() => {
                    if (borradorRef.current === null) setBorrador(textoSeleccion);
                  }}
                  onChange={(e) => setBorrador(e.target.value)}
                  onKeyDown={teclaEnCampo}
                  onBlur={guardarBorrador}
                  maxLength={1000}
                  aria-label={`Valor de la celda ${referenciaCelda(seleccion.fila, seleccion.columna)}`}
                  className="w-full rounded border border-sky-400 bg-white px-2 py-1 font-mono text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-200"
                />
              ) : (
                <p className="break-words font-mono text-slate-800">
                  {textoSeleccion || <span className="text-slate-400">(vacía)</span>}
                </p>
              )}
              {seleccionCorregida && (
                <p className="mt-0.5 text-sky-800">
                  Corregida. Antes decía: <span className="font-mono">{original(seleccion.fila, seleccion.columna!) || "(vacía)"}</span>
                  {editable && (
                    <button
                      type="button"
                      onClick={() => {
                        setBorrador(null);
                        onEditar(seleccion.fila, seleccion.columna!, original(seleccion.fila, seleccion.columna!), original(seleccion.fila, seleccion.columna!));
                      }}
                      className="ml-2 font-medium underline hover:text-sky-950"
                    >
                      Dejarla como estaba
                    </button>
                  )}
                </p>
              )}
              {editable && seleccionConFormula && (
                <p className="mt-0.5 text-slate-600">
                  Esta celda tiene una fórmula: al corregirla se queda con el valor que escribas.
                </p>
              )}
              {marcasSeleccion.map((m, i) => (
                <p
                  key={i}
                  className={`mt-0.5 ${seleccionCorregida ? "text-slate-500 line-through" : m.nivel === "error" ? "text-red-700" : "text-amber-800"}`}
                >
                  <PuntoNivel nivel={m.nivel} /> {m.mensaje}
                </p>
              ))}
            </>
          ) : (
            <p className="text-slate-500">
              {editable
                ? "Elige una celda para corregirla. Las marcadas tienen un problema."
                : "Toca una celda para ver su contenido. Las marcadas tienen un problema."}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-xs text-slate-600">
        <Leyenda clase="bg-red-100 ring-2 ring-inset ring-red-500" texto="Error: impide la carga" />
        <Leyenda clase="bg-amber-100 ring-2 ring-inset ring-amber-500" texto="Aviso: se carga, pero revísalo" />
        {(editable || ediciones.size > 0) && <Leyenda clase="bg-sky-100 ring-2 ring-inset ring-sky-500" texto="Corregida" />}
        {hoja.filaEncabezado !== null && (
          <Leyenda clase="bg-sky-50 border border-slate-200" texto={`Encabezado (fila ${hoja.filaEncabezado})`} />
        )}
        {conCelda.length > 0 && (
          <label className="ml-auto inline-flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={soloMarcadas}
              onChange={(e) => setSoloMarcadas(e.target.checked)}
              className="accent-brand-500"
            />
            Solo filas con problemas
          </label>
        )}
      </div>

      <div
        ref={tablaRef}
        tabIndex={0}
        onKeyDown={teclaEnTabla}
        aria-label={`Hoja ${hoja.nombre}${editable ? ": elige una celda y escribe para corregirla" : ""}`}
        className="max-h-[70vh] overflow-auto border-y border-slate-200 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
      >
        {/* El ancho total explícito hace que el navegador respete el de cada columna (con ancho "auto"
            las apretaba para que cupiera la tabla). */}
        <table
          className="border-separate border-spacing-0 text-xs"
          style={{ tableLayout: "fixed", width: ANCHO_NUMERO_FILA + anchos.reduce((suma, a) => suma + a, 0) }}
        >
          <colgroup>
            <col style={{ width: ANCHO_NUMERO_FILA }} />
            {anchos.map((ancho, i) => (
              <col key={i} style={{ width: ancho }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-30 border-b border-r border-slate-300 bg-slate-100" />
              {anchos.map((ancho, i) => {
                const columna = i + 1;
                const activa = seleccion?.columna === columna;
                const oculta = ocultas.has(columna);
                return (
                  <th
                    key={columna}
                    scope="col"
                    title={oculta ? `Columna ${letraColumna(columna)}: oculta en el Excel` : undefined}
                    className={`sticky top-0 z-20 select-none border-b border-r border-slate-300 px-1 py-0.5 text-center font-normal ${
                      activa ? "bg-brand-100 text-brand-900" : "bg-slate-100 text-slate-500"
                    } ${oculta ? "italic text-slate-400" : ""}`}
                  >
                    {letraColumna(columna)}
                    {/* Como en Excel: arrastrar el borde cambia el ancho; doble clic lo vuelve a ajustar al texto. */}
                    <span
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={`Ancho de la columna ${letraColumna(columna)}`}
                      title="Arrastra para cambiar el ancho; doble clic para ajustarlo al texto"
                      onPointerDown={(e) => empezarArrastre(e, columna, ancho)}
                      onDoubleClick={() => autoajustar(columna)}
                      className="absolute -right-1 top-0 z-10 h-full w-2 cursor-col-resize touch-none hover:bg-brand-400/60 pointer-coarse:-right-2 pointer-coarse:w-4"
                    />
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {numerosDeFila.map((numero) => {
              const marcaFila = marcasPorCelda.get(claveCelda(numero, 0));
              const nivelFila = nivelMayor(marcaFila);
              const esEncabezado = numero === hoja.filaEncabezado;
              const filaActiva = seleccion?.fila === numero;
              return (
                <tr key={numero}>
                  <th
                    scope="row"
                    id={idCelda(hoja.nombre, numero, null)}
                    onClick={() => marcaFila && elegir({ fila: numero, columna: null })}
                    className={`sticky left-0 z-10 border-b border-r border-slate-300 px-1 py-0.5 text-right font-normal tabular-nums ${
                      nivelFila === "error"
                        ? "cursor-pointer bg-red-200 text-red-900"
                        : nivelFila === "aviso"
                          ? "cursor-pointer bg-amber-200 text-amber-900"
                          : filaActiva
                            ? "bg-brand-100 text-brand-900"
                            : filasMarcadas.has(numero)
                              ? "bg-slate-200 text-slate-700"
                              : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {numero}
                  </th>
                  {Array.from({ length: columnas }, (_, i) => {
                    const columna = i + 1;
                    const clave = claveCelda(numero, columna);
                    if (!soloMarcadas && cubiertas.has(clave)) return null;
                    const tamano = soloMarcadas ? undefined : tamanos.get(clave);
                    const corregida = ediciones.has(clave);
                    const seleccionada = seleccion?.fila === numero && seleccion.columna === columna;
                    // Lo que se está escribiendo se ve también en la celda.
                    const texto = seleccionada && borrador !== null ? borrador : valorDe(numero, columna);
                    const estilo = hoja.estilos[clave];
                    const marcas = marcasPorCelda.get(clave);
                    const nivel = corregida ? null : nivelMayor(marcas);
                    const conImagen = imagenes.has(clave);
                    return (
                      <td
                        key={columna}
                        id={idCelda(hoja.nombre, numero, columna)}
                        rowSpan={tamano?.filas}
                        colSpan={tamano?.columnas}
                        onClick={() => {
                          elegir({ fila: numero, columna });
                          tablaRef.current?.focus({ preventScroll: true });
                        }}
                        onDoubleClick={() => {
                          if (!editable) return;
                          setSeleccion({ fila: numero, columna });
                          setBorrador(valorDe(numero, columna));
                          requestAnimationFrame(() => campoRef.current?.focus());
                        }}
                        title={marcas ? marcas.map((m) => m.mensaje).join("\n") : texto || undefined}
                        style={{
                          backgroundColor: nivel || corregida ? undefined : estilo?.fondo,
                          color: nivel || corregida ? undefined : estilo?.color,
                          textAlign: estilo?.alineacion,
                        }}
                        // Sin cortar con "…": la columna ya mide lo que su texto (hasta un tope) y lo que
                        // pase del tope sigue en otra línea, así que la fila crece como en Excel.
                        className={`relative h-6 whitespace-pre-wrap border-b border-r border-slate-200 px-1 py-0.5 align-top leading-4 [overflow-wrap:anywhere] ${
                          editable ? "cursor-text" : "cursor-cell"
                        } ${
                          estilo?.negrita ? "font-semibold" : ""
                        } ${
                          corregida
                            ? "bg-sky-100 text-sky-950 ring-2 ring-inset ring-sky-500"
                            : nivel === "error"
                              ? "bg-red-100 text-red-900 ring-2 ring-inset ring-red-500"
                              : nivel === "aviso"
                                ? "bg-amber-100 text-amber-950 ring-2 ring-inset ring-amber-500"
                                : esEncabezado && !estilo?.fondo
                                  ? "bg-sky-50"
                                  : ""
                        } ${seleccionada ? "outline outline-2 -outline-offset-2 outline-brand-600" : ""}`}
                      >
                        {nivel && (
                          <span
                            aria-hidden
                            className={`absolute right-0 top-0 h-0 w-0 border-l-[7px] border-t-[7px] border-l-transparent ${
                              nivel === "error" ? "border-t-red-600" : "border-t-amber-600"
                            }`}
                          />
                        )}
                        {texto || (conImagen ? <span className="text-slate-400">[imagen]</span> : "")}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {(restantes > 0 || hoja.filasArchivo > hoja.filas.length) && (
        <div className="flex flex-wrap items-center gap-3 px-3 py-2 text-xs text-slate-600">
          {restantes > 0 && (
            <button
              type="button"
              onClick={() => setLimite((l) => l + FILAS_POR_TANDA * 2)}
              className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-50"
            >
              Mostrar más filas ({restantes} restantes)
            </button>
          )}
          {hoja.filasArchivo > hoja.filas.length && (
            <span>
              La vista llega a la fila {hoja.filas.length} de {hoja.filasArchivo}.
            </span>
          )}
        </div>
      )}

      {conCelda.length > 0 && (
        <details className="px-3 py-2 text-sm" open={conCelda.length <= 30}>
          <summary className="cursor-pointer font-medium text-slate-700">
            Celdas con problemas ({conCelda.length})
          </summary>
          <ul className="mt-2 flex max-h-72 flex-col gap-1 overflow-auto">
            {conCelda.map((m, i) => {
              const corregida = m.columna !== null && ediciones.has(claveCelda(m.fila, m.columna));
              return (
                <li key={i}>
                  <button
                    type="button"
                    onClick={() => irA(m)}
                    className={`flex w-full items-start gap-2 rounded px-2 py-1 text-left hover:bg-slate-50 ${
                      corregida ? "text-slate-500" : m.nivel === "error" ? "text-red-800" : "text-amber-900"
                    }`}
                  >
                    <span className="w-14 shrink-0 font-mono text-xs leading-5 text-slate-600">
                      {referenciaCelda(m.fila, m.columna)}
                    </span>
                    <span className={corregida ? "line-through" : undefined}>
                      <PuntoNivel nivel={m.nivel} /> {m.mensaje}
                    </span>
                    {corregida && (
                      <span className="ml-auto shrink-0 rounded bg-sky-100 px-1.5 py-0.5 text-xs font-medium text-sky-900">
                        corregida
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}

// Mide el texto con la fuente real de la tabla (12 px, la de la página). Sin canvas, por caracteres.
let medidor: MedirTexto | null = null;
function medidorDeTexto(): MedirTexto {
  if (medidor) return medidor;
  const contexto = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
  if (!contexto) return medirAproximado;
  const familia = getComputedStyle(document.body).fontFamily || "sans-serif";
  const cache = new Map<string, number>();
  medidor = (texto, negrita) => {
    const clave = `${negrita ? 1 : 0}${texto}`;
    let ancho = cache.get(clave);
    if (ancho === undefined) {
      contexto.font = `${negrita ? 600 : 400} 12px ${familia}`;
      ancho = contexto.measureText(texto).width;
      if (cache.size < 20_000) cache.set(clave, ancho);
    }
    return ancho;
  };
  return medidor;
}

function idCelda(hoja: string, fila: number, columna: number | null): string {
  return `celda-${hoja.replace(/[^A-Za-z0-9_-]/g, "_")}-${fila}-${columna ?? 0}`;
}

function nivelMayor(marcas: MarcaCelda[] | undefined): NivelMarca | null {
  if (!marcas || marcas.length === 0) return null;
  return marcas.some((m) => m.nivel === "error") ? "error" : "aviso";
}

function contarMarcas(marcas: MarcaCelda[]): { error: number; aviso: number } {
  return {
    error: marcas.filter((m) => m.nivel === "error").length,
    aviso: marcas.filter((m) => m.nivel === "aviso").length,
  };
}

export function ResumenMarcas({ error, aviso, compacto }: { error: number; aviso: number; compacto?: boolean }) {
  if (error === 0 && aviso === 0) {
    return compacto ? null : (
      <span className="rounded bg-green-50 px-1.5 py-0.5 text-xs text-green-700">Sin problemas</span>
    );
  }
  return (
    <>
      {error > 0 && (
        <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-800">
          {compacto ? error : `${error} ${error === 1 ? "error" : "errores"}`}
        </span>
      )}
      {aviso > 0 && (
        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">
          {compacto ? aviso : `${aviso} ${aviso === 1 ? "aviso" : "avisos"}`}
        </span>
      )}
    </>
  );
}

function PuntoNivel({ nivel }: { nivel: NivelMarca }) {
  return (
    <span
      aria-label={nivel === "error" ? "Error" : "Aviso"}
      className={`inline-block h-2 w-2 rounded-full align-middle ${nivel === "error" ? "bg-red-600" : "bg-amber-500"}`}
    />
  );
}

function Leyenda({ clase, texto }: { clase: string; texto: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`inline-block h-3 w-4 rounded-sm ${clase}`} aria-hidden />
      {texto}
    </span>
  );
}

function IconoHoja() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-5 w-5 text-green-700" aria-hidden>
      <rect x="3.75" y="3.75" width="16.5" height="16.5" rx="1.5" />
      <path d="M3.75 9h16.5M3.75 14.25h16.5M9 3.75v16.5M14.25 3.75v16.5" />
    </svg>
  );
}

function IconoLapiz() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="h-4 w-4" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="m16.86 4.49 2.65 2.65M4.5 19.5l.88-3.53L16.86 4.49a1.87 1.87 0 0 1 2.65 2.65L8.03 18.62 4.5 19.5Z" />
    </svg>
  );
}
