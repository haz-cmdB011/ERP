"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { avisar } from "@/components/avisos";
import type { ImpactoPm } from "@/lib/planeacion/impacto-version";
import type { EdicionCelda } from "@/lib/planeacion/vista-excel-tipos";
import {
  ConfirmarImpacto,
  ConfirmarOcultas,
  conTiempoLimite,
  descartarEntrante,
  esError,
  esOmitido,
  ESPERA_CORTA_MS,
  juntarEdiciones,
  MENSAJE_SIN_RED,
  pideConfirmacion,
  procesarEnServidor,
  ResultadoCarga,
  type Decision,
  type OpcionesCarga,
  type RequiereConfirmacion,
  type UploadOmitido,
  type UploadResult,
} from "../resultado-carga";

// Mismo límite que la ruta /api/planeacion/upload.
const MAX_FILE_BYTES = 40 * 1024 * 1024;

interface Carga {
  id: string;
  file: File;
  estado: "pendiente" | "procesando" | "confirmando" | "terminado";
  // Solo mientras espera la confirmación.
  impactos?: ImpactoPm[];
  hojasOcultas?: string[];
  // 0-100: subida del archivo y procesamiento (ver PORCENTAJE_SUBIDA).
  progreso: number;
  fase?: "subiendo" | "procesando";
  resultado?: UploadResult | UploadOmitido;
  // Celdas corregidas en el visor: se aplican al archivo original (que conserva sus imágenes) cada vez
  // que se vuelve a cargar.
  ediciones?: EdicionCelda[];
  // Lo que ya se decidió sobre las hojas ocultas: al volver a cargarlo corregido no se pregunta otra vez.
  incluirOcultas?: boolean;
}

function esExcel(nombre: string): boolean {
  const n = nombre.toLowerCase();
  return n.endsWith(".xlsx") || n.endsWith(".xlsm");
}

function formatoTamano(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// La subida del archivo no tiene un tiempo total (40 MB con mala señal tardan),
// pero si deja de avanzar este tiempo se da por caída.
const ESPERA_SIN_AVANCE_MS = 60_000;

// La barra reparte el avance: subir el archivo ocupa hasta el 90 % y el resto
// es el procesamiento en el servidor, que no reporta avance (sube despacio
// hasta 99 % mientras responde).
const PORCENTAJE_SUBIDA = 90;

type AlProgresar = (porcentaje: number, fase: "subiendo" | "procesando") => void;

// PUT del archivo a la URL firmada de Storage midiendo los bytes enviados.
// Devuelve el mensaje de error, o null si salió bien.
function subirConAvance(url: string, file: File, onProgreso: AlProgresar): Promise<string | null> {
  return new Promise((resolver) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("x-upsert", "false");
    // Si la subida deja de avanzar (se cayó el Wi-Fi), se corta en vez de
    // quedarse esperando para siempre.
    let sinAvance: ReturnType<typeof setTimeout> | undefined;
    const vigilar = () => {
      clearTimeout(sinAvance);
      sinAvance = setTimeout(() => xhr.abort(), ESPERA_SIN_AVANCE_MS);
    };
    xhr.upload.onprogress = (e) => {
      vigilar();
      if (e.lengthComputable) {
        onProgreso(Math.round((e.loaded / e.total) * PORCENTAJE_SUBIDA), "subiendo");
      }
    };
    xhr.onloadend = () => clearTimeout(sinAvance);
    xhr.onabort = () => resolver("la conexión dejó de responder");
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolver(null);
      let mensaje = `error ${xhr.status}`;
      try {
        const cuerpo = JSON.parse(xhr.responseText);
        mensaje = cuerpo.message ?? cuerpo.error ?? mensaje;
      } catch {
        // La respuesta no era JSON: se queda el código de estado.
      }
      resolver(mensaje);
    };
    xhr.onerror = () => resolver("error de red");
    const cuerpo = new FormData();
    cuerpo.append("cacheControl", "3600");
    cuerpo.append("", file);
    onProgreso(0, "subiendo");
    vigilar();
    xhr.send(cuerpo);
  });
}

