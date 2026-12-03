// Easter egg: una mascota que cruza la pantalla una sola vez al día, en un momento al azar y solo si la
// persona está usando la app. Lógica sin navegador (con pruebas); el pegamento está en
// src/components/easter-egg.tsx.

export const CLAVE_EASTER_EGG = "erp:easter-egg";

/** Ventana del día (hora local) en la que puede salir. */
export const HORA_INICIO = 9;
export const HORA_FIN = 18;

/** Sin tocar, mover el ratón ni teclear en este tiempo, la persona no está activa. */
export const INACTIVIDAD_MS = 2 * 60 * 1000;

export type EstadoEasterEgg = {
  /** Día local, AAAA-MM-DD. */
  dia: string;
  /** Momento (ms desde 1970) a partir del cual puede salir hoy. */
  objetivo: number;
  /** Ya salió hoy. */
  mostrado: boolean;
};

export function claveDelDia(fecha: Date): string {
  const mes = String(fecha.getMonth() + 1).padStart(2, "0");
  const dia = String(fecha.getDate()).padStart(2, "0");
  return `${fecha.getFullYear()}-${mes}-${dia}`;
}

/** Un momento al azar entre HORA_INICIO y HORA_FIN del día de `fecha`. `azar` va de 0 a 1. */
export function objetivoDelDia(fecha: Date, azar: number): number {
  const inicio = new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate(), HORA_INICIO).getTime();
  const fin = new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate(), HORA_FIN).getTime();
  const a = Math.min(Math.max(azar, 0), 0.999999);
  return Math.floor(inicio + a * (fin - inicio));
}

/** Lo guardado si es de hoy; si no (o está dañado), un estado nuevo con su momento al azar. */
export function estadoDeHoy(guardado: unknown, ahora: Date, azar: number): EstadoEasterEgg {
  const hoy = claveDelDia(ahora);
  if (typeof guardado === "object" && guardado !== null) {
    const g = guardado as Partial<EstadoEasterEgg>;
    if (g.dia === hoy && typeof g.objetivo === "number" && Number.isFinite(g.objetivo)) {
      return { dia: hoy, objetivo: g.objetivo, mostrado: g.mostrado === true };
    }
  }
  return { dia: hoy, objetivo: objetivoDelDia(ahora, azar), mostrado: false };
}

/** ¿Toca que salga ahora? Ya llegó su momento, no ha salido hoy y la persona está activa. */
export function debeSalir(
  estado: EstadoEasterEgg,
  ahora: number,
  ultimaActividad: number,
  visible: boolean
): boolean {
  if (estado.mostrado || !visible) return false;
  if (ahora < estado.objetivo) return false;
  return ahora - ultimaActividad <= INACTIVIDAD_MS;
}

/** Rutas donde no sale (acceso y registro). */
export function rutaPermitida(ruta: string): boolean {
  return !["/login", "/registro", "/auth", "/instalar", "/q/"].some((p) => ruta === p || ruta.startsWith(p));
}
