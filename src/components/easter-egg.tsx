"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import {
  CLAVE_EASTER_EGG,
  debeSalir,
  estadoDeHoy,
  rutaPermitida,
  type EstadoEasterEgg,
} from "@/lib/ui/easter-egg";

const FRASES = [
  "¡Buen trabajo!",
  "Hoy se arma algo bonito",
  "Calidad en cada pieza",
  "Un cafecito y seguimos",
  "¡Ánimo, equipo!",
];

function leer(): unknown {
  try {
    const crudo = localStorage.getItem(CLAVE_EASTER_EGG);
    return crudo ? JSON.parse(crudo) : null;
  } catch {
    return null;
  }
}

function guardar(estado: EstadoEasterEgg) {
  try {
    localStorage.setItem(CLAVE_EASTER_EGG, JSON.stringify(estado));
  } catch {
    // Sin almacenamiento: simplemente puede volver a salir al recargar.
  }
}

// Una silla con ojos cruza la parte baja de la pantalla una vez al día (momento al azar, solo con la persona
// activa). Tocarla la hace decir una frase y se va. No sale con movimiento reducido ni al imprimir.
export default function EasterEgg() {
  const ruta = usePathname();
  const [frase, setFrase] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [saludo, setSaludo] = useState<string | null>(null);
  const ultimaActividad = useRef(0);

  useEffect(() => {
    if (!rutaPermitida(ruta)) return;
    ultimaActividad.current = Date.now();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let estado = estadoDeHoy(leer(), new Date(), Math.random());
    guardar(estado);

    const alActuar = () => {
      ultimaActividad.current = Date.now();
    };
    const eventos = ["pointerdown", "pointermove", "keydown", "scroll", "touchstart"] as const;
    for (const e of eventos) window.addEventListener(e, alActuar, { passive: true });

    const revisar = () => {
      // Otra pestaña pudo haberlo mostrado ya: se relee antes de decidir.
      estado = estadoDeHoy(leer() ?? estado, new Date(), Math.random());
      if (debeSalir(estado, Date.now(), ultimaActividad.current, document.visibilityState === "visible")) {
        guardar({ ...estado, mostrado: true });
        setFrase(FRASES[Math.floor(Math.random() * FRASES.length)]);
        setVisible(true);
      }
    };
    const id = window.setInterval(revisar, 30_000);

    return () => {
      window.clearInterval(id);
      for (const e of eventos) window.removeEventListener(e, alActuar);
    };
  }, [ruta]);

  if (!visible) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-[55] h-24 overflow-hidden print:hidden"
    >
      <button
        type="button"
        tabIndex={-1}
        onClick={() => setSaludo(frase)}
        onAnimationEnd={() => {
          setVisible(false);
          setSaludo(null);
        }}
        className="easter-egg-camina pointer-events-auto absolute bottom-2 left-0 cursor-pointer select-none"
      >
        {saludo && (
          <span className="absolute -top-9 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-white px-3 py-1 text-xs font-medium text-slate-800 shadow-lg">
            {saludo}
          </span>
        )}
        <svg viewBox="0 0 48 56" width="44" height="52" className="easter-egg-salta" role="img" aria-label="Silla">
          <rect x="10" y="4" width="28" height="22" rx="4" fill="#b8793f" />
          <rect x="6" y="26" width="36" height="7" rx="3" fill="#d49a5c" />
          <rect x="9" y="33" width="5" height="18" rx="2" fill="#8a5a2b" />
          <rect x="34" y="33" width="5" height="18" rx="2" fill="#8a5a2b" />
          <circle cx="19" cy="14" r="3.2" fill="#fff" />
          <circle cx="29" cy="14" r="3.2" fill="#fff" />
          <circle cx="19.8" cy="14.4" r="1.5" fill="#1e293b" />
          <circle cx="29.8" cy="14.4" r="1.5" fill="#1e293b" />
          <path d="M20 20c2.5 2.2 5.5 2.2 8 0" stroke="#1e293b" strokeWidth="1.6" fill="none" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}
