// Líneas Madera y Metal (migración lineas_madera_metal): el catálogo de procesos, la ruta en dos
// carriles y lo que ve cada usuario.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AsignacionResumen } from "./asignaciones";
import {
  avancePaso,
  encuadreMueble,
  estadoLinea,
  filtrarFlujoPorLinea,
  llevaLinea,
  opcionesDePasos,
  type MuebleFlujo,
} from "./flujo-mueble";
import {
  catalogoProcesos,
  clavesActivas,
  lineaDeProceso,
  lineasVisibles,
  materialEsDeLinea,
  nombreProceso,
  procesoVisible,
  procesosDeLineas,
  usarCatalogo,
  type ProcesoCatalogo,
} from "./procesos";
import {
  aplicaDeMueble,
  indiceAnteriorEnLinea,
  pasosDeLinea,
  rutaSugerida,
  ultimosPorLinea,
  unirLinea,
  type PasoRuta,
} from "./ruta";

const metal = (clave: string, nombre: string, orden: number, activo = true): ProcesoCatalogo => ({
  clave,
  nombre,
  linea: "metal",
  orden,
  activo,
  es_base: false,
});

beforeEach(() => {
  usarCatalogo([metal("soldadura", "Soldadura", 2), metal("corte", "Corte", 1), metal("pulido", "Pulido", 3, false)]);
});

afterEach(() => {
  usarCatalogo(null);
});

const pasos = (...procesos: string[]): PasoRuta[] => procesos.map((proceso, i) => ({ id: `p${i}`, proceso }));

let n = 0;
const asig = (proceso: string, cantidad: number, entregado: number, paso_id: string | null = null) =>
  ({
    id: `a${++n}`,
    proceso,
    cantidad,
    entregado,
    verificado: entregado,
    cancelada_en: null,
    informe_rechazo_id: null,
    paso_id,
    adelantada: false,
    estado: entregado >= cantidad ? "entregada" : entregado > 0 ? "parcial" : "en_proceso",
  }) as AsignacionResumen;

const mueble = (ruta: PasoRuta[], asignaciones: AsignacionResumen[] = []): MuebleFlujo => ({
  id: "m",
  item_code: 1,
  modelo: "MESA",
  unidad: "PZA",
  cantidad: 10,
  aplica: { armado: true, barniz: true, electrificacion: false, superficie_solida: false, material: "HIBRIDO" },
  ruta,
  versionRuta: 1,
  asignaciones,
});

describe("catálogo de procesos", () => {
  it("siempre trae los 4 de base y ordena Madera antes que Metal", () => {
    expect(catalogoProcesos().map((p) => p.clave)).toEqual([
      "armado",
      "superficie_solida",
      "barniz",
      "electrificacion",
      "corte",
      "soldadura",
      "pulido",
    ]);
  });

  it("sin catálogo quedan los de base y un proceso desconocido se nombra con su clave", () => {
    usarCatalogo(null);
    expect(clavesActivas()).toEqual(["armado", "superficie_solida", "barniz", "electrificacion"]);
    expect(nombreProceso("soldadura")).toBe("soldadura");
    expect(lineaDeProceso("soldadura")).toBe("madera");
  });

  it("los desactivados no se ofrecen salvo que se pidan", () => {
    expect(procesosDeLineas(["metal"]).map((p) => p.clave)).toEqual(["corte", "soldadura"]);
    expect(procesosDeLineas(["metal"], { incluirInactivos: true }).map((p) => p.clave)).toContain("pulido");
  });

  it("cada usuario ve su línea; sin línea (desarrollador) las dos", () => {
    expect(lineasVisibles("metal")).toEqual(["metal"]);
    expect(lineasVisibles(null)).toEqual(["madera", "metal"]);
    expect(procesoVisible("barniz", "metal")).toBe(false);
    expect(procesoVisible("corte", "metal")).toBe(true);
    expect(procesoVisible("corte", null)).toBe(true);
  });

  it("por material: Metal ve METAL e HÍBRIDO; Madera todo menos solo METAL", () => {
    expect(materialEsDeLinea("METAL", "metal")).toBe(true);
    expect(materialEsDeLinea("hibrido", "metal")).toBe(true);
    expect(materialEsDeLinea("MADERA", "metal")).toBe(false);
    expect(materialEsDeLinea("METAL", "madera")).toBe(false);
    expect(materialEsDeLinea(null, "madera")).toBe(true);
    expect(materialEsDeLinea("METAL", null)).toBe(true);
  });
});

