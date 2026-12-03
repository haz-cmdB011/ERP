"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";

// El juego solo se descarga si alguien encuentra el botón.
const PacmanJuego = dynamic(() => import("./pacman-juego"), { ssr: false });

// Botón escondido de "Mi perfil": un puntito casi invisible al final de la página (se nota al acercar el
// puntero). Abre un comecocos en una ventana; Esc o tocar fuera la cierra.
export default function JuegoEscondido() {
  const [abierto, setAbierto] = useState(false);

  useEffect(() => {
    if (!abierto) return;
    const alTeclear = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAbierto(false);
    };
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, [abierto]);

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        aria-label="Sorpresa"
        className="mx-auto h-2 w-2 rounded-full bg-slate-400 opacity-[0.12] transition-opacity hover:opacity-100 focus-visible:opacity-100 print:hidden"
      />
      {abierto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Comecocos"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm print:hidden"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAbierto(false);
          }}
        >
          <div className="relative w-full max-w-[420px] rounded-2xl bg-[#0f172a] p-4 shadow-2xl">
            <button
              type="button"
              onClick={() => setAbierto(false)}
              aria-label="Cerrar"
              className="absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-full text-[#cbd5e1] hover:bg-white/10"
            >
              ✕
            </button>
            <h2 className="mb-3 text-center text-base font-semibold text-[#fde047]">Comecocos</h2>
            <PacmanJuego />
          </div>
        </div>
      )}
    </>
  );
}
