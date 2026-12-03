"use client";

import { useEffect, useRef, useState } from "react";
import { ALTO, ANCHO, avanzar, DIRS, esPared, nuevoJuego, type Estado, type Vec } from "@/lib/ui/pacman";

const CELDA = 24;
const PASO_MS = 160;
const COLORES = ["#ef4444", "#f9a8d4", "#22d3ee"];
const CLAVE_RECORD = "erp:pacman-record";

type Foto = { j: Vec; g: Vec[] };
const foto = (e: Estado): Foto => ({ j: { ...e.jugador.pos }, g: e.fantasmas.map((f) => ({ ...f.pos })) });

// Entre dos pasos el dibujo se desliza; si algo "saltó" (volvió a su casa) se pinta ya en su lugar.
function mezcla(a: Vec, b: Vec, t: number): Vec {
  if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > 1) return b;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function dibujar(ctx: CanvasRenderingContext2D, e: Estado, ant: Foto, t: number, ahora: number) {
  ctx.clearRect(0, 0, ANCHO * CELDA, ALTO * CELDA);
  ctx.fillStyle = "#0b1020";
  ctx.fillRect(0, 0, ANCHO * CELDA, ALTO * CELDA);

  for (let y = 0; y < ALTO; y++) {
    for (let x = 0; x < ANCHO; x++) {
      if (esPared(x, y)) {
        ctx.fillStyle = "#1e3a8a";
        ctx.strokeStyle = "#3b82f6";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(x * CELDA + 2, y * CELDA + 2, CELDA - 4, CELDA - 4, 5);
        ctx.fill();
        ctx.stroke();
      } else if (e.comida[y][x]) {
        const grande = e.comida[y][x] === 2;
        const r = grande ? 6 + Math.sin(ahora / 150) * 1.5 : 2.5;
        ctx.fillStyle = grande ? "#fde68a" : "#fef3c7";
        ctx.beginPath();
        ctx.arc(x * CELDA + CELDA / 2, y * CELDA + CELDA / 2, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Jugador.
  const pj = mezcla(ant.j, e.jugador.pos, t);
  const cx = pj.x * CELDA + CELDA / 2;
  const cy = pj.y * CELDA + CELDA / 2;
  const d = e.jugador.dir;
  const ang = d.x || d.y ? Math.atan2(d.y, d.x) : 0;
  const boca = 0.08 + Math.abs(Math.sin(ahora / 90)) * 0.28;
  ctx.fillStyle = "#facc15";
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, CELDA / 2 - 2, ang + boca * Math.PI, ang + (2 - boca) * Math.PI);
  ctx.closePath();
  ctx.fill();

  // Fantasmas.
  e.fantasmas.forEach((f, i) => {
    const p = mezcla(ant.g[i] ?? f.pos, f.pos, t);
    const gx = p.x * CELDA + CELDA / 2;
    const gy = p.y * CELDA + CELDA / 2;
    const r = CELDA / 2 - 2;
    const parpadea = e.poder > 0 && e.poder < 10 && Math.floor(ahora / 150) % 2 === 0;
    ctx.fillStyle = e.poder > 0 ? (parpadea ? "#f8fafc" : "#3b5bdb") : COLORES[i % COLORES.length];
    ctx.beginPath();
    ctx.arc(gx, gy - 1, r, Math.PI, 0);
    ctx.lineTo(gx + r, gy + r);
    for (let k = 0; k < 3; k++) {
      ctx.lineTo(gx + r - (k * 2 + 1) * (r / 3), gy + r - 4);
      ctx.lineTo(gx + r - (k * 2 + 2) * (r / 3), gy + r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#fff";
    for (const dx of [-4, 4]) {
      ctx.beginPath();
      ctx.arc(gx + dx, gy - 3, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#0b1020";
    for (const dx of [-4, 4]) {
      ctx.beginPath();
      ctx.arc(gx + dx + f.dir.x * 1.5, gy - 3 + f.dir.y * 1.5, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

type Hud = { puntos: number; vidas: number; fase: Estado["fase"] };

// El juego en sí: un lienzo, flechas / WASD / deslizar el dedo / botones, y reiniciar al terminar.
export default function PacmanJuego() {
  const lienzo = useRef<HTMLCanvasElement>(null);
  const entrada = useRef<Vec | null>(null);
  const [partida, setPartida] = useState(0);
  const [hud, setHud] = useState<Hud>({ puntos: 0, vidas: 3, fase: "jugando" });
  // Solo se monta en el navegador (ssr: false), así que puede leer el récord al crearse.
  const [record, setRecord] = useState(() => {
    try {
      return Number(localStorage.getItem(CLAVE_RECORD)) || 0;
    } catch {
      return 0; // sin almacenamiento: no hay récord
    }
  });

  useEffect(() => {
    const canvas = lienzo.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const escala = window.devicePixelRatio || 1;
    canvas.width = ANCHO * CELDA * escala;
    canvas.height = ALTO * CELDA * escala;
    ctx.setTransform(escala, 0, 0, escala, 0, 0);

    let estado = nuevoJuego();
    let ant = foto(estado);
    let acum = 0;
    let ultimo = performance.now();
    let raf = 0;
    let hudAnterior = "";

    const frame = (ahora: number) => {
      acum += ahora - ultimo;
      ultimo = ahora;
      if (acum > 1000) acum = PASO_MS; // la pestaña estuvo en segundo plano: no se acumulan pasos
      while (acum >= PASO_MS && estado.fase === "jugando") {
        acum -= PASO_MS;
        if (entrada.current) estado.jugador.deseada = entrada.current;
        ant = foto(estado);
        estado = avanzar(estado);
      }
      dibujar(ctx, estado, ant, estado.fase === "jugando" ? Math.min(acum / PASO_MS, 1) : 1, ahora);

      const clave = `${estado.puntos}|${estado.vidas}|${estado.fase}`;
      if (clave !== hudAnterior) {
        hudAnterior = clave;
        setHud({ puntos: estado.puntos, vidas: estado.vidas, fase: estado.fase });
        if (estado.fase !== "jugando") {
          try {
            const previo = Number(localStorage.getItem(CLAVE_RECORD)) || 0;
            if (estado.puntos > previo) {
              localStorage.setItem(CLAVE_RECORD, String(estado.puntos));
              setRecord(estado.puntos);
            }
          } catch {
            // sin almacenamiento
          }
        }
      }
      raf = requestAnimationFrame(frame);
    };
    entrada.current = null;
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [partida]);

  useEffect(() => {
    const teclas: Record<string, Vec> = {
      ArrowLeft: DIRS.izq,
      a: DIRS.izq,
      ArrowRight: DIRS.der,
      d: DIRS.der,
      ArrowUp: DIRS.arr,
      w: DIRS.arr,
      ArrowDown: DIRS.aba,
      s: DIRS.aba,
    };
    const alTeclear = (e: KeyboardEvent) => {
      const d = teclas[e.key] ?? teclas[e.key.toLowerCase()];
      if (!d) return;
      e.preventDefault();
      entrada.current = d;
    };
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, []);

  // Deslizar el dedo sobre el lienzo.
  const inicioToque = useRef<{ x: number; y: number } | null>(null);
  function alMover(e: React.PointerEvent) {
    const o = inicioToque.current;
    if (!o) return;
    const dx = e.clientX - o.x;
    const dy = e.clientY - o.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return;
    entrada.current = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? DIRS.der : DIRS.izq) : dy > 0 ? DIRS.aba : DIRS.arr;
    inicioToque.current = { x: e.clientX, y: e.clientY };
  }

  const boton =
    "flex h-11 w-11 items-center justify-center rounded-xl bg-[#334155] text-lg text-[#f8fafc] active:bg-[#475569]";

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="flex w-full max-w-[360px] items-center justify-between text-sm text-[#e2e8f0]">
        <span>
          Puntos <b className="text-[#fde047]">{hud.puntos}</b>
        </span>
        <span aria-label={`${hud.vidas} vidas`}>{"♥".repeat(Math.max(hud.vidas, 0)) || "—"}</span>
        <span>
          Récord <b className="text-[#fde047]">{record}</b>
        </span>
      </div>
      <div className="relative w-full max-w-[360px]">
        <canvas
          ref={lienzo}
          className="w-full touch-none rounded-lg"
          style={{ aspectRatio: `${ANCHO} / ${ALTO}` }}
          onPointerDown={(e) => (inicioToque.current = { x: e.clientX, y: e.clientY })}
          onPointerMove={alMover}
          onPointerUp={() => (inicioToque.current = null)}
          onPointerCancel={() => (inicioToque.current = null)}
        />
        {hud.fase !== "jugando" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-lg bg-black/70">
            <p className="text-xl font-semibold text-[#f8fafc]">
              {hud.fase === "ganaste" ? "¡Ganaste!" : "Fin del juego"}
            </p>
            <button
              type="button"
              onClick={() => {
                setHud({ puntos: 0, vidas: 3, fase: "jugando" });
                setPartida((p) => p + 1);
              }}
              className="rounded-xl bg-[#facc15] px-4 py-2 text-sm font-semibold text-[#0f172a]"
            >
              Jugar otra vez
            </button>
          </div>
        )}
      </div>
      <div className="grid grid-cols-3 gap-1">
        <span />
        <button type="button" aria-label="Arriba" className={boton} onClick={() => (entrada.current = DIRS.arr)}>
          ▲
        </button>
        <span />
        <button type="button" aria-label="Izquierda" className={boton} onClick={() => (entrada.current = DIRS.izq)}>
          ◀
        </button>
        <button type="button" aria-label="Abajo" className={boton} onClick={() => (entrada.current = DIRS.aba)}>
          ▼
        </button>
        <button type="button" aria-label="Derecha" className={boton} onClick={() => (entrada.current = DIRS.der)}>
          ▶
        </button>
      </div>
      <p className="text-xs text-[#94a3b8]">Flechas o WASD. Come todas las bolitas y huye de los fantasmas.</p>
    </div>
  );
}