describe("ruta sugerida con Metal", () => {
  const procesos = (material: string | null) =>
    rutaSugerida(aplicaDeMueble("MESA", [], material)).map((p) => p.proceso);

  it("Madera: como siempre", () => {
    expect(procesos("MADERA")).toEqual(["armado", "barniz"]);
  });

  it("Híbrido: Madera y después los activos de Metal en su orden", () => {
    expect(procesos("HIBRIDO")).toEqual(["armado", "barniz", "corte", "soldadura"]);
  });

  it("solo Metal: sin pasos de Madera; si aún no hay procesos de Metal, la de Madera", () => {
    expect(procesos("METAL")).toEqual(["corte", "soldadura"]);
    usarCatalogo(null);
    expect(procesos("METAL")).toEqual(["armado", "barniz"]);
  });
});

describe("carriles de la ruta", () => {
  const ruta = pasos("armado", "corte", "barniz", "soldadura");

  it("el paso anterior es el de la misma línea", () => {
    expect(indiceAnteriorEnLinea(ruta, 1)).toBe(-1); // Corte: primero de Metal
    expect(indiceAnteriorEnLinea(ruta, 2)).toBe(0); // Barniz va detrás de Armado
    expect(indiceAnteriorEnLinea(ruta, 3)).toBe(1); // Soldadura detrás de Corte
  });

  it("el último de cada línea y unir lo editado de una línea con la otra", () => {
    expect(ultimosPorLinea(ruta)).toEqual([2, 3]);
    expect(pasosDeLinea(ruta, "metal").map((p) => p.proceso)).toEqual(["corte", "soldadura"]);
    const unida = unirLinea(ruta, "metal", pasos("soldadura"));
    expect(unida.map((p) => p.proceso)).toEqual(["armado", "barniz", "soldadura"]);
  });

  it("Metal no espera a Madera: su primer paso está listo aunque Armado no empiece", () => {
    const m = mueble(ruta);
    expect(avancePaso(m, 1)).toMatchObject({ disponible: 10, listo: 10 });
    expect(opcionesDePasos(m)[1].anterior).toBeNull();
    // Barniz sí espera a Armado.
    expect(avancePaso(m, 2)).toMatchObject({ disponible: 10, listo: 0 });
    expect(opcionesDePasos(m)[3].anterior).toBe("Corte");
  });

  it("el mueble está completo cuando terminan las dos líneas", () => {
    const m = mueble(ruta, [
      asig("armado", 10, 10, "p0"),
      asig("barniz", 10, 10, "p2"),
      asig("corte", 10, 10, "p1"),
      asig("soldadura", 10, 4, "p3"),
    ]);
    expect(encuadreMueble(m).completos).toBe(4);
    expect(estadoLinea(m, "madera")).toBe("terminado");
    expect(estadoLinea(m, "metal")).toBe("en_proceso");
  });
});

describe("lo que ve cada línea", () => {
  const ruta = pasos("armado", "barniz", "corte");
  const m = mueble(ruta, [asig("armado", 10, 10, "p0"), asig("barniz", 10, 10, "p1"), asig("corte", 5, 0, "p2")]);

  it("Metal: solo sus pasos y asignaciones, y cómo va Madera", () => {
    const visto = filtrarFlujoPorLinea(m, "metal");
    expect(visto.ruta.map((p) => p.proceso)).toEqual(["corte"]);
    expect(visto.asignaciones.map((a) => a.proceso)).toEqual(["corte"]);
    expect(visto.otraLinea).toEqual({ linea: "madera", estado: "terminado", entregado: 10 });
  });

  it("Madera: solo lo suyo, sin nada de Metal", () => {
    const visto = filtrarFlujoPorLinea(m, "madera");
    expect(visto.ruta.map((p) => p.proceso)).toEqual(["armado", "barniz"]);
    expect(visto.asignaciones.every((a) => a.proceso !== "corte")).toBe(true);
    expect(visto.otraLinea).toBeNull();
  });

  it("el desarrollador lo ve todo; un mueble sin pasos de la línea no le toca", () => {
    expect(filtrarFlujoPorLinea(m, null)).toBe(m);
    const soloMadera = mueble(pasos("armado", "barniz"));
    expect(llevaLinea(soloMadera, "metal")).toBe(false);
    expect(llevaLinea(soloMadera, "madera")).toBe(true);
    expect(filtrarFlujoPorLinea(soloMadera, "metal").otraLinea?.estado).toBe("sin_asignar");
  });
});
