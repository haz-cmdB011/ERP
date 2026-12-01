"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePresencia } from "@/lib/ui/use-presencia";

// Opciones del menú "Más": lo secundario de una pantalla o de una fila, para que a la vista
// quede solo la acción principal. Una opción es un enlace (`href`) o una acción (`alHacer`).
export type OpcionMenuMas =
  | { etiqueta: string; href: string; target?: "_blank"; peligro?: boolean; deshabilitada?: boolean }
  | { etiqueta: string; alHacer: () => void; peligro?: boolean; deshabilitada?: boolean };

// El panel se posiciona con `fixed` para que no lo recorte una tabla con desplazamiento
// (las últimas filas, si no, lo dejarían escondido). Va en un portal al <body>: dentro de un
// ancestro con `backdrop-blur`, `transform` o `filter` (la barra sticky de acciones) el `fixed`
// se mide contra ese ancestro y el panel salía corrido, lejos del botón. Se cierra al elegir,
// tocar fuera, con Esc o al mover la pantalla.
export default function MenuMas({
  opciones,
  etiqueta = "Más",
  etiquetaAccesible,
  compacto = false,
}: {
  opciones: OpcionMenuMas[];
  etiqueta?: string;
  // Para lectores de pantalla cuando varias filas repiten el botón ("Más acciones del mueble 3").
  etiquetaAccesible?: string;
  compacto?: boolean;
}) {
  const [abierto, setAbierto] = useState(false);
  const { montado, saliendo } = usePresencia(abierto, 150);
  const [posicion, setPosicion] = useState<{ top: number; right?: number; left?: number } | null>(null);
  const botonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!abierto) return;
    const cerrar = () => setAbierto(false);
    const fuera = (e: MouseEvent | TouchEvent) => {
      const destino = e.target as Node;
      if (panelRef.current?.contains(destino) || botonRef.current?.contains(destino)) return;
      setAbierto(false);
    };
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAbierto(false);
        botonRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", fuera);
    document.addEventListener("touchstart", fuera);
    document.addEventListener("keydown", tecla);
    window.addEventListener("scroll", cerrar, true);
    window.addEventListener("resize", cerrar);
    return () => {
      document.removeEventListener("mousedown", fuera);
      document.removeEventListener("touchstart", fuera);
      document.removeEventListener("keydown", tecla);
      window.removeEventListener("scroll", cerrar, true);
      window.removeEventListener("resize", cerrar);
    };
  }, [abierto]);

  function alternar(e: React.MouseEvent) {
    // En las filas clicables, abrir el menú no debe abrir la fila.
    e.stopPropagation();
    if (abierto) {
      setAbierto(false);
      return;
    }
    const caja = botonRef.current?.getBoundingClientRect();
    // clientWidth (sin la barra de desplazamiento): `left`/`right` de un `fixed` se miden desde ahí.
    // Botón cerca del borde derecho: el panel se alinea por la derecha del botón. Si no (en celular,
    // junto a "Agregar al carrito"), se alinea por la izquierda y crece hacia la derecha: alinearlo por
    // la derecha lo dejaba cortado o pegado al borde izquierdo.
    if (caja) {
      const ancho = document.documentElement.clientWidth;
      const top = caja.bottom + 4;
      setPosicion(
        caja.right >= 216
          ? { top, right: ancho - caja.right }
          : { top, left: Math.min(Math.max(8, caja.left), ancho - 200) }
      );
    }
    setAbierto(true);
  }

  const claseOpcion = (peligro?: boolean, deshabilitada?: boolean) =>
    `block w-full px-3 py-2.5 text-left text-sm font-medium transition-colors ${
      deshabilitada
        ? "cursor-not-allowed text-slate-300"
        : peligro
          ? "text-rose-700 hover:bg-rose-50"
          : "text-slate-700 hover:bg-brand-50"
    }`;

  return (
    <>
      <button
        ref={botonRef}
        type="button"
        onClick={alternar}
        aria-haspopup="menu"
        aria-expanded={abierto}
        aria-label={etiquetaAccesible}
        className={`inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white font-medium text-slate-700 transition-colors hover:bg-brand-50 ${
          compacto ? "min-h-9 px-2 text-xs pointer-coarse:min-h-11 sm:px-2.5" : "min-h-10 px-3 text-sm"
        }`}
      >
        {etiqueta}
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`h-3.5 w-3.5 ${compacto ? "hidden sm:block" : ""}`}
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {montado &&
        posicion &&
        createPortal(
          <div
            ref={panelRef}
            role="menu"
            data-saliendo={saliendo || undefined}
            style={{
              position: "fixed",
              top: posicion.top,
              right: posicion.right,
              left: posicion.left,
              // Alineado por la izquierda, que no llegue al borde derecho de la pantalla.
              maxWidth: posicion.left === undefined ? undefined : `calc(100vw - ${posicion.left + 8}px)`,
            }}
            className="anim-menu z-50 min-w-48 max-w-[calc(100vw-1rem)] overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            {opciones.map((o) =>
              "href" in o ? (
                o.deshabilitada ? (
                  <span key={o.etiqueta} role="menuitem" aria-disabled="true" className={claseOpcion(o.peligro, true)}>
                    {o.etiqueta}
                  </span>
                ) : (
                  <Link
                    key={o.etiqueta}
                    href={o.href}
                    target={o.target}
                    rel={o.target ? "noopener noreferrer" : undefined}
                    role="menuitem"
                    prefetch={false}
                    onClick={() => setAbierto(false)}
                    className={claseOpcion(o.peligro)}
                  >
                    {o.etiqueta}
                  </Link>
                )
              ) : (
                <button
                  key={o.etiqueta}
                  type="button"
                  role="menuitem"
                  disabled={o.deshabilitada}
                  onClick={() => {
                    setAbierto(false);
                    o.alHacer();
                  }}
                  className={claseOpcion(o.peligro, o.deshabilitada)}
                >
                  {o.etiqueta}
                </button>
              )
            )}
          </div>,
          document.body
        )}
    </>
  );
}