// Sube un Excel y lo manda procesar. Nunca lanza: los errores vuelven como
// UploadError para mostrarse junto a su archivo.
async function subirArchivo(
  file: File,
  onProgreso: AlProgresar,
  opciones: OpcionesCarga
): Promise<UploadResult | RequiereConfirmacion> {
  if (!esExcel(file.name)) {
    return { error: "Solo se aceptan archivos de Excel .xlsx o .xlsm." };
  }
  if (file.size > MAX_FILE_BYTES) {
    return { error: "El archivo excede el tamaño máximo permitido (40 MB)." };
  }

  try {
    // 1. El Excel va directo del navegador a Storage: Vercel no deja pasar
    //    peticiones de más de 4.5 MB, y los Excel con imágenes las pasan.
    const supabase = createClient();
    const {
      data: { user },
    } = await conTiempoLimite(supabase.auth.getUser(), ESPERA_CORTA_MS);
    if (!user) {
      return { error: "Tu sesión expiró. Vuelve a iniciar sesión." };
    }
    const conMacros = file.name.toLowerCase().endsWith(".xlsm");
    // El sufijo aleatorio evita choques si se suben dos en el mismo milisegundo.
    const storagePath = `${user.id}/entrantes/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${conMacros ? "xlsm" : "xlsx"}`;
    const bucket = supabase.storage.from("cargas-excel");
    // fetch no reporta el avance de la subida; XMLHttpRequest sí. Se usa una URL
    // firmada de Storage (mismos permisos que upload) para poder medirlo.
    const { data: firmada, error: firmaError } = await conTiempoLimite(
      bucket.createSignedUploadUrl(storagePath),
      ESPERA_CORTA_MS
    );
    if (firmaError || !firmada) {
      return { error: `No se pudo subir el archivo: ${firmaError?.message ?? "sin respuesta"}` };
    }
    const subidaError = await subirConAvance(firmada.signedUrl, file, onProgreso);
    if (subidaError) {
      return { error: `No se pudo subir el archivo: ${subidaError}` };
    }

    // 2. El servidor lo toma de Storage y lo procesa (o pide confirmar antes).
    onProgreso(PORCENTAJE_SUBIDA, "procesando");
    return await procesarEnServidor({ storagePath, nombreArchivo: file.name }, opciones);
  } catch {
    return { error: MENSAJE_SIN_RED };
  }
}

