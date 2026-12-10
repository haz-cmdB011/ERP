"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { rutaInternaSegura } from "@/lib/seguridad/redireccion";
import { createClient } from "@/lib/supabase/client";
import { avisar } from "@/components/avisos";
import { formatoFechaHora } from "@/lib/resumen/entrega";
import { enviarOGuardar, usuarioActualId } from "@/lib/offline/cola-navegador";
import CampoSugerencias from "./campo-sugerencias";
import type { Proceso } from "@/lib/produccion/asignaciones";
import { useLineaUsuario } from "@/components/catalogo-procesos";
import { LINEA_LABELS, lineasVisibles, nombreProceso, procesosDeLineas } from "@/lib/produccion/procesos";
import {
  MATERIALES_SUGERIDOS,
  UNIDADES_SUGERIDAS,
  leerCantidad,
  limpiarLineas,
  mismasLineas,
  repartirPorcentajes,
  tipoMaterial,
  totalLinea,
  validarLineas,
  type LineaDespiece,
  dividirLinea,
  nombresDePartes,
  sugerirPartes,
  type SugerenciaDespiece,
  type VersionHistorial,
} from "@/lib/produccion/despiece";
import {
  estiloBotonPrimario,
  estiloBotonSecundario,
  estiloCampo,
} from "@/app/produccion/asignaciones/modal";
import { COLORES_MATERIAL, MuestraMaterial } from "@/app/produccion/material-parte";

interface Fila {
  clave: number;
  descripcion: string;
  material: string;
  unidad: string;
  piezas: string;
  hijoId: string | null;
  // Procesos por los que la parte NO pasa (vacío = todos, lo normal).
  omitidos: Proceso[];
  // La parte del despiece que es la línea (null si es nueva): con ella conserva sus asignaciones.
  parteId: string | null;
  aviso: string | null;
}

interface Borrador {
  // Versión del despiece sobre la que se hizo (0 = aún no había guardado).
  version: number;
  en: number;
  filas: Omit<Fila, "clave" | "aviso">[];
}

let ultimaClave = 0;

function filasDesde(lineas: LineaDespiece[], avisos: (string | null)[] = []): Fila[] {
  return lineas.map((l, i) => ({
    clave: ++ultimaClave,
    descripcion: l.descripcion,
    material: l.material ?? "",
    unidad: l.unidad ?? "",
    // 0 = el Excel no traía la cantidad: se deja en blanco para que se escriba.
    piezas: l.piezas_por_mueble > 0 ? String(l.piezas_por_mueble) : "",
    hijoId: l.hijo_id,
    omitidos: l.procesos_omitidos ?? [],
    parteId: l.id ?? null,
    aviso: avisos[i] ?? null,
  }));
}

// El % del mueble no se captura: cada línea vale lo mismo (partes iguales).
function lineasDesde(filas: Fila[]): LineaDespiece[] {
  const porcentajes = repartirPorcentajes(filas.length);
  return filas.map((f, i) => ({
    id: f.parteId ?? null,
    descripcion: f.descripcion,
    material: f.material || null,
    unidad: f.unidad || null,
    piezas_por_mueble: leerCantidad(f.piezas),
    porcentaje: porcentajes[i],
    hijo_id: f.hijoId,
    ...(f.omitidos.length > 0 ? { procesos_omitidos: f.omitidos } : {}),
  }));
}

function numero(n: number): string {
  return n.toLocaleString("es-MX", { maximumFractionDigits: 2 });
}

const GRID = "sm:grid-cols-[minmax(0,1fr)_6rem_6rem_7rem]";

function claveBorrador(itemId: string): string {
  return `despiece-borrador-${itemId}`;
}

function leerBorrador(itemId: string): Borrador | null {
  try {
    const crudo = window.localStorage.getItem(claveBorrador(itemId));
    if (!crudo) return null;
    const b = JSON.parse(crudo) as Borrador;
    return Array.isArray(b.filas) && b.filas.length > 0 && typeof b.version === "number" ? b : null;
  } catch {
    return null;
  }
}

