"use client";

import { useState, type ReactNode } from "react";

// "Ver más" de las O.T. con pendientes: las filas se abren arriba y el botón baja al final de la lista
// (con <details> el botón se quedaba arriba de lo desplegado). "Ver menos" las vuelve a plegar.
export default function VerMasOts({ children }: { children: ReactNode }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      {abierto && <ul className="divide-y divide-slate-100 border-b border-slate-100">{children}</ul>}
      <button
        type="button"
        aria-expanded={abierto}
        onClick={() => setAbierto((a) => !a)}
        className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-1.5 px-5 py-3 text-sm text-slate-500 transition-colors hover:text-slate-900 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600"
      >
        {abierto ? "Ver menos" : "Ver más"}
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`h-4 w-4 transition-transform motion-reduce:transition-none ${abierto ? "rotate-180" : ""}`}
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
    </>
  );
}
