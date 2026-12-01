"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

// Texto libre con sugerencias (Material y Unidad del despiece). Reemplaza al `<datalist>` nativo:
// su lista la dibuja el navegador fuera de la página, no se puede acomodar con CSS y salía corrida
// del campo. Aquí el panel va en un portal al <body> con `fixed` (como MenuMas), pegado al campo.
// Con el campo vacío o con una sugerencia ya elegida muestra todas; al escribir, las que contienen
// el texto. Se cierra al elegir, con Esc, al tocar fuera o al mover la pantalla.
export default function CampoSugerencias({
  value,
  onChange,
  sugerencias,
  className,
  readOnly = false,
  maxLength,
}: {
  value: string;
  onChange: (v: string) => void;
  sugerencias: string[];
  className?: string;
  readOnly?: boolean;
  maxLength?: number;
}) {
  const [abierto, setAbierto] = useState(false);
  const [activa, setActiva] = useState(-1);
  const [caja, setCaja] = useState<{ top: number; left: number; width: number } | null>(null);
  const campoRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLUListElement>(null);
  const idLista = useId();

  const texto = value.trim().toLowerCase();
  const exacta = sugerencias.some((s) => s.toLowerCase() === texto);
  const visibles =
    texto === "" || exacta ? sugerencias : sugerencias.filter((s) => s.toLowerCase().includes(texto));

  function abrir() {
    if (readOnly) return;
    const r = campoRef.current?.getBoundingClientRect();
    if (!r) return;
    // clientWidth (sin la barra de desplazamiento): `left` de un `fixed` se mide desde ahí.
    const ancho = document.documentElement.clientWidth;
    const width = Math.max(r.width, 160);
    setCaja({ top: r.bottom + 4, left: Math.min(Math.max(8, r.left), ancho - width - 8), width });
    setActiva(-1);
    setAbierto(true);
  }

  useEffect(() => {
    if (!abierto) return;
    // Desplazar la propia lista de sugerencias no la cierra.
    const cerrar = (e?: Event) => {
      if (e && panelRef.current?.contains(e.target as Node)) return;
      setAbierto(false);
    };
    const fuera = (e: MouseEvent | TouchEvent) => {
      const destino = e.target as Node;
      if (panelRef.current?.contains(destino) || campoRef.current?.contains(destino)) return;
      setAbierto(false);
    };
    document.addEventListener("mousedown", fuera);
    document.addEventListener("touchstart", fuera);
    window.addEventListener("scroll", cerrar, true);
    window.addEventListener("resize", cerrar);
    return () => {
      document.removeEventListener("mousedown", fuera);
      document.removeEventListener("touchstart", fuera);
      window.removeEventListener("scroll", cerrar, true);
      window.removeEventListener("resize", cerrar);
    };
  }, [abierto]);

  function elegir(s: string) {
    onChange(s);
    setAbierto(false);
  }

  function tecla(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape" && abierto) {
      e.preventDefault();
      setAbierto(false);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!abierto) return abrir();
      if (visibles.length === 0) return;
      const paso = e.key === "ArrowDown" ? 1 : -1;
      const n = visibles.length;
      setActiva((a) => (a === -1 ? (paso === 1 ? 0 : n - 1) : (a + paso + n) % n));
    } else if (e.key === "Enter" && abierto && activa >= 0 && visibles[activa]) {
      // Solo si eligió una con las flechas; Enter sin elegir no manda el formulario por accidente.
      e.preventDefault();
      elegir(visibles[activa]);
    }
  }

  return (
    <>
      <input
        ref={campoRef}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          if (!abierto) abrir();
          setActiva(-1);
        }}
        onFocus={abrir}
        onClick={() => !abierto && abrir()}
        onKeyDown={tecla}
        readOnly={readOnly}
        maxLength={maxLength}
        autoComplete="off"
        role="combobox"
        aria-expanded={abierto && visibles.length > 0}
        aria-controls={idLista}
        aria-autocomplete="list"
        aria-activedescendant={activa >= 0 ? `${idLista}-${activa}` : undefined}
        className={className}
      />
      {abierto &&
        caja &&
        visibles.length > 0 &&
        createPortal(
          <ul
            ref={panelRef}
            id={idLista}
            role="listbox"
            style={{ position: "fixed", top: caja.top, left: caja.left, width: caja.width }}
            className="z-50 max-h-60 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
          >
            {visibles.map((s, i) => (
              <li
                key={s}
                id={`${idLista}-${i}`}
                role="option"
                aria-selected={s === value}
                // mousedown (no click) y sin quitarle el foco al campo.
                onMouseDown={(e) => {
                  e.preventDefault();
                  elegir(s);
                }}
                onMouseEnter={() => setActiva(i)}
                className={`cursor-pointer px-3 py-2 text-sm pointer-coarse:py-3 ${
                  i === activa ? "bg-brand-50 text-slate-900" : "text-slate-700"
                } ${s === value ? "font-medium" : ""}`}
              >
                {s}
              </li>
            ))}
          </ul>,
          document.body
        )}
    </>
  );
}
