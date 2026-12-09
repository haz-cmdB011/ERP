"use client";

import { Fragment, useState } from "react";
import { createPortal } from "react-dom";
import type { GuiaIos, PasoIos } from "@/lib/ui/instalar-app";

const TEXTO_PASO: Record<PasoIos, string> = {
  menu: "Tres puntos",
  compartir: "Compartir",
  agregar: "Agregar a inicio",
};

// Barra fija abajo, solo en iPhone y iPad: qué tocar para dejar el ERP como acceso directo en la pantalla de inicio.
// Con el celular acostado va en un solo renglón, para no tapar la pantalla.
// Va en <body> con un portal: dentro del panel del estilo "Vidrio" (backdrop-filter) no quedaría fija a la pantalla.
export default function BarraIos({ guia }: { guia: GuiaIos }) {
  return createPortal(
    <div
      data-barra-instalar
      role="region"
      aria-label="Crear acceso directo"
      className="fixed inset-x-0 bottom-0 z-40 mx-auto max-w-md rounded-t-2xl border border-b-0 border-slate-200 bg-white px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 text-slate-800 shadow-2xl print:hidden [@media(max-height:480px)]:flex [@media(max-height:480px)]:max-w-2xl [@media(max-height:480px)]:items-center [@media(max-height:480px)]:gap-6"
    >
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/icon-192.png" alt="" width={44} height={44} className="size-11 shrink-0 rounded-xl" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900">Crea tu acceso directo</p>
          <p className="text-xs leading-relaxed text-slate-600">
            {guia.lugar === "dentro-de-app"
              ? "Desde aquí no se puede. Abre esta página en Safari."
              : "Queda en tu inicio, como una app."}
          </p>
        </div>
      </div>

      {guia.lugar === "dentro-de-app" ? <CopiarDireccion /> : <Pasos guia={guia} />}
    </div>,
    document.body
  );
}

function Pasos({ guia }: { guia: GuiaIos }) {
  return (
    <>
      <ol className="mt-3 flex items-start [@media(max-height:480px)]:mt-0 [@media(max-height:480px)]:flex-1 justify-between gap-1">
        {guia.pasos.map((paso, i) => (
          <Fragment key={paso}>
            {i > 0 && (
              <li aria-hidden="true" className="mt-3 text-slate-400">
                ›
              </li>
            )}
            <li className="flex flex-1 flex-col items-center gap-1 text-center text-xs font-medium leading-tight">
              <span className="inline-flex size-11 items-center justify-center rounded-xl bg-brand-100 text-brand-900">
                <IconoPaso paso={paso} />
              </span>
              {TEXTO_PASO[paso]}
            </li>
          </Fragment>
        ))}
      </ol>
      <p className="mt-2 text-center text-xs leading-relaxed text-slate-600 [@media(max-height:480px)]:hidden">
        {guia.pasos[0] === "menu"
          ? "¿Ya ves Compartir? Empieza ahí. Si no sale Agregar a inicio, toca Ver más."
          : "Si no sale Agregar a inicio, desliza la lista."}
      </p>
    </>
  );
}

// Dentro de WhatsApp, Facebook…: se copia la dirección para pegarla en Safari.
function CopiarDireccion() {
  const [estado, setEstado] = useState<"listo" | "copiada" | "fallo">("listo");
  const direccion = `${window.location.origin}/instalar`;

  async function copiar() {
    try {
      await navigator.clipboard.writeText(direccion);
      setEstado("copiada");
    } catch {
      setEstado("fallo");
    }
  }

  return (
    <div className="mt-3 [@media(max-height:480px)]:mt-0 [@media(max-height:480px)]:flex-1">
      <button
        type="button"
        onClick={copiar}
        className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-on-brand shadow-sm transition-colors hover:bg-brand-400"
      >
        {estado === "copiada" ? "Dirección copiada" : "Copiar dirección"}
      </button>
      <p role="status" className="mt-2 text-center text-xs leading-relaxed text-slate-600 empty:hidden">
        {estado === "copiada" && "Ahora abre Safari y pégala arriba, donde va la dirección."}
        {estado === "fallo" && (
          <>
            No se pudo copiar. Escríbela en Safari: <span className="select-all break-all font-medium">{direccion}</span>
          </>
        )}
      </p>
    </div>
  );
}

// Los mismos dibujos que usa el iPhone, para reconocerlos en la pantalla.
function IconoPaso({ paso }: { paso: PasoIos }) {
  const trazo = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <svg viewBox="0 0 24 24" className="size-6" aria-hidden="true" {...trazo}>
      {paso === "menu" && (
        <g fill="currentColor" stroke="none">
          <circle cx="5" cy="12" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="19" cy="12" r="2" />
        </g>
      )}
      {paso === "compartir" && <path d="M12 15V3m0 0L8 7m4-4 4 4M8 10H6v11h12V10h-2" />}
      {paso === "agregar" && (
        <>
          <rect x="4" y="4" width="16" height="16" rx="4" />
          <path d="M12 8.5v7M8.5 12h7" />
        </>
      )}
    </svg>
  );
}
