// Instalar la app del ERP en el celular (pantalla /instalar y su hoja con QR). Lógica sin navegador, para
// poder probarla; la pantalla vive en src/app/instalar/.

export type Plataforma = "ios" | "android" | "escritorio" | "otra";

// Qué aparato es, por su user agent. iPadOS se anuncia como Mac: se distingue por la pantalla táctil.
export function plataformaDe(userAgent: string, puntosTactiles = 0): Plataforma {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "ios";
  if (/Macintosh/i.test(userAgent) && puntosTactiles > 1) return "ios";
  if (/Android/i.test(userAgent)) return "android";
  if (/Windows|Macintosh|X11|Linux|CrOS/i.test(userAgent)) return "escritorio";
  return "otra";
}

// Solo los navegadores de Chrome (Chrome, Edge, Samsung Internet…) avisan cuándo se puede instalar y dejan
// pedir la instalación con un botón. En iPhone y iPad se hace a mano desde "Compartir".
export function instalaConBoton(plataforma: Plataforma): boolean {
  return plataforma === "android" || plataforma === "escritorio";
}

// Lo que el botón de instalar le dice a quien lo toca, según cómo va.
export type EstadoInstalacion = "preparando" | "listo" | "instalando" | "instalada" | "rechazada";

export function textoBoton(estado: EstadoInstalacion): string {
  switch (estado) {
    case "preparando":
      return "Preparando…";
    case "instalando":
      return "Instalando…";
    case "instalada":
      return "Instalada";
    case "rechazada":
    case "listo":
      return "Instalar app";
  }
}

// Segundos que se espera el aviso del navegador antes de mostrar la ayuda manual.
export const ESPERA_AVISO_MS = 2500;
// Tiempo que se deja ver "¡Listo!" (y el aviso de registrarse primero) antes de pasar al inicio de sesión. Se puede
// tocar "Registrarme" o "Ya tengo cuenta" sin esperar.
export const PAUSA_AL_INSTALAR_MS = 3500;

// iPhone y iPad: Apple no deja instalar con un botón, así que la pantalla muestra una barra con qué tocar para
// crear el acceso directo. Cambia según dónde se abrió la página.
export type PasoIos = "menu" | "compartir" | "agregar";
export interface GuiaIos {
  // "dentro-de-app": abierta dentro de WhatsApp, Facebook, la app de Google…; ahí no existe "Agregar a inicio".
  lugar: "safari" | "otro-navegador" | "dentro-de-app";
  pasos: PasoIos[];
}

const DENTRO_DE_APP = /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|LinkedInApp|MicroMessenger|Snapchat|musical_ly|TikTok|\bLine\/|GSA\//i;
const OTRO_NAVEGADOR = /CriOS|EdgiOS|FxiOS|OPiOS|OPT\/|DuckDuckGo|Ddg\/|Brave/i;

export function guiaIos(userAgent: string): GuiaIos {
  // Todo navegador completo de iPhone dice "Safari/"; las ventanas internas de otras apps casi nunca.
  if (DENTRO_DE_APP.test(userAgent) || !/Safari\//.test(userAgent)) {
    return { lugar: "dentro-de-app", pasos: [] };
  }
  if (OTRO_NAVEGADOR.test(userAgent)) {
    return { lugar: "otro-navegador", pasos: ["compartir", "agregar"] };
  }
  // Desde iOS 26, Safari del iPhone (no el del iPad) guarda "Compartir" dentro del botón •••. Se mira "Version/": el
  // "iPhone OS" del user agent se quedó congelado en 18.
  const version = Number(/Version\/(\d+)/.exec(userAgent)?.[1] ?? 0);
  return version >= 26 && /iPhone|iPod/i.test(userAgent)
    ? { lugar: "safari", pasos: ["menu", "compartir", "agregar"] }
    : { lugar: "safari", pasos: ["compartir", "agregar"] };
}
