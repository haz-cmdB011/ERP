// Juego escondido de "Mi perfil": un comecocos. Lógica pura (sin navegador ni canvas) y con pruebas; el dibujo
// y los controles están en src/components/pacman-juego.tsx. El juego avanza por pasos (ticks) sobre una cuadrícula.

export type Vec = { x: number; y: number };

export const DIRS = {
  izq: { x: -1, y: 0 },
  der: { x: 1, y: 0 },
  arr: { x: 0, y: -1 },
  aba: { x: 0, y: 1 },
} as const satisfies Record<string, Vec>;

const TODAS: Vec[] = [DIRS.izq, DIRS.der, DIRS.arr, DIRS.aba];
const QUIETO: Vec = { x: 0, y: 0 };

// # pared, . bolita, o bolita grande, P salida del jugador. Los fantasmas salen del renglón 5.
export const MAPA = [
  "###############",
  "#o.....#.....o#",
  "#.###.###.###.#",
  "#.............#",
  "#.##.#####.##.#",
  "#.............#",
  "#.##.#.#.#.##.#",
  "#.............#",
  "#.###.###.###.#",
  "#o.....P.....o#",
  "###############",
];

export const ANCHO = MAPA[0].length;
export const ALTO = MAPA.length;

const SALIDAS_FANTASMAS: Vec[] = [
  { x: 6, y: 5 },
  { x: 7, y: 5 },
  { x: 8, y: 5 },
];

/** Cuántos pasos dura el poder de la bolita grande. */
export const PODER_PASOS = 40;
const VIDAS = 3;
/** Los fantasmas se saltan uno de cada 4 pasos, para que se pueda ganar. */
const CADA_CUANTOS_SE_DETIENE = 4;
/** Probabilidad de que cada fantasma persiga al jugador en una esquina (si no, va al azar). */
const PERSECUCION = [0.85, 0.6, 0.35];

export type Fantasma = { pos: Vec; dir: Vec; inicio: Vec; espera: number };

export type Fase = "jugando" | "ganaste" | "perdiste";

export type Estado = {
  /** [y][x]: 0 nada, 1 bolita, 2 bolita grande. */
  comida: number[][];
  restante: number;
  jugador: { pos: Vec; inicio: Vec; dir: Vec; deseada: Vec };
  fantasmas: Fantasma[];
  puntos: number;
  vidas: number;
  poder: number;
  pausa: number;
  fase: Fase;
  tick: number;
};

export function esPared(x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= ANCHO || y >= ALTO) return true;
  return MAPA[y][x] === "#";
}

export function nuevoJuego(): Estado {
  const comida: number[][] = [];
  let restante = 0;
  let inicio: Vec = { x: 1, y: 1 };
  for (let y = 0; y < ALTO; y++) {
    const fila: number[] = [];
    for (let x = 0; x < ANCHO; x++) {
      const c = MAPA[y][x];
      if (c === "P") inicio = { x, y };
      const v = c === "." ? 1 : c === "o" ? 2 : 0;
      fila.push(v);
    }
    comida.push(fila);
  }
  for (const f of SALIDAS_FANTASMAS) comida[f.y][f.x] = 0;
  for (const fila of comida) for (const v of fila) if (v) restante++;
  return {
    comida,
    restante,
    jugador: { pos: { ...inicio }, inicio, dir: { ...QUIETO }, deseada: { ...QUIETO } },
    fantasmas: SALIDAS_FANTASMAS.map((s, i) => ({ pos: { ...s }, dir: { ...QUIETO }, inicio: s, espera: i * 6 })),
    puntos: 0,
    vidas: VIDAS,
    poder: 0,
    pausa: 6,
    fase: "jugando",
    tick: 0,
  };
}

const mismo = (a: Vec, b: Vec) => a.x === b.x && a.y === b.y;
const suma = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
const libre = (p: Vec) => !esPared(p.x, p.y);
const distancia = (a: Vec, b: Vec) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

