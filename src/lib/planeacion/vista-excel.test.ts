import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { parsePlaneacionLibro } from "./parser";
import { construirVistaArchivo, referenciaCelda, type MarcaCelda } from "./vista-excel";

const ENCABEZADOS = [
  "ITEM", "COMPONENTE", "TIPO", "MODELO", "DESCRIPCION", "CANTIDAD X MUEBLE", "UNIDAD", "CANTIDAD TOTAL",
];

async function libro(armar: (ws: ExcelJS.Worksheet) => void): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("PEDIDO");
  ws.getCell("A1").value = "No. PEDIDO";
  ws.getCell("B1").value = "107-26";
  ws.getCell("A2").value = "PROYECTO:";
  ws.getCell("B2").value = "PRUEBA";
  ws.getCell("A3").value = "CLIENTE:";
  ws.getCell("B3").value = "CLIENTE";
  armar(ws);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function vistaDe(buf: Buffer) {
  const resultado = await parsePlaneacionLibro(buf);
  return construirVistaArchivo(resultado.workbook, resultado.hojas);
}

const celdas = (marcas: MarcaCelda[]) => marcas.map((m) => `${m.nivel} ${referenciaCelda(m.fila, m.columna)}`);

describe("construirVistaArchivo", () => {
  it("un archivo que se carga trae la hoja completa y marca cada aviso en su celda", async () => {
    const buf = await libro((ws) => {
      ws.getRow(5).values = ENCABEZADOS;
      ws.getRow(5).font = { bold: true };
      ws.getRow(6).values = [1, "MO", "MADERA", "SAL-01", "SOFA", 1, "PZA", 2];
      ws.getRow(7).values = [2, "MO", "MADERA", "", "MESA", 1, "PZA", "dos"];
      // ITEM con letra O en vez de cero: se lee como 1 (otro mueble 1), y se avisa.
      ws.getRow(8).values = ["1,O1", "FU", "METAL", "SAL-01", "PATA", "x", "PZA", 4];
      // ITEM que no es número: la fila no se carga.
      ws.getRow(9).values = ["A3", "FU", "METAL", "SAL-01", "TORNILLO", 1, "PZA", 4];
      ws.getCell("I6").value = { formula: "1/0", result: { error: "#DIV/0!" } } as ExcelJS.CellValue;
    });

    const vista = await vistaDe(buf);
    expect(vista.hojas).toHaveLength(1);
    const [hoja] = vista.hojas;
    expect(hoja.nombre).toBe("PEDIDO");
    expect(hoja.filaEncabezado).toBe(5);
    expect(hoja.filas).toHaveLength(9);
    expect(hoja.filas[5].slice(0, 5)).toEqual(["1", "MO", "MADERA", "SAL-01", "SOFA"]);
    expect(hoja.filas[5][8]).toBe("#DIV/0!");
    expect(hoja.estilos["5:1"]).toEqual({ negrita: true });
    expect(hoja.anchos).toHaveLength(9);

    expect(celdas(hoja.marcas)).toEqual([
      "aviso I6",
      "aviso D7",
      "aviso H7",
      "aviso A8",
      "aviso A8",
      "aviso F8",
      "aviso A9",
    ]);
    const mensaje = (ref: string) => hoja.marcas.find((m) => referenciaCelda(m.fila, m.columna) === ref)?.mensaje;
    expect(mensaje("I6")).toMatch(/#DIV\/0!/);
    expect(mensaje("D7")).toMatch(/sin MODELO/);
    expect(mensaje("H7")).toMatch(/CANTIDAD TOTAL/);
    const enA8 = hoja.marcas.filter((m) => m.fila === 8 && m.columna === 1).map((m) => m.mensaje);
    expect(enA8).toEqual([
      expect.stringMatching(/aparece como mueble en 2 renglones/),
      expect.stringMatching(/se leyó como 1\./),
    ]);
    expect(mensaje("F8")).toMatch(/CANTIDAD X MUEBLE "x"/);
    expect(mensaje("A9")).toMatch(/no se cargó/);
  });

  it("un archivo con errores de formato marca en rojo la columna mal escrita", async () => {
    const buf = await libro((ws) => {
      ws.getRow(5).values = [...ENCABEZADOS.slice(0, 7), "CANTIDAD FINAL", "NOTAS"];
      ws.getRow(6).values = [1, "MO", "MADERA", "SAL-01", "SOFA", 1, "PZA", 2, "revisar"];
    });

    const [hoja] = (await vistaDe(buf)).hojas;
    expect(celdas(hoja.marcas)).toEqual(["error H5", "aviso I5"]);
    expect(hoja.marcas[0].mensaje).toMatch(/Falta la columna "CANTIDAD TOTAL"/);
    expect(hoja.marcas[1].mensaje).toMatch(/"NOTAS" no es del formato/);
  });

  it("los errores sin celda quedan como generales (fila 0)", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("PEDIDO");
    ws.getRow(2).values = ENCABEZADOS;
    ws.getRow(3).values = [1, "MO", "MADERA", "SAL-01", "SOFA", 1, "PZA", 2];
    const [hoja] = (await vistaDe(Buffer.from(await wb.xlsx.writeBuffer()))).hojas;
    const generales = hoja.marcas.filter((m) => m.fila === 0);
    expect(generales.length).toBeGreaterThan(0);
    expect(generales.every((m) => m.nivel === "error" && m.columna === null)).toBe(true);
  });

  it("respeta las celdas combinadas: el texto va solo en la principal", async () => {
    const buf = await libro((ws) => {
      ws.getCell("D1").value = "PEDIDO DE MANUFACTURA";
      ws.mergeCells("D1:F2");
      ws.getRow(5).values = ENCABEZADOS;
      ws.getRow(6).values = [1, "MO", "MADERA", "SAL-01", "SOFA", 1, "PZA", 2];
    });
    const [hoja] = (await vistaDe(buf)).hojas;
    expect(hoja.combinadas).toContainEqual({ fila: 1, columna: 4, filas: 2, columnas: 3 });
    expect(hoja.filas[0][3]).toBe("PEDIDO DE MANUFACTURA");
    expect(hoja.filas[0][4] ?? "").toBe("");
    expect(hoja.marcas).toEqual([]);
  });
});