export default function UploadForm() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [cargas, setCargas] = useState<Carga[]>([]);
  const [arrastrando, setArrastrando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  // Cuenta entradas/salidas de arrastre: dragleave también se dispara al
  // pasar sobre los elementos hijos de la zona.
  const profundidadArrastre = useRef(0);
  // Archivos que esperan que la persona confirme (por id de carga).
  const decisiones = useRef(new Map<string, (decision: Decision) => void>());

  // Si se suelta un archivo fuera de la zona, el navegador lo abre o lo
  // descarga y se sale de la página: se evita en toda la ventana.
  useEffect(() => {
    const evitar = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
    };
    window.addEventListener("dragover", evitar);
    window.addEventListener("drop", evitar);
    return () => {
      window.removeEventListener("dragover", evitar);
      window.removeEventListener("drop", evitar);
    };
  }, []);

  function agregarArchivos(lista: FileList | null) {
    if (!lista || lista.length === 0) return;
    const nuevas: Carga[] = Array.from(lista).map((file) => ({
      id: crypto.randomUUID(),
      file,
      estado: "pendiente",
      progreso: 0,
      // Los que no son Excel se marcan de una vez, sin intentar subirlos.
      ...(esExcel(file.name)
        ? {}
        : {
            estado: "terminado" as const,
            resultado: { error: "Solo se aceptan archivos de Excel .xlsx o .xlsm." },
          }),
    }));
    setCargas((prev) => [...prev, ...nuevas]);
  }

  function actualizar(id: string, cambios: Partial<Carga>) {
    setCargas((prev) => prev.map((c) => (c.id === id ? { ...c, ...cambios } : c)));
  }

  // Espera a que la persona decida qué hacer con un archivo que cambia un PM con
  // trabajo en marcha. El bucle de carga se detiene aquí; los demás archivos
  // esperan su turno.
  function esperarDecision(id: string): Promise<Decision> {
    return new Promise((resolver) => {
      decisiones.current.set(id, resolver);
    });
  }

  function decidir(id: string, decision: Decision) {
    const resolver = decisiones.current.get(id);
    decisiones.current.delete(id);
    // Al decidir deja de estar "confirmando": el bucle sigue (cargar) o termina el archivo.
    actualizar(id, { estado: "procesando", impactos: undefined, hojasOcultas: undefined });
    resolver?.(decision);
  }

  function subirPendientes() {
    return procesar(cargas.filter((c) => c.estado === "pendiente"));
  }

  // Vuelve a cargar un archivo con las celdas corregidas en su visor (más las de antes): se sube otra
  // vez el original, que conserva sus imágenes, y el servidor aplica las correcciones.
  function corregir(carga: Carga, nuevas: EdicionCelda[]) {
    const ediciones = juntarEdiciones(carga.ediciones ?? [], nuevas);
    actualizar(carga.id, { ediciones });
    return procesar([{ ...carga, ediciones }]);
  }

  async function procesar(pendientes: Carga[]) {
    if (pendientes.length === 0) return;
    setEnviando(true);
    // Uno por uno: cada archivo ya sube muchas imágenes en paralelo, y dos
    // versiones del mismo PM deben quedar en el orden en que se eligieron.
    let conError = 0;
    let omitidos = 0;
    let procesados = 0;
    // Si el servidor topó el límite de cargas, segundos para reintentar.
    let esperar: number | null = null;
    for (const carga of pendientes) {
      actualizar(carga.id, { estado: "procesando", progreso: 0, fase: "subiendo" });
      // Mientras el servidor procesa no hay avance real: la barra sigue
      // subiendo despacio sin llegar al 100 % hasta que responda. No avanza
      // mientras se espera la decisión de la persona (estado "confirmando").
      const avance = setInterval(() => {
        setCargas((prev) =>
          prev.map((c) =>
            c.id === carga.id && c.estado === "procesando" && c.fase === "procesando" && c.progreso < 99
              ? { ...c, progreso: c.progreso + 1 }
              : c
          )
        );
      }, 700);
      let resultado: UploadResult | UploadOmitido;
      try {
        // El servidor puede pedir dos decisiones, una tras otra: si se suben
        // las hojas ocultas y, luego, si se carga sobre un PM con trabajo en
        // marcha. Cada envío lleva todo lo ya decidido (y las celdas corregidas).
        const opciones: OpcionesCarga = { ediciones: carga.ediciones, incluirOcultas: carga.incluirOcultas };
        let respuesta = await subirArchivo(
          carga.file,
          (progreso, fase) => actualizar(carga.id, { progreso, fase }),
          opciones
        );
        let decidido: UploadResult | UploadOmitido | null = null;
        while (pideConfirmacion(respuesta)) {
          const pedido = respuesta;
          const preguntaOcultas = !!pedido.hojasOcultas?.length && opciones.incluirOcultas === undefined;
          const preguntaImpacto = !!pedido.impactos?.length && !opciones.confirmarImpacto;
          if (!preguntaOcultas && !preguntaImpacto) {
            decidido = { error: "El servidor volvió a pedir confirmación; intenta de nuevo." };
            break;
          }
          actualizar(
            carga.id,
            preguntaOcultas
              ? { estado: "confirmando", hojasOcultas: pedido.hojasOcultas }
              : { estado: "confirmando", impactos: pedido.impactos }
          );
          const decision = await esperarDecision(carga.id);
          if (decision === "omitir") {
            if (pedido.storagePath) await descartarEntrante(pedido.storagePath, carga.file.name);
            decidido = { omitido: true };
            break;
          }
          if (preguntaOcultas) opciones.incluirOcultas = decision === "incluirOcultas";
          else opciones.confirmarImpacto = true;
          respuesta = await procesarEnServidor(
            { storagePath: pedido.storagePath ?? "", nombreArchivo: carga.file.name },
            opciones
          );
        }
        resultado = decidido ?? (respuesta as UploadResult);
        if (opciones.incluirOcultas !== undefined) actualizar(carga.id, { incluirOcultas: opciones.incluirOcultas });
      } finally {
        clearInterval(avance);
      }
      // Límite de cargas: el archivo no tiene nada malo. Vuelve a quedar en
      // espera junto con los que faltan, y la cola se detiene (seguir solo
      // subiría archivos que el servidor rechazaría igual).
      if (esError(resultado) && resultado.esperarSegundos !== undefined) {
        esperar = resultado.esperarSegundos;
        actualizar(carga.id, { estado: "pendiente", progreso: 0, fase: undefined });
        break;
      }
      procesados++;
      if (esOmitido(resultado)) omitidos++;
      else if (esError(resultado)) conError++;
      actualizar(carga.id, {
        estado: "terminado",
        resultado,
        progreso: esError(resultado) || esOmitido(resultado) ? 0 : 100,
      });
    }
    setEnviando(false);
    if (esperar !== null) {
      const minutos = Math.max(1, Math.ceil(esperar / 60));
      const enEspera = pendientes.length - procesados;
      avisar(
        `Se llegó al límite de cargas por ahora. ${
          enEspera === 1 ? "El archivo que falta sigue" : `Los ${enEspera} archivos que faltan siguen`
        } en espera: vuelve a darle a Subir en ${minutos === 1 ? "1 minuto" : `${minutos} minutos`}.`,
        "info"
      );
      return;
    }
    // Resumen breve: el detalle (PM, versiones, avisos) queda en cada archivo.
    const cargados = pendientes.length - conError - omitidos;
    if (conError === 0) {
      if (cargados > 0) avisar(cargados === 1 ? "Archivo cargado." : `${cargados} archivos cargados.`);
      else avisar("No se cargó ningún archivo.", "info");
    } else {
      avisar(
        cargados
          ? `${cargados} de ${pendientes.length} archivos cargados; revisa los que marcaron error.`
          : pendientes.length === 1
            ? "El archivo no se cargó; revisa el error."
            : "Ningún archivo se cargó; revisa los errores.",
        "error"
      );
    }
  }

  const pendientes = cargas.filter((c) => c.estado === "pendiente").length;
  const terminadas = cargas.filter((c) => c.estado === "terminado").length;
  // Con todo terminado, el resultado va arriba y la zona para soltar otro Excel queda debajo.
  const resultadosListos = cargas.length > 0 && cargas.every((c) => c.estado === "terminado");

  return (
    <div className="flex flex-col gap-4">
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragEnter={(e) => {
          e.preventDefault();
          profundidadArrastre.current++;
          setArrastrando(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={() => {
          profundidadArrastre.current = Math.max(0, profundidadArrastre.current - 1);
          if (profundidadArrastre.current === 0) setArrastrando(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          profundidadArrastre.current = 0;
          setArrastrando(false);
          agregarArchivos(e.dataTransfer.files);
        }}
        className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
          resultadosListos ? "order-last py-6" : ""
        } ${
          arrastrando
            ? "border-brand-600 bg-brand-50"
            : "border-slate-300 bg-white hover:border-slate-400 hover:bg-brand-50"
        }`}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          className={`h-10 w-10 ${arrastrando ? "text-brand-700" : "text-slate-500"}`}
          aria-hidden
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5"
          />
        </svg>
        <p className="text-sm font-medium text-slate-700">
          {arrastrando
            ? "Suelta los archivos aquí"
            : resultadosListos
              ? "¿Otro Excel? Arrástralo aquí"
              : "Arrastra aquí uno o varios Excel"}
        </p>
        <p className="text-xs text-slate-500">
          o <span className="font-medium text-brand-700 underline">haz clic para elegirlos</span> ·
          .xlsx o .xlsm, hasta 40 MB cada uno
        </p>
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xlsm"
          multiple
          className="hidden"
          onChange={(e) => {
            agregarArchivos(e.target.files);
            // Permite volver a elegir el mismo archivo.
            e.target.value = "";
          }}
        />
      </div>

      {cargas.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={subirPendientes}
            disabled={enviando || pendientes === 0}
            className="rounded-lg bg-brand-500 px-3 py-2 text-sm font-medium text-on-brand shadow-sm transition-colors hover:bg-brand-400 disabled:opacity-50"
          >
            {enviando
              ? "Procesando..."
              : `Subir ${pendientes} archivo${pendientes === 1 ? "" : "s"}`}
          </button>
          {!enviando && terminadas > 0 && (
            <button
              type="button"
              onClick={() => setCargas((prev) => prev.filter((c) => c.estado !== "terminado"))}
              className="rounded-lg px-3 py-2 text-sm text-slate-500 hover:text-brand-700 hover:underline"
            >
              Limpiar terminados
            </button>
          )}
        </div>
      )}

      {cargas.length > 0 && (
        <ul className="flex flex-col gap-3">
          {cargas.map((c) => (
            <li key={c.id} className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-900" title={c.file.name}>
                    {c.file.name}
                  </p>
                  <p className="text-xs text-slate-500">{formatoTamano(c.file.size)}</p>
                </div>
                <EstadoCarga carga={c} />
                {c.estado === "pendiente" && !enviando && (
                  <button
                    type="button"
                    onClick={() => setCargas((prev) => prev.filter((x) => x.id !== c.id))}
                    className="text-xs text-slate-500 hover:text-red-600"
                    aria-label={`Quitar ${c.file.name}`}
                  >
                    Quitar
                  </button>
                )}
              </div>
              {c.estado === "confirmando" && c.hojasOcultas && (
                <ConfirmarOcultas
                  hojas={c.hojasOcultas}
                  onIncluir={() => decidir(c.id, "incluirOcultas")}
                  onSoloVisibles={() => decidir(c.id, "soloVisibles")}
                  onOmitir={() => decidir(c.id, "omitir")}
                />
              )}
              {c.estado === "confirmando" && c.impactos && (
                <ConfirmarImpacto
                  impactos={c.impactos}
                  onCargar={() => decidir(c.id, "cargar")}
                  onOmitir={() => decidir(c.id, "omitir")}
                />
              )}
              {c.estado === "procesando" && (
                <div className="mt-3">
                  <div className="mb-1 flex justify-between text-xs text-slate-600">
                    <span>{c.fase === "procesando" ? "Procesando el pedido…" : "Subiendo archivo…"}</span>
                    <span className="font-medium tabular-nums">{c.progreso}%</span>
                  </div>
                  <div
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={c.progreso}
                    aria-label={`Progreso de ${c.file.name}`}
                    className="h-2 overflow-hidden rounded-full bg-slate-100"
                  >
                    <div
                      className="h-full rounded-full bg-brand-500 transition-[width] duration-300"
                      style={{ width: `${c.progreso}%` }}
                    />
                  </div>
                </div>
              )}
              {c.resultado && (
                <ResultadoCarga
                  resultado={c.resultado}
                  correccion={{
                    accion: esError(c.resultado) ? "Volver a cargar con las correcciones" : "Cargar como versión nueva",
                    ocupado: enviando || c.estado !== "terminado",
                    nota: esError(c.resultado)
                      ? "Las correcciones se aplican a una copia del archivo que elegiste (el de tu computadora no cambia) y se vuelve a revisar."
                      : "El PM se vuelve a cargar con las correcciones como una versión nueva. El archivo de tu computadora no cambia: corrígelo también ahí si lo vas a volver a usar.",
                    onAplicar: (ediciones) => corregir(c, ediciones),
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EstadoCarga({ carga }: { carga: Carga }) {
  const base = "ml-auto shrink-0 rounded px-2 py-0.5 text-xs font-medium";
  if (carga.estado === "pendiente") {
    return <span className={`${base} bg-slate-100 text-slate-600`}>En espera</span>;
  }
  if (carga.estado === "procesando") {
    return (
      <span className={`${base} animate-pulse bg-brand-50 text-brand-800`}>Procesando...</span>
    );
  }
  if (carga.estado === "confirmando") {
    return <span className={`${base} bg-amber-50 text-amber-800`}>Espera tu confirmación</span>;
  }
  if (carga.resultado && esOmitido(carga.resultado)) {
    return <span className={`${base} bg-slate-100 text-slate-600`}>Omitido</span>;
  }
  return carga.resultado && !esError(carga.resultado) ? (
    <span className={`${base} bg-green-50 text-green-700`}>Listo</span>
  ) : (
    <span className={`${base} bg-red-50 text-red-700`}>Error</span>
  );
}
