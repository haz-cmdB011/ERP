import { describe, expect, it } from "vitest";
import { ALTO, ANCHO, avanzar, DIRS, esPared, MAPA, nuevoJuego, PODER_PASOS, type Estado } from "./pacman";

/** Avanza hasta salir de la pausa inicial. */
function listo(e: Estado): Estado {
  let s = e;
  while (s.pausa > 0) s = avanzar(s, () => 0.5);
  return s;
}

describe("comecocos", () => {
  it("el mapa es un rectángulo cerrado por paredes y simétrico", () => {
    for (const fila of MAPA) expect(fila).toHaveLength(ANCHO);
    for (let x = 0; x < ANCHO; x++) {
      expect(esPared(x, 0)).toBe(true);
      expect(esPared(x, ALTO - 1)).toBe(true);
    }
    for (let y = 0; y < ALTO; y++) {
      expect(esPared(0, y)).toBe(true);
      expect(esPared(ANCHO - 1, y)).toBe(true);
      for (let x = 0; x < ANCHO; x++) expect(esPared(x, y)).toBe(esPared(ANCHO - 1 - x, y));
    }
  });

  it("toda bolita se puede alcanzar desde la salida del jugador", () => {
    const e = nuevoJuego();
    const vistos = new Set<string>();
    const pendientes = [e.jugador.pos];
    while (pendientes.length) {
      const p = pendientes.pop()!;
      const k = `${p.x},${p.y}`;
      if (vistos.has(k) || esPared(p.x, p.y)) continue;
      vistos.add(k);
      for (const d of Object.values(DIRS)) pendientes.push({ x: p.x + d.x, y: p.y + d.y });
    }
    for (let y = 0; y < ALTO; y++)
      for (let x = 0; x < ANCHO; x++) if (e.comida[y][x]) expect(vistos.has(`${x},${y}`)).toBe(true);
  });

  it("el jugador avanza, come y se detiene en las paredes", () => {
    let s = listo(nuevoJuego());
    const antes = s.restante;
    s.jugador.deseada = { ...DIRS.der };
    s = avanzar(s, () => 0.5);
    expect(s.jugador.pos.x).toBe(8);
    expect(s.restante).toBe(antes - 1);
    expect(s.puntos).toBe(10);
    // Hacia abajo hay pared (renglón 10): no se mueve.
    s.jugador.deseada = { ...DIRS.aba };
    s.jugador.dir = { ...DIRS.aba };
    const y = s.jugador.pos.y;
    s = avanzar(s, () => 0.5);
    expect(s.jugador.pos.y).toBe(y);
  });

  it("los fantasmas nunca atraviesan paredes", () => {
    let s = listo(nuevoJuego());
    s.vidas = 1_000_000;
    let n = 0;
    s.jugador.deseada = { ...DIRS.izq };
    while (n++ < 2000 && s.fase === "jugando") {
      s = avanzar(s, Math.random);
      for (const g of s.fantasmas) expect(esPared(g.pos.x, g.pos.y)).toBe(false);
      expect(esPared(s.jugador.pos.x, s.jugador.pos.y)).toBe(false);
    }
  });

  it("chocar con un fantasma quita una vida y a la tercera se acaba", () => {
    let s = listo(nuevoJuego());
    s.fantasmas[0].pos = { x: 8, y: 9 };
    s.fantasmas[0].espera = 0;
    s.tick = 3; // el fantasma se salta este paso
    s.jugador.deseada = { ...DIRS.der };
    s = avanzar(s, () => 0.5);
    expect(s.vidas).toBe(2);
    expect(s.jugador.pos).toEqual(s.jugador.inicio);
    s.vidas = 1;
    s.pausa = 0;
    s.fantasmas[0].pos = { x: 8, y: 9 };
    s.fantasmas[0].espera = 0;
    s.tick = 3; // el fantasma se salta este paso
    s.jugador.deseada = { ...DIRS.der };
    s = avanzar(s, () => 0.5);
    expect(s.fase).toBe("perdiste");
  });

  it("con poder, comerse al fantasma da puntos y lo manda a su casa", () => {
    let s = listo(nuevoJuego());
    s.poder = PODER_PASOS;
    s.fantasmas[0].pos = { x: 8, y: 9 };
    s.fantasmas[0].espera = 0;
    s.tick = 3; // el fantasma se salta este paso
    s.jugador.deseada = { ...DIRS.der };
    s = avanzar(s, () => 0.5);
    expect(s.vidas).toBe(3);
    expect(s.puntos).toBeGreaterThanOrEqual(200);
    expect(s.fantasmas[0].pos).toEqual(s.fantasmas[0].inicio);
  });

  it("al comer la última bolita se gana", () => {
    let s = listo(nuevoJuego());
    for (const fila of s.comida) fila.fill(0);
    s.comida[9][8] = 1;
    s.restante = 1;
    s.jugador.deseada = { ...DIRS.der };
    s = avanzar(s, () => 0.5);
    expect(s.fase).toBe("ganaste");
  });
});
