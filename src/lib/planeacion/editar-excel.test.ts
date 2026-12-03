import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { aplicarEdiciones, editarXmlHoja, ErrorEdicion, leerEdiciones } from "./editar-excel";

// PNG de 1×1 píxel.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

async function libro(armar: (wb: ExcelJS.Workbook) => void): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  armar(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function leer(buffer: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  return wb;
}

describe("leerEdiciones", () => {
  it("acepta una lista válida y deja la última corrección de cada celda", () => {
    const r = leerEdiciones([
      { hoja: "PEDIDO", fila: 3, columna: 2, valor: "a" },
      { hoja: "PEDIDO", fila: 3, columna: 2, valor: "b" },
      { hoja: "PEDIDO", fila: 4, columna: 2, valor: "" },
    ]);
    expect(r).toEqual([
      { hoja: "PEDIDO", fila: 3, columna: 2, valor: "b" },
      { hoja: "PEDIDO", fila: 4, columna: 2, valor: "" },
    ]);
  });

  it("rechaza filas, columnas o textos inválidos", () => {
    expect(leerEdiciones([{ hoja: "P", fila: 0, columna: 1, valor: "" }])).toHaveProperty("error");
    expect(leerEdiciones([{ hoja: "P", fila: 1, columna: 1.5, valor: "" }])).toHaveProperty("error");
    expect(leerEdiciones([{ hoja: "", fila: 1, columna: 1, valor: "" }])).toHaveProperty("error");
    expect(leerEdiciones([{ hoja: "P", fila: 1, columna: 1, valor: 3 }])).toHaveProperty("error");
    expect(leerEdiciones([{ hoja: "P", fila: 1, columna: 1, valor: "x".repeat(1001) }])).toHaveProperty("error");
    expect(leerEdiciones("nada")).toHaveProperty("error");
    expect(leerEdiciones(undefined)).toEqual([]);
  });
});

describe("aplicarEdiciones", () => {
  it("cambia texto y números y conserva estilos, combinadas e imágenes", async () => {
    const buf = await libro((wb) => {
      const ws = wb.addWorksheet("PEDIDO");
      ws.getCell("A1").value = "PROYECTO";
      ws.mergeCells("B1:D1");
      ws.getCell("B1").value = "Hotel";
      ws.getCell("A3").value = "ITEM";
      ws.getCell("A4").value = "1";
      ws.getCell("B4").value = "SOFA";
      ws.getCell("B4").font = { bold: true };
      ws.getCell("C4").value = 2;
      const img = wb.addImage({ buffer: PNG as unknown as ExcelJS.Buffer, extension: "png" });
      ws.addImage(img, { tl: { col: 5, row: 3 }, ext: { width: 10, height: 10 } });
    });

    const nuevo = await aplicarEdiciones(buf, [
      { hoja: "PEDIDO", fila: 4, columna: 1, valor: "1" },
      { hoja: "PEDIDO", fila: 4, columna: 2, valor: "SOFÁ <grande> & \"cómodo\"" },
      { hoja: "PEDIDO", fila: 4, columna: 3, valor: "3.5" },
      { hoja: "PEDIDO", fila: 1, columna: 2, valor: "Hotel Centro" },
    ]);

    const wb = await leer(nuevo);
    const ws = wb.getWorksheet("PEDIDO")!;
    expect(ws.getCell("A4").value).toBe(1);
    expect(ws.getCell("B4").value).toBe('SOFÁ <grande> & "cómodo"');
    expect(ws.getCell("B4").font?.bold).toBe(true);
    expect(ws.getCell("C4").value).toBe(3.5);
    expect(ws.getCell("B1").value).toBe("Hotel Centro");
    expect(ws.getCell("C1").isMerged).toBe(true);
    expect(ws.getImages()).toHaveLength(1);
    expect(wb.model.media).toHaveLength(1);
  });

  it("escribe en celdas y filas que no existían, en orden", async () => {
    const buf = await libro((wb) => {
      const ws = wb.addWorksheet("PEDIDO");
      ws.getCell("A2").value = "a";
      ws.getCell("C2").value = "c";
      ws.getCell("A6").value = "z";
    });
    const nuevo = await aplicarEdiciones(buf, [
      { hoja: "PEDIDO", fila: 2, columna: 2, valor: "b" },
      { hoja: "PEDIDO", fila: 2, columna: 5, valor: "e" },
      { hoja: "PEDIDO", fila: 4, columna: 1, valor: "nueva" },
      { hoja: "PEDIDO", fila: 9, columna: 1, valor: "al final" },
    ]);
    const ws = (await leer(nuevo)).getWorksheet("PEDIDO")!;
    expect(ws.getRow(2).values).toEqual([undefined, "a", "b", "c", undefined, "e"]);
    expect(ws.getCell("A4").value).toBe("nueva");
    expect(ws.getCell("A6").value).toBe("z");
    expect(ws.getCell("A9").value).toBe("al final");
  });

  it("vaciar una celda la deja sin valor pero con su formato", async () => {
    const buf = await libro((wb) => {
      const ws = wb.addWorksheet("PEDIDO");
      ws.getCell("B2").value = "quitar";
      ws.getCell("B2").font = { italic: true };
    });
    const ws = (await leer(await aplicarEdiciones(buf, [{ hoja: "PEDIDO", fila: 2, columna: 2, valor: "  " }]))).getWorksheet(
      "PEDIDO"
    )!;
    expect(ws.getCell("B2").value).toBeNull();
    expect(ws.getCell("B2").font?.italic).toBe(true);
  });

  it("una celda con fórmula queda con el valor escrito y el libro se recalcula al abrir", async () => {
    const buf = await libro((wb) => {
      const ws = wb.addWorksheet("PEDIDO");
      ws.getCell("A1").value = 2;
      ws.getCell("B1").value = { formula: "A1*3", result: 6 };
      wb.calcProperties.fullCalcOnLoad = false;
    });
    const nuevo = await aplicarEdiciones(buf, [{ hoja: "PEDIDO", fila: 1, columna: 2, valor: "10" }]);
    const ws = (await leer(nuevo)).getWorksheet("PEDIDO")!;
    expect(ws.getCell("B1").value).toBe(10);
    const zip = await JSZip.loadAsync(nuevo);
    expect(zip.file("xl/calcChain.xml")).toBeNull();
  });

  it("si se corrige la principal de una fórmula compartida, las demás quedan con su valor", () => {
    const xml =
      '<worksheet><sheetData><row r="1"><c r="A1"><f t="shared" ref="A1:A3" si="0">B1*2</f><v>2</v></c></row>' +
      '<row r="2"><c r="A2"><f t="shared" si="0"/><v>4</v></c></row>' +
      '<row r="3"><c r="A3"><f t="shared" si="0"/><v>6</v></c><c r="B3"><f t="shared" ref="B3:B4" si="1">C3</f><v>1</v></c></row>' +
      "</sheetData></worksheet>";
    const nuevo = editarXmlHoja(xml, [{ fila: 1, columna: 1, valor: "9" }]);
    expect(nuevo).toContain('<c r="A1"><v>9</v></c>');
    expect(nuevo).toContain('<c r="A2"><v>4</v></c>');
    expect(nuevo).toContain('<c r="A3"><v>6</v></c>');
    // Otra fórmula compartida no se toca.
    expect(nuevo).toContain('si="1">C3</f>');
  });

  it("respeta el prefijo de espacio de nombres (x:) de algunos generadores", () => {
    const xml = '<x:worksheet><x:sheetData><x:row r="1"><x:c r="A1" s="3"><x:v>1</x:v></x:c></x:row></x:sheetData></x:worksheet>';
    const nuevo = editarXmlHoja(xml, [{ fila: 1, columna: 1, valor: "hola" }]);
    expect(nuevo).toContain('<x:c r="A1" s="3" t="inlineStr"><x:is><x:t xml:space="preserve">hola</x:t></x:is></x:c>');
  });

  it("encuentra hojas con caracteres especiales en el nombre", async () => {
    const buf = await libro((wb) => {
      wb.addWorksheet("Notas");
      wb.addWorksheet("PM & SDC").getCell("A1").value = "x";
    });
    const ws = (await leer(await aplicarEdiciones(buf, [{ hoja: "PM & SDC", fila: 1, columna: 1, valor: "y" }]))).getWorksheet(
      "PM & SDC"
    )!;
    expect(ws.getCell("A1").value).toBe("y");
  });

  it("una hoja que no existe es un error claro", async () => {
    const buf = await libro((wb) => wb.addWorksheet("PEDIDO"));
    await expect(aplicarEdiciones(buf, [{ hoja: "OTRA", fila: 1, columna: 1, valor: "x" }])).rejects.toBeInstanceOf(
      ErrorEdicion
    );
  });

  it("sin correcciones devuelve el mismo archivo", async () => {
    const buf = await libro((wb) => wb.addWorksheet("PEDIDO"));
    expect(await aplicarEdiciones(buf, [])).toBe(buf);
  });
});
