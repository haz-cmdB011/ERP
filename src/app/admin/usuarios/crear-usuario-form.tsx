"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  AREAS_VALIDAS,
  AREA_LABELS,
  ROLES_VALIDOS,
  ROL_LABELS,
  requiereArea,
  requiereContratista,
  type RolValido,
  type AreaValida,
  type AreaMaquila,
} from "@/lib/auth/roles";
import AreasMaquilaSelector from "./areas-maquila-selector";
import LineaSelector from "./linea-selector";
import type { Linea } from "@/lib/produccion/procesos";
import { ERROR_GENERICO, fetchJson } from "@/lib/http/fetch-json";
import { avisar } from "@/components/avisos";

export default function CrearUsuarioForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rol, setRol] = useState<RolValido>("usuario");
  const [area, setArea] = useState<AreaValida>("planeacion");
  // Nombre del usuario; en el maquilador es también su nombre de contratista
  // (el que se imprime en sus recibos).
  const [nombre, setNombre] = useState("");
  const [areasMaquila, setAreasMaquila] = useState<AreaMaquila[]>(["acabados"]);
  // Solo en Producción: Madera o Metal (sin elegir no se crea).
  const [lineaProduccion, setLineaProduccion] = useState<Linea | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);

  const mostrarArea = requiereArea(rol);
  const mostrarContratista = requiereContratista(rol);
  const mostrarLinea = mostrarArea && area === "produccion";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setMensaje(null);

    const r = await fetchJson<{ email?: string }>("/api/admin/usuarios/crear", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password,
        rol,
        area: mostrarArea ? area : null,
        nombre,
        areasMaquila: mostrarContratista ? areasMaquila : null,
        lineaProduccion: mostrarLinea ? lineaProduccion : null,
      }),
    });

    setEnviando(false);
    if (!r.ok) {
      setMensaje({ tipo: "error", texto: r.error ?? ERROR_GENERICO });
      return;
    }
    avisar(`Usuario ${r.data.email} creado.`);
    setEmail("");
    setPassword("");
    setNombre("");
    setAreasMaquila(["acabados"]);
    setLineaProduccion(null);
    router.refresh();
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-4 rounded-xl border border-slate-200 border-t-4 border-t-brand-500 bg-white p-5"
    >
      <h2 className="text-lg font-bold text-slate-900">Crear nuevo usuario</h2>
      <p className="text-sm text-slate-600">
        Se crea directamente con email y contraseña — no se envía ningún
        correo. Los links de Supabase quedan reservados solo para que el
        usuario restablezca su contraseña por su cuenta.
      </p>
      <input
        required
        placeholder={mostrarContratista ? "Nombre del contratista" : "Nombre completo"}
        value={nombre}
        onChange={(e) => setNombre(e.target.value)}
        className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
      />
      <input
        type="email"
        required
        placeholder="correo@empresa.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
      />
      <input
        type="password"
        required
        minLength={8}
        placeholder="Contraseña inicial (mín. 8 caracteres)"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
      />
      <div className="flex gap-3">
        <select
          value={rol}
          onChange={(e) => setRol(e.target.value as RolValido)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
        >
          {ROLES_VALIDOS.map((r) => (
            <option key={r} value={r}>
              {ROL_LABELS[r]}
            </option>
          ))}
        </select>
        {mostrarArea && (
          <select
            value={area}
            onChange={(e) => setArea(e.target.value as AreaValida)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
          >
            {AREAS_VALIDAS.map((a) => (
              <option key={a} value={a}>
                {AREA_LABELS[a]}
              </option>
            ))}
          </select>
        )}
      </div>
      {mostrarLinea && (
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-700">Línea de Producción</span>
          <LineaSelector valor={lineaProduccion} onChange={setLineaProduccion} />
          <p className="text-xs text-gray-500">
            Solo verá los procesos, equipos y rutas de su línea. El de Metal ve además si Madera ya terminó.
          </p>
        </div>
      )}
      {mostrarContratista && (
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-700">Área de maquila</span>
          <AreasMaquilaSelector valor={areasMaquila} onChange={setAreasMaquila} />
          <p className="text-xs text-gray-500">
            El maquilador solo entra a Estimaciones y solo genera recibos de su área (normalmente
            una; marca varias solo como excepción). Captura sus recibos con su nombre como contratista y ve
            su estado (pendiente, revisado o pagado). No ve el precio sugerido ni el resto del ERP.
          </p>
        </div>
      )}
      <button
        type="submit"
        disabled={enviando || (mostrarContratista && areasMaquila.length === 0) || (mostrarLinea && !lineaProduccion)}
        title={mostrarLinea && !lineaProduccion ? "Elige si es de Madera o de Metal" : undefined}
        className="min-h-11 w-fit rounded-lg bg-brand-500 px-6 text-base font-semibold text-on-brand transition-colors hover:bg-brand-400 disabled:opacity-50"
      >
        {enviando ? "Creando..." : "Crear usuario"}
      </button>
      {mensaje && (
        <p className={mensaje.tipo === "ok" ? "text-sm text-green-700" : "text-sm text-red-600"}>
          {mensaje.texto}
        </p>
      )}
    </form>
  );
}