function guardarBorrador(itemId: string, b: Borrador) {
  try {
    window.localStorage.setItem(claveBorrador(itemId), JSON.stringify(b));
  } catch {
    // Sin almacenamiento (modo privado, lleno): el borrador es solo una comodidad.
  }
}

function borrarBorrador(itemId: string) {
  try {
    window.localStorage.removeItem(claveBorrador(itemId));
  } catch {
    // Igual que arriba.
  }
}

function Campo({
  etiqueta,
  className = "",
  children,
}: {
  etiqueta: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <span className="text-xs font-medium text-slate-500">{etiqueta}</span>
      {children}
    </label>
  );
}

// Despiece del mueble: arranca con la sugerencia del sistema (hecha con los
// componentes del PM) o con lo que ya guardó Producción. El trabajador lo
// ajusta como le sirva y lo guarda; nada se guarda hasta que lo hace.
//
// Para que no se pierda ni se pise trabajo:
// - Guardar lleva la versión que se tenía abierta; si alguien guardó antes, la base
//   lo rechaza y aquí se avisa (también al volver a la pestaña).
// - Lo que se escribe queda como borrador en este aparato y se avisa al salir.
// - Sin red, el guardado se queda en la cola de envíos y sale solo.
// - Las líneas con ⚠ hay que marcarlas como revisadas antes de guardar.
export default function DespieceEditor({
  itemId,
  version,
  muebles,
  sugerencia,
  guardado,
  historial,
  deVersionAnterior,
  cambiosPm,
  lineasCaidas,
  puedeEditar,
  motivoBloqueo,
  partesAsignadas = [],
  alGuardar,
  alRecargar,
}: {
  itemId: string;
  // Versión guardada del despiece (0 = todavía no hay).
  version: number;
  // Cantidad del mueble en el PM: el despiece es de UN mueble y se multiplica.
  muebles: number;
  unidadMueble: string | null;
  sugerencia: SugerenciaDespiece;
  guardado: { lineas: LineaDespiece[]; igualASugerencia: boolean; actualizadoEn: string } | null;
  historial: VersionHistorial[];
  deVersionAnterior: { lineas: LineaDespiece[]; guardadoEn: string } | null;
  // Qué cambió en el PM desde que se guardó el despiece.
  cambiosPm: string[];
  // Posiciones (en lo guardado) de las líneas cuyo componente ya no está vigente.
  lineasCaidas: number[];
  puedeEditar: boolean;
  motivoBloqueo: string | null;
  // Partes con asignaciones vigentes: no se pueden quitar (la base tampoco deja bajar
  // su cantidad por mueble).
  partesAsignadas?: string[];
  // Fuera de su página (la ventana del carrito): qué hacer al guardar y cómo traer la
  // versión actual. Sin ellos se regresa a `?volver=` o se refresca la página.
  alGuardar?: () => void;
  alRecargar?: () => void;
}) {
  const router = useRouter();
  const volver = useSearchParams().get("volver");
  const recargar = alRecargar ?? (() => router.refresh());
  const [filas, setFilas] = useState<Fila[]>(() =>
    guardado ? filasDesde(guardado.lineas) : filasDesde(sugerencia.lineas, sugerencia.avisosPorLinea)
  );
  const [revisadas, setRevisadas] = useState<Set<number>>(new Set());
  const [entiendeCortada, setEntiendeCortada] = useState(false);
  // "Pasa por": los procesos activos de la línea de quien ve (el desarrollador, los de las dos).
  // Quien ve las dos líneas (el desarrollador) las ve en grupos separados, como en la ruta.
  const gruposProcesos = lineasVisibles(useLineaUsuario())
    .map((linea) => ({ linea, claves: procesosDeLineas([linea]).map((p) => p.clave) }))
    .filter((g) => g.claves.length > 0);
  const procesos = gruposProcesos.flatMap((g) => g.claves);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicto, setConflicto] = useState(false);
  const [enCola, setEnCola] = useState(false);
  const [borrador, setBorrador] = useState<Borrador | null>(null);
  const [hayVersionNueva, setHayVersionNueva] = useState(false);
  const claveDeEsteEnvio = useRef<string | null>(null);

  // Componentes caídos: sus hijo_id (para ofrecer desvincularlos).
  const [idsCaidos] = useState<Set<string>>(
    () => new Set(lineasCaidas.map((i) => guardado?.lineas[i]?.hijo_id).filter((x): x is string => !!x))
  );

  const actuales = lineasDesde(filas);
  const base = guardado ? guardado.lineas : sugerencia.lineas;
  const cambiado = !mismasLineas(actuales, base);
  const distintoDeLaSugerencia = !mismasLineas(actuales, sugerencia.lineas);
  const pendientesDeRevisar = filas.filter((f) => f.aviso && !revisadas.has(f.clave));
  // Las partes seguidas del mismo material se presentan bajo un solo encabezado. Solo se agrupa lo que
  // ya está junto: el orden no cambia, así que una fila no se mueve (ni pierde el foco) mientras se
  // escribe su material. `partesDelGrupo[i]` > 0 marca la fila que abre un grupo y cuántas partes trae.
  const tipos = filas.map((f) => tipoMaterial(f.material, f.descripcion));
  const partesDelGrupo = tipos.map((t, i) => {
    if (i > 0 && tipos[i - 1] === t) return 0;
    let n = 1;
    while (tipos[i + n] === t) n++;
    return n;
  });

  // Borrador de un trabajo anterior sin guardar.
  useEffect(() => {
    if (!puedeEditar) return;
    const b = leerBorrador(itemId);
    if (!b) return;
    // Se ofrece solo si es distinto de lo que ya hay.
    const lineasBorrador = lineasDesde(b.filas.map((f) => ({ ...f, clave: 0, aviso: null })));
    if (mismasLineas(lineasBorrador, base)) {
      borrarBorrador(itemId);
      return;
    }
    // localStorage solo existe en el navegador: se lee tras montar y se muestra después.
    queueMicrotask(() => setBorrador(b));
    // Solo al abrir: `base` y `lineasDesde` no cambian mientras esta pantalla vive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId, puedeEditar]);

  // Lo que se va escribiendo queda en este aparato.
  useEffect(() => {
    if (!puedeEditar || enCola) return;
    if (cambiado) {
      guardarBorrador(itemId, {
        version,
        en: Date.now(),
        filas: filas.map(({ descripcion, material, unidad, piezas, hijoId, omitidos, parteId }) => ({
          descripcion,
          material,
          unidad,
          piezas,
          hijoId,
          omitidos,
          parteId,
        })),
      });
    }
    // Si vuelve a quedar igual a lo guardado no se borra aquí: un borrador viejo aún
    // sin decidir se perdería en el primer render. El borrador se quita al guardar o
    // descartar, y al abrir se ignora el que sea igual a lo guardado.
  }, [filas, cambiado, itemId, version, puedeEditar, enCola]);

  // Aviso al salir con cambios sin guardar.
  useEffect(() => {
    if (!puedeEditar || !cambiado || enCola) return;
    const alSalir = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", alSalir);
    return () => window.removeEventListener("beforeunload", alSalir);
  }, [puedeEditar, cambiado, enCola]);

  // Al volver a la pestaña: ¿alguien guardó una versión más nueva?
  useEffect(() => {
    if (!puedeEditar) return;
    async function revisar() {
      if (document.visibilityState !== "visible") return;
      try {
        const { data } = await createClient()
          .from("despieces_produccion")
          .select("version")
          .eq("planeacion_item_id", itemId)
          .maybeSingle<{ version: number }>();
        if ((data?.version ?? 0) > version) setHayVersionNueva(true);
      } catch {
        // Sin red: se vuelve a revisar al guardar.
      }
    }
    document.addEventListener("visibilitychange", revisar);
    window.addEventListener("focus", revisar);
    return () => {
      document.removeEventListener("visibilitychange", revisar);
      window.removeEventListener("focus", revisar);
    };
  }, [itemId, version, puedeEditar]);

  function cambiar(clave: number, campo: "descripcion" | "material" | "unidad" | "piezas", valor: string) {
    setFilas((prev) => prev.map((f) => (f.clave === clave ? { ...f, [campo]: valor } : f)));
  }

  function agregar() {
    setFilas((prev) => [
      ...prev,
      {
        clave: ++ultimaClave,
        descripcion: "",
        material: "",
        unidad: "",
        piezas: "1",
        hijoId: null,
        omitidos: [],
        parteId: null,
        aviso: null,
      },
    ]);
  }

  function quitar(clave: number) {
    setFilas((prev) => (prev.length > 1 ? prev.filter((f) => f.clave !== clave) : prev));
  }

  // Dividir una línea en partes ("Puerta con marco" → Puerta y Marco): se abre el cuadro de la
  // línea con los nombres sugeridos y, al aceptar, la línea se reemplaza por sus partes.
  const [dividiendo, setDividiendo] = useState<{ clave: number; nombres: string } | null>(null);

  function empezarDivision(f: Fila) {
    setDividiendo({ clave: f.clave, nombres: sugerirPartes(f.descripcion).join(", ") });
  }

  function dividir() {
    if (!dividiendo) return;
    const nombres = nombresDePartes(dividiendo.nombres);
    if (nombres.length < 2) return;
    setFilas((prev) =>
      prev.flatMap((f) => {
        if (f.clave !== dividiendo.clave) return [f];
        const [original] = lineasDesde([f]);
        return filasDesde(dividirLinea(original, nombres));
      })
    );
    setDividiendo(null);
  }

  // Marca si la parte pasa o no por un proceso (por omisión pasa por todos).
  function alternarProceso(clave: number, proceso: Proceso) {
    setFilas((prev) =>
      prev.map((f) => {
        if (f.clave !== clave) return f;
        const omitidos = f.omitidos.includes(proceso)
          ? f.omitidos.filter((p) => p !== proceso)
          : [...f.omitidos, proceso];
        return { ...f, omitidos };
      })
    );
  }

  function desvincular(clave: number) {
    setFilas((prev) => prev.map((f) => (f.clave === clave ? { ...f, hijoId: null } : f)));
  }

  function volverALaSugerencia() {
    setFilas(filasDesde(sugerencia.lineas, sugerencia.avisosPorLinea));
    setRevisadas(new Set());
    setError(null);
  }

  function cargarLineas(lineas: LineaDespiece[]) {
    setFilas(filasDesde(lineas));
    setRevisadas(new Set());
    setError(null);
  }

  function recuperarBorrador() {
    if (!borrador) return;
    // Los borradores de antes de las partes no traen parteId: la base reconoce la parte por su componente.
    setFilas(borrador.filas.map((f) => ({
        ...f,
        omitidos: f.omitidos ?? [],
        parteId: f.parteId ?? null,
        clave: ++ultimaClave,
        aviso: null,
      })));
    setBorrador(null);
  }

  function descartarBorrador() {
    borrarBorrador(itemId);
    setBorrador(null);
  }

  function marcarRevisada(clave: number, valor: boolean) {
    setRevisadas((prev) => {
      const nuevo = new Set(prev);
      if (valor) nuevo.add(clave);
      else nuevo.delete(clave);
      return nuevo;
    });
  }

  async function guardar() {
    const lineas = limpiarLineas(actuales);
    const problema = validarLineas(lineas);
    if (problema) {
      setError(problema);
      return;
    }
    if (pendientesDeRevisar.length > 0) {
      setError(
        `Hay ${pendientesDeRevisar.length} línea${pendientesDeRevisar.length === 1 ? "" : "s"} con ⚠ sin revisar: ajústalas y márcalas como revisadas.`
      );
      return;
    }
    if (!guardado && sugerencia.cortada && !entiendeCortada) {
      setError("La sugerencia quedó incompleta (demasiados componentes): confirma que lo sabes o agrega las líneas que faltan.");
      return;
    }
    setGuardando(true);
    setError(null);
    setConflicto(false);
    // La misma clave en los reintentos del mismo guardado: nunca se guarda dos veces.
    claveDeEsteEnvio.current ??= crypto.randomUUID();
    try {
      const resultado = await enviarOGuardar({
        id: claveDeEsteEnvio.current,
        etiqueta: `Despiece · ${lineas.length} línea${lineas.length === 1 ? "" : "s"}`,
        usuarioId: await usuarioActualId(),
        url: "/api/produccion/despiece",
        campos: {
          itemId,
          versionEsperada: String(version),
          lineas: JSON.stringify(lineas),
          igualASugerencia: String(mismasLineas(lineas, sugerencia.lineas)),
        },
        archivos: [],
        grupo: `despiece-${itemId}`,
      });
      if (resultado.estado === "rechazado") {
        claveDeEsteEnvio.current = null;
        setError(resultado.mensaje);
        setConflicto(/Alguien más guardó/.test(resultado.mensaje));
        return;
      }
      claveDeEsteEnvio.current = null;
      borrarBorrador(itemId);
      if (resultado.estado === "en-cola") {
        setEnCola(true);
        avisar("Sin conexión: el despiece quedó guardado en este aparato y se enviará solo.", "info");
        return;
      }
      // El servidor dice si también quedó en otros muebles del mismo modelo.
      avisar(resultado.aviso ? `Despiece guardado. ${resultado.aviso}` : "Despiece guardado");
      // Si se llegó desde el panel de asignación (u otra pantalla), se regresa ahí.
      if (alGuardar) alGuardar();
      else if (volver) router.push(rutaInternaSegura(volver, "/produccion/panel"));
      else router.refresh();
    } catch {
      setError("No se pudo guardar el despiece. Inténtalo de nuevo.");
    } finally {
      setGuardando(false);
    }
  }

  return (
    <section className="flex flex-col gap-4" aria-label="Despiece del mueble">
      {guardado ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
          <p className="font-medium text-slate-900">
            Despiece guardado el {formatoFechaHora(guardado.actualizadoEn)} · versión {version}
            {guardado.igualASugerencia ? " · igual a la sugerencia del sistema" : ""}
          </p>
          {cambiado && puedeEditar && <p className="mt-1 text-amber-700">Tienes cambios sin guardar.</p>}
        </div>
      ) : null}

      {enCola && (
        <p role="status" className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
          Tu guardado está en cola en este aparato y se enviará solo al volver la conexión. Mientras tanto no
          lo vuelvas a editar aquí; revisa el indicador de envíos pendientes.
        </p>
      )}

      {hayVersionNueva && (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">Alguien guardó una versión más reciente de este despiece.</p>
          <p className="mt-1">
            Si guardas ahora se rechazará. Tus cambios quedan como borrador en este aparato; carga la versión
            actual y recupéralos.
          </p>
          <button type="button" onClick={recargar} className={`${estiloBotonSecundario} mt-2`}>
            Cargar la versión actual
          </button>
        </div>
      )}

      {borrador && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">Hay un borrador sin guardar de este aparato</p>
          <p className="mt-1">
            Es del {formatoFechaHora(new Date(borrador.en).toISOString())}
            {borrador.version !== version
              ? ", hecho sobre otra versión del despiece: revísalo antes de guardarlo"
              : ""}
            .
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={recuperarBorrador} className={estiloBotonPrimario}>
              Recuperar el borrador
            </button>
            <button type="button" onClick={descartarBorrador} className={estiloBotonSecundario}>
              Descartarlo
            </button>
          </div>
        </div>
      )}

      {!guardado && deVersionAnterior && puedeEditar && (
        <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
          <p className="font-medium">Hay un despiece de una versión anterior del PM</p>
          <p className="mt-1">
            Se guardó el {formatoFechaHora(deVersionAnterior.guardadoEn)}. Puedes partir de él en vez de la
            sugerencia; revisa que siga valiendo con el PM actual.
          </p>
          <button
            type="button"
            onClick={() => cargarLineas(deVersionAnterior.lineas)}
            className={`${estiloBotonSecundario} mt-2`}
          >
            Usar el despiece anterior
          </button>
        </div>
      )}

      {cambiosPm.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">El PM cambió después de guardar este despiece</p>
          <ul className="mt-1 flex flex-col gap-1">
            {cambiosPm.map((c) => (
              <li key={c}>⚠ {c}</li>
            ))}
          </ul>
          <p className="mt-1">Revisa que el despiece siga correcto y guárdalo de nuevo para actualizar esta alerta.</p>
        </div>
      )}

      {sugerencia.avisos.length > 0 && !guardado && (
        <ul className="flex flex-col gap-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          {sugerencia.avisos.map((a) => (
            <li key={a}>⚠ {a}</li>
          ))}
          {sugerencia.cortada && puedeEditar && (
            <li>
              <label className="mt-1 flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={entiendeCortada}
                  onChange={(e) => setEntiendeCortada(e.target.checked)}
                  className="h-4 w-4"
                />
                Sé que la sugerencia está incompleta
              </label>
            </li>
          )}
        </ul>
      )}

      {motivoBloqueo && (
        <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">{motivoBloqueo}</p>
      )}
      {!puedeEditar && !motivoBloqueo && (
        <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
          Solo Producción puede guardar el despiece; aquí lo puedes consultar.
        </p>
      )}

      {/* Una sola lista: el material es el encabezado de sus partes, que van separadas por una línea fina. */}
      <div className="overflow-hidden rounded-xl border border-slate-200">
        {filas.map((f, i) => {
          const piezas = leerCantidad(f.piezas);
          const caido = !!f.hijoId && idsCaidos.has(f.hijoId);
          const asignada = !!f.parteId && partesAsignadas.includes(f.parteId);
          const tipo = tipos[i];
          const abreGrupo = partesDelGrupo[i];
          return (
            <Fragment key={f.clave}>
              {abreGrupo > 0 && (
                <div className={`flex items-center gap-2.5 px-4 pb-1 pt-4 ${i > 0 ? "border-t border-slate-200" : ""}`}>
                  <MuestraMaterial tipo={tipo} />
                  <span className="text-sm font-medium text-slate-900">{COLORES_MATERIAL[tipo].etiqueta}</span>
                  {abreGrupo > 1 && <span className="text-xs text-slate-500">{abreGrupo} partes</span>}
                </div>
              )}
              <div className={`px-4 py-3 ${abreGrupo > 0 ? "" : "border-t border-slate-100"}`}>
            <div className={`grid grid-cols-2 items-end gap-x-3 gap-y-2.5 ${GRID}`}>
              <div className="col-span-full flex flex-wrap items-center gap-x-2 text-xs">
                <span className="font-medium text-slate-600">Parte {i + 1}</span>
                {asignada && <span className="text-slate-500">· asignada a un equipo</span>}
                <span className="ml-auto flex items-center gap-1">
                  {puedeEditar && (
                    <button
                      type="button"
                      onClick={() => empezarDivision(f)}
                      disabled={asignada}
                      title={
                        asignada
                          ? "Ya está asignada a un equipo: no se puede dividir"
                          : "Separar esta línea en dos o más partes que se entregan por aparte"
                      }
                      className="rounded-md px-2 py-1 font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:text-slate-400 disabled:hover:bg-transparent pointer-coarse:min-h-11"
                    >
                      Dividir en partes
                    </button>
                  )}
                  {puedeEditar && (
                    <button
                      type="button"
                      onClick={() => quitar(f.clave)}
                      disabled={filas.length <= 1 || asignada}
                      aria-label={`Quitar la línea ${i + 1}`}
                      title={asignada ? "Ya está asignada a un equipo: no se puede quitar" : "Quitar la línea"}
                      className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 disabled:hover:bg-transparent pointer-coarse:h-11 pointer-coarse:w-11"
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2}
                        strokeLinecap="round"
                        className="h-4 w-4"
                        aria-hidden="true"
                      >
                        <path d="M18 6 6 18M6 6l12 12" />
                      </svg>
                    </button>
                  )}
                </span>
              </div>
              {dividiendo?.clave === f.clave && (
                <div className="col-span-full flex flex-col gap-2 rounded-lg border border-sky-200 bg-sky-50 p-3">
                  <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
                    Nombres de las partes, separados por coma
                    <input
                      autoFocus
                      value={dividiendo.nombres}
                      onChange={(e) => setDividiendo({ clave: f.clave, nombres: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          dividir();
                        }
                      }}
                      placeholder="Puerta, Marco"
                      className={estiloCampo}
                    />
                  </label>
                  <p className="text-xs text-slate-600">
                    Cada parte lleva las mismas piezas por mueble, material y unidad. Se dejan de ligar al
                    componente del PM y cada una se entrega por aparte.
                  </p>
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setDividiendo(null)} className={estiloBotonSecundario}>
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={dividir}
                      disabled={nombresDePartes(dividiendo.nombres).length < 2}
                      className={estiloBotonPrimario}
                    >
                      Dividir
                    </button>
                  </div>
                </div>
              )}
              <div
                role="group"
                aria-label="Pasa por"
                className="col-span-full flex flex-wrap items-center gap-x-1.5 gap-y-1.5 text-xs"
              >
                {gruposProcesos.map((g, gi) => [
                  gruposProcesos.length > 1 && (
                    <span
                      key={`linea-${g.linea}`}
                      className={`font-medium text-slate-500 ${gi > 0 ? "ml-2 border-l border-slate-200 pl-3" : ""}`}
                    >
                      {LINEA_LABELS[g.linea]}:
                    </span>
                  ),
                  ...g.claves.map((p) => {
                    const pasa = !f.omitidos.includes(p);
                    // Una parte debe pasar al menos por un proceso: el último marcado no se quita.
                    const ultimo = pasa && procesos.filter((x) => !f.omitidos.includes(x)).length === 1;
                    return (
                      // La casilla sigue ahí (teclado y lectores de pantalla); lo que se ve es el chip.
                      <label
                        key={p}
                        className={`relative flex items-center gap-1 rounded-full border px-2.5 py-1 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-500 ${
                          pasa
                            ? "border-slate-300 text-slate-800"
                            : "border-dashed border-slate-300 text-slate-400 line-through"
                        } ${puedeEditar && !ultimo ? "cursor-pointer hover:bg-slate-100" : ""}`}
                      >
                        <input
                          type="checkbox"
                          checked={pasa}
                          disabled={!puedeEditar || ultimo}
                          onChange={() => alternarProceso(f.clave, p)}
                          className="sr-only"
                        />
                        {pasa && (
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={3}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="h-3 w-3"
                            aria-hidden="true"
                          >
                            <path d="m5 12.5 4.5 4.5L19 7.5" />
                          </svg>
                        )}
                        {nombreProceso(p)}
                      </label>
                    );
                  }),
                ])}
              </div>
              <Campo etiqueta="Descripción" className="col-span-full">
                <input
                  value={f.descripcion}
                  onChange={(e) => cambiar(f.clave, "descripcion", e.target.value)}
                  readOnly={!puedeEditar}
                  maxLength={300}
                  className={estiloCampo}
                />
              </Campo>
              <Campo etiqueta="Material">
                <CampoSugerencias
                  value={f.material}
                  onChange={(v) => cambiar(f.clave, "material", v)}
                  readOnly={!puedeEditar}
                  sugerencias={MATERIALES_SUGERIDOS}
                  maxLength={60}
                  className={estiloCampo}
                />
              </Campo>
              <Campo etiqueta="Unidad">
                <CampoSugerencias
                  value={f.unidad}
                  onChange={(v) => cambiar(f.clave, "unidad", v)}
                  readOnly={!puedeEditar}
                  sugerencias={UNIDADES_SUGERIDAS}
                  maxLength={30}
                  className={estiloCampo}
                />
              </Campo>
              <Campo etiqueta="Por mueble">
                <input
                  value={f.piezas}
                  onChange={(e) => cambiar(f.clave, "piezas", e.target.value)}
                  readOnly={!puedeEditar}
                  inputMode="decimal"
                  className={`${estiloCampo} tabular-nums`}
                />
              </Campo>
              <div className="flex min-w-0 flex-col gap-1 sm:text-right">
                <span className="text-xs font-medium text-slate-500">Para {numero(muebles)}</span>
                <span className="py-2.5 text-base font-medium tabular-nums text-slate-900 sm:py-2 sm:text-sm">
                  {Number.isFinite(piezas) ? numero(totalLinea(piezas, muebles)) : "—"}
                  {f.unidad ? ` ${f.unidad}` : ""}
                </span>
              </div>
              {f.aviso && (
                // Un renglón discreto: el aviso a la izquierda y "Revisada" a la derecha. Al marcarla se apaga
                // (de ámbar a gris), para que se vea qué falta por revisar.
                <div
                  className={`col-span-full flex items-center justify-between gap-3 rounded-lg px-3 py-1.5 text-xs transition-colors ${
                    revisadas.has(f.clave) ? "bg-slate-50 text-slate-500" : "bg-amber-50 text-amber-800"
                  }`}
                >
                  <p className="flex min-w-0 items-center gap-1.5">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="h-3.5 w-3.5 shrink-0"
                      aria-hidden="true"
                    >
                      <path d="M12 3 2 20h20L12 3Z" />
                      <path d="M12 10v4M12 17h.01" />
                    </svg>
                    <span className="min-w-0">{f.aviso}</span>
                  </p>
                  {puedeEditar && (
                    <label className="flex shrink-0 items-center gap-1.5 font-medium pointer-coarse:min-h-11">
                      <input
                        type="checkbox"
                        checked={revisadas.has(f.clave)}
                        onChange={(e) => marcarRevisada(f.clave, e.target.checked)}
                        className="h-4 w-4"
                      />
                      Revisada
                    </label>
                  )}
                </div>
              )}
              {caido && (
                <div className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-amber-700">
                  <p>⚠ Su componente del PM ya no está vigente; no se puede guardar ligada a él.</p>
                  {puedeEditar && (
                    <button
                      type="button"
                      onClick={() => desvincular(f.clave)}
                      className="font-medium underline"
                    >
                      Desvincular del PM
                    </button>
                  )}
                </div>
              )}
            </div>
              </div>
            </Fragment>
          );
        })}
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <p>{error}</p>
          {conflicto && (
            <button type="button" onClick={recargar} className={`${estiloBotonSecundario} mt-2`}>
              Cargar la versión actual
            </button>
          )}
        </div>
      )}

      {puedeEditar && (
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4">
          <button type="button" onClick={agregar} className={estiloBotonSecundario}>
            Agregar línea
          </button>
          {distintoDeLaSugerencia && (
            <button type="button" onClick={volverALaSugerencia} className={estiloBotonSecundario}>
              Volver a la sugerencia
            </button>
          )}
          <button
            type="button"
            onClick={guardar}
            disabled={guardando || enCola || (!!guardado && !cambiado)}
            className={`${estiloBotonPrimario} ml-auto`}
          >
            {guardando ? "Guardando…" : !guardado && !cambiado ? "Usar esta sugerencia" : "Guardar despiece"}
          </button>
        </div>
      )}

      {historial.length > 0 && (
        <details className="rounded-lg border border-slate-200 p-3 text-sm text-slate-700">
          <summary className="cursor-pointer font-medium text-slate-900">
            Historial de guardados ({historial.length})
          </summary>
          <ul className="mt-2 flex flex-col divide-y divide-slate-100">
            {historial.map((h) => (
              <li key={h.version} className="flex flex-wrap items-center gap-2 py-2">
                <span>
                  Versión {h.version} · {formatoFechaHora(h.guardadoEn)} · {h.lineas.length} línea
                  {h.lineas.length === 1 ? "" : "s"}
                  {h.version === version ? " (actual)" : ""}
                </span>
                {puedeEditar && h.version !== version && (
                  <button
                    type="button"
                    onClick={() => cargarLineas(h.lineas)}
                    className="ml-auto font-medium text-sky-700 underline"
                  >
                    Cargar en el editor
                  </button>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-slate-500">
            Cargar una versión solo la pone en el editor; no se guarda hasta que pulses «Guardar despiece».
          </p>
        </details>
      )}
    </section>
  );
}
