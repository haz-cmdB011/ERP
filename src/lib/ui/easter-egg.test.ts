import { describe, expect, it } from "vitest";
import {
  claveDelDia,
  debeSalir,
  estadoDeHoy,
  HORA_FIN,
  HORA_INICIO,
  INACTIVIDAD_MS,
  objetivoDelDia,
  rutaPermitida,
} from "./easter-egg";

const dia = new Date(2026, 11, 2, 10, 0, 0);

describe("easter egg", () => {
  it("el momento al azar cae dentro de la ventana del día", () => {
    for (const azar of [0, 0.3, 0.999, 1, 5, -1]) {
      const h = new Date(objetivoDelDia(dia, azar)).getHours();
      expect(h).toBeGreaterThanOrEqual(HORA_INICIO);
      expect(h).toBeLessThan(HORA_FIN);
    }
  });

  it("conserva lo guardado de hoy y sortea de nuevo si es de otro día o está dañado", () => {
    const hoy = estadoDeHoy(null, dia, 0.5);
    expect(estadoDeHoy({ ...hoy, mostrado: true }, dia, 0.9)).toEqual({ ...hoy, mostrado: true });
    expect(estadoDeHoy({ dia: "2020-01-01", objetivo: 1, mostrado: true }, dia, 0.5)).toEqual(hoy);
    expect(estadoDeHoy("basura", dia, 0.5)).toEqual(hoy);
    expect(claveDelDia(dia)).toBe("2026-12-02");
  });

  it("sale solo si ya llegó su momento, hay actividad reciente y la pestaña se ve", () => {
    const estado = { dia: "2026-12-02", objetivo: 1000, mostrado: false };
    expect(debeSalir(estado, 999, 999, true)).toBe(false);
    expect(debeSalir(estado, 1000, 1000, true)).toBe(true);
    expect(debeSalir(estado, 1000 + INACTIVIDAD_MS + 1, 1000, true)).toBe(false);
    expect(debeSalir(estado, 1000, 1000, false)).toBe(false);
    expect(debeSalir({ ...estado, mostrado: true }, 1000, 1000, true)).toBe(false);
  });

  it("no sale en acceso, registro ni fichas de QR", () => {
    expect(rutaPermitida("/login")).toBe(false);
    expect(rutaPermitida("/q/abc")).toBe(false);
    expect(rutaPermitida("/calidad")).toBe(true);
  });
});
