"use client";

import { LINEAS, LINEA_LABELS, type Linea } from "@/lib/produccion/procesos";

// Línea de Producción de un administrador o trabajador de Producción: Madera o Metal. Con ella
// solo ve los procesos, equipos y rutas de su línea.
export default function LineaSelector({
  valor,
  onChange,
  disabled = false,
}: {
  valor: Linea | null;
  onChange: (linea: Linea) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Línea de Producción">
      {LINEAS.map((l) => {
        const activo = valor === l;
        return (
          <label
            key={l}
            className={`inline-flex min-h-11 cursor-pointer items-center gap-1 rounded border px-3 py-1 text-xs sm:min-h-0 ${
              activo
                ? "border-brand-600 bg-brand-500 text-on-brand"
                : "border-gray-300 text-gray-600 hover:border-gray-500"
            } ${disabled ? "cursor-not-allowed opacity-50" : ""}`}
          >
            <input
              type="radio"
              className="sr-only"
              checked={activo}
              disabled={disabled}
              onChange={() => onChange(l)}
            />
            {LINEA_LABELS[l]}
          </label>
        );
      })}
    </div>
  );
}
