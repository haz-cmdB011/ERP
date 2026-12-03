import { describe, expect, it } from "vitest";
import { ANCHO_MAXIMO, ANCHO_MINIMO, anchosAjustados, type MedirTexto } from "./anchos-columnas";

// 10 px por carácter: fácil de calcular a mano.
const medir: MedirTexto = (texto) => texto.length * 10;

const hoja = (cambios: Partial<Parameters<typeof anchosAjustados>[0]> = {}) => ({
  anchos: [30, 30, 200],
  filas: [] as string[][],
  estilos: {},
  combinadas: [],
  ...cambios,
});

describe("anchosAjustados", () => {
  it("ensancha la columna al texto más largo y respeta el ancho del archivo si es mayor", () => {
    const r = anchosAjustados(hoja({ filas: [["ITEM", "COMPONENTE", "x"], ["1", "MO", "y"]] }), medir);
    // ITEM: 40 + 16 de relleno; COMPONENTE: 100 + 16; la tercera ya medía 200.
    expect(r).toEqual([56, 116, 200]);
  });

  it("no pasa del tope: lo que sobra se acomoda en varias líneas", () => {
    const r = anchosAjustados(hoja({ filas: [["", "", "x".repeat(100)]] }), medir);
    expect(r[2]).toBe(ANCHO_MAXIMO);
  });

  it("una celda combinada a lo ancho no ensancha su columna", () => {
    const r = anchosAjustados(
      hoja({
        filas: [["TÍTULO MUY LARGO DEL PEDIDO"]],
        combinadas: [{ fila: 1, columna: 1, filas: 1, columnas: 3 }],
      }),
      medir
    );
    expect(r[0]).toBe(ANCHO_MINIMO);
  });

  it("con saltos de línea manda el renglón más largo", () => {
    const r = anchosAjustados(hoja({ filas: [["CANTIDAD\nX MUEBLE"]] }), medir);
    expect(r[0]).toBe(96);
  });

  it("una columna oculta sin texto queda angosta; con texto, del ancho de su texto", () => {
    const r = anchosAjustados(
      hoja({ anchos: [200, 200, 200], filas: [["", "ABC"]], columnasOcultas: [1, 2] }),
      medir
    );
    expect(r.slice(0, 2)).toEqual([24, 46]);
  });

  it("una corrección más larga también ensancha la columna", () => {
    const r = anchosAjustados(hoja({ filas: [["1"]] }), medir, new Map([["1:1", "DESCRIPCIÓN LARGA"]]));
    expect(r[0]).toBe(186);
  });
});