function elegirDireccion(g: Fantasma, objetivo: Vec, asustado: boolean, indice: number, azar: () => number): Vec {
  let opciones = TODAS.filter((d) => libre(suma(g.pos, d)) && !(d.x === -g.dir.x && d.y === -g.dir.y && (g.dir.x || g.dir.y)));
  if (opciones.length === 0) opciones = TODAS.filter((d) => libre(suma(g.pos, d)));
  if (opciones.length === 0) return QUIETO;
  const alAzar = () => opciones[Math.floor(azar() * opciones.length) % opciones.length];
  if (asustado) {
    if (azar() < 0.3) return alAzar();
    return opciones.reduce((mejor, d) =>
      distancia(suma(g.pos, d), objetivo) > distancia(suma(g.pos, mejor), objetivo) ? d : mejor
    );
  }
  if (azar() < (PERSECUCION[indice] ?? 0.4)) {
    return opciones.reduce((mejor, d) =>
      distancia(suma(g.pos, d), objetivo) < distancia(suma(g.pos, mejor), objetivo) ? d : mejor
    );
  }
  return alAzar();
}

/** Un paso del juego. No modifica el estado recibido: devuelve uno nuevo. */
export function avanzar(previo: Estado, azar: () => number = Math.random): Estado {
  if (previo.fase !== "jugando") return previo;
  const s = structuredClone(previo);
  s.tick++;
  if (s.pausa > 0) {
    s.pausa--;
    return s;
  }

  // Jugador: gira si puede hacia donde se pidió; si no, sigue; si choca, se queda.
  const j = s.jugador;
  const jAntes = { ...j.pos };
  if ((j.deseada.x || j.deseada.y) && libre(suma(j.pos, j.deseada))) j.dir = { ...j.deseada };
  if ((j.dir.x || j.dir.y) && libre(suma(j.pos, j.dir))) j.pos = suma(j.pos, j.dir);

  const bolita = s.comida[j.pos.y][j.pos.x];
  if (bolita) {
    s.comida[j.pos.y][j.pos.x] = 0;
    s.restante--;
    s.puntos += bolita === 2 ? 50 : 10;
    if (bolita === 2) s.poder = PODER_PASOS;
  }
  if (s.restante === 0) {
    s.puntos += 100 * s.vidas;
    s.fase = "ganaste";
    return s;
  }

  // Fantasmas.
  const asustado = s.poder > 0;
  const antes = s.fantasmas.map((g) => ({ ...g.pos }));
  s.fantasmas.forEach((g, i) => {
    if (g.espera > 0) {
      g.espera--;
      return;
    }
    if (asustado ? s.tick % 2 === 0 : s.tick % CADA_CUANTOS_SE_DETIENE === 0) return;
    g.dir = elegirDireccion(g, j.pos, asustado, i, azar);
    g.pos = suma(g.pos, g.dir);
  });

  // Choques: misma casilla o cruzarse de frente.
  let perdio = false;
  s.fantasmas.forEach((g, i) => {
    const choque = mismo(g.pos, j.pos) || (mismo(g.pos, jAntes) && mismo(antes[i], j.pos));
    if (!choque) return;
    if (asustado) {
      s.puntos += 200;
      g.pos = { ...g.inicio };
      g.dir = { ...QUIETO };
      g.espera = 8;
    } else {
      perdio = true;
    }
  });
  if (perdio) {
    s.vidas--;
    if (s.vidas <= 0) {
      s.fase = "perdiste";
      return s;
    }
    j.pos = { ...j.inicio };
    j.dir = { ...QUIETO };
    j.deseada = { ...QUIETO };
    s.fantasmas.forEach((g, i) => {
      g.pos = { ...g.inicio };
      g.dir = { ...QUIETO };
      g.espera = i * 6;
    });
    s.poder = 0;
    s.pausa = 8;
    return s;
  }
  if (s.poder > 0) s.poder--;
  return s;
}
