"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { avisar } from "@/components/avisos";
import { fetchJson } from "@/lib/http/fetch-json";
import type { EdicionCelda, VistaArchivo } from "@/lib/planeacion/vista-excel-tipos";
import VisorExcel, { type CorreccionVisor } from "./visor-excel";
import {
  ConfirmarImpacto,
  ConfirmarOcultas,
  esError,
  pideConfirmacion,
  procesarEnServidor,
  ResultadoCarga,
  type OpcionesCarga,
  type RequiereConfirmacion,
  type UploadOmitido,
  type UploadResult,
} from "./resultado-carga";

// El Excel de un PM ya cargado (la copia guardada de la carga de su versión), como en Excel y con sus
// celdas con aviso marcadas. Quien puede editar Planeación corrige ahí las celdas y el archivo se
// vuelve a cargar desde esa copia (POST /api/planeacion/upload con `desdeCarga` y solo las hojas del
// PM): el PM queda con una versión nueva y sus muebles conservan las fotos.

interface DatosVista {
  cargaId: string;
  nombreArchivo: string;
  estado: string;
  mensajesGenerales: string[];
  vista: VistaArchivo;
}

export default function EditorPm({
  cargaId,
  pedidoId,
  puedeCorregir,
  motivoSinCorregir,
}: {
  cargaId: string;
  // El PM: el visor muestra solo sus hojas del archivo.
  pedidoId: string;
  puedeCorregir: boolean;
  // Por qué no se puede corregir (p. ej. es una versión anterior), para decirlo.
  motivoSinCorregir?: string;
}) {
  const router = useRouter();
  const [datos, setDatos] = useState<DatosVista | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Carga de la que se toma el archivo para la siguiente corrección: cambia tras cada intento (la
  // copia guardada nueva ya trae las correcciones anteriores).
  const [cargaBase, setCargaBase] = useState(cargaId);
  const [ocupado, setOcupado] = useState(false);
  const [resultado, setResultado] = useState<UploadResult | UploadOmitido | null>(null);
  const [pregunta, setPregunta] = useState<{
    confirmacion: RequiereConfirmacion;
    ediciones: EdicionCelda[];
    opciones: OpcionesCarga;
  } | null>(null);

  useEffect(() => {
    const control = new AbortController();
    const url = `/api/planeacion/cargas/${cargaId}/vista?pedido=${encodeURIComponent(pedidoId)}`;
    fetchJson<Partial<DatosVista> & { error?: string }>(url, { esperaMs: 90_000, signal: control.signal }).then(
      (r) => {
        if (control.signal.aborted) return;
        if (!r.ok || !r.data.vista) setError(r.error ?? "No se pudo abrir el archivo.");
        else setDatos(r.data as DatosVista);
      }
    );
    return () => control.abort();
  }, [cargaId, pedidoId]);

  const hojasDelPm = datos?.vista.hojas.map((h) => h.nombre);

  async function enviar(ediciones: EdicionCelda[], opciones: OpcionesCarga) {
    setOcupado(true);
    setPregunta(null);
    const respuesta = await procesarEnServidor({ desdeCarga: cargaBase, soloHojas: hojasDelPm }, { ...opciones, ediciones });
    setOcupado(false);
    if (pideConfirmacion(respuesta)) {
      setPregunta({ confirmacion: respuesta, ediciones, opciones });
      return;
    }
    setResultado(respuesta);
    if (respuesta.cargaId) setCargaBase(respuesta.cargaId);
    if (esError(respuesta)) {
      avisar(respuesta.vistaArchivo ? "Todavía hay errores: revisa las celdas marcadas." : respuesta.error, "error");
      return;
    }
    const nuevas = respuesta.pedidos.filter((p) => !p.sin_cambios);
    avisar(
      nuevas.length === 0
        ? "Las correcciones no cambian ningún mueble: el PM sigue igual."
        : nuevas.length === 1
          ? `Se cargó la versión ${nuevas[0].numero_version} de ${nuevas[0].numero_pedido}.`
          : `Se cargaron ${nuevas.length} PM con las correcciones.`
    );
    // La página del pedido pasa a la versión nueva (y este visor, a su archivo).
    if (nuevas.length > 0) router.refresh();
  }

  function decidirOcultas(incluir: boolean | null) {
    if (!pregunta) return;
    if (incluir === null) return setPregunta(null);
    enviar(pregunta.ediciones, { ...pregunta.opciones, incluirOcultas: incluir });
  }

  function decidirImpacto(cargar: boolean) {
    if (!pregunta) return;
    if (!cargar) return setPregunta(null);
    enviar(pregunta.ediciones, { ...pregunta.opciones, confirmarImpacto: true });
  }

  const correccion: CorreccionVisor | undefined = puedeCorregir
    ? {
        accion: "Cargar como versión nueva",
        ocupado: ocupado || !!pregunta,
        nota: (
          <>
            Se carga como una <strong>versión nueva</strong> de este PM (la de ahora queda en el historial). Los muebles
            conservan sus fotos. Si el PM ya se liberó a Producción, antes se te dirá qué trabajo deja atrás.
          </>
        ),
        onAplicar: (ediciones) => enviar(ediciones, {}),
      }
    : undefined;

  if (error) {
    return <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  }
  if (!datos) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <p className="text-sm text-slate-500">Abriendo el archivo…</p>
        <div className="h-64 animate-pulse rounded-lg border border-slate-200 bg-slate-100" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-slate-600">
        Archivo: <span className="font-medium text-slate-800">{datos.nombreArchivo}</span>
        {!puedeCorregir && motivoSinCorregir && <span className="text-slate-500"> · {motivoSinCorregir}</span>}
      </p>
      {!resultado && datos.mensajesGenerales.length > 0 && (
        <ul className="flex flex-col gap-1 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          {datos.mensajesGenerales.map((m, i) => (
            <li key={i}>{m}</li>
          ))}
        </ul>
      )}

      {pregunta?.confirmacion.hojasOcultas?.length ? (
        <ConfirmarOcultas
          hojas={pregunta.confirmacion.hojasOcultas}
          onIncluir={() => decidirOcultas(true)}
          onSoloVisibles={() => decidirOcultas(false)}
          onOmitir={() => decidirOcultas(null)}
        />
      ) : pregunta?.confirmacion.impactos?.length ? (
        <ConfirmarImpacto
          impactos={pregunta.confirmacion.impactos}
          onCargar={() => decidirImpacto(true)}
          onOmitir={() => decidirImpacto(false)}
          textoOmitir="No cargar todavía"
        />
      ) : null}

      {ocupado && (
        <p className="animate-pulse rounded bg-brand-50 px-3 py-2 text-sm text-brand-800" role="status">
          Cargando el archivo con las correcciones…
        </p>
      )}

      {resultado && (!esError(resultado) || resultado.vistaArchivo) ? (
        <ResultadoCarga resultado={resultado} correccion={correccion} />
      ) : (
        <>
          {/* Un error sin vista (no se pudo ni leer): se dice y se sigue en el archivo de antes. */}
          {resultado && esError(resultado) && (
            <p className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800">{resultado.error}</p>
          )}
          <VisorExcel
          vista={datos.vista}
          abiertoInicial
            correccion={correccion}
          />
        </>
      )}
    </div>
  );
}
