import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Hanken_Grotesk, IBM_Plex_Mono, Newsreader } from "next/font/google";
import "./globals.css";
import Avisos from "@/components/avisos";
import { SCRIPT_TEMA } from "@/lib/tema";
import { SCRIPT_APARIENCIA } from "@/lib/apariencia";
import BarraProgreso from "@/components/barra-progreso";
import FondoMobiliario from "@/components/fondo-mobiliario";
import EstadoEnvios from "@/components/estado-envios";
import SalidasSuaves from "@/components/salidas-suaves";
import ToqueDeshabilitado from "@/components/toque-deshabilitado";
import EasterEgg from "@/components/easter-egg";

// Tipografía del estilo clásico (y de "Vidrio").
const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Tipografía del estilo "Mobiliarium" (mobiliarium.css): Hanken Grotesk para el
// texto, Newsreader (serif) para títulos y cifras grandes, IBM Plex Mono para
// folios y códigos. Sin precarga: solo se descargan si alguien usa ese estilo.
const sans = Hanken_Grotesk({
  variable: "--font-texto",
  subsets: ["latin", "latin-ext"],
  preload: false,
});

const serif = Newsreader({
  variable: "--font-titulo",
  subsets: ["latin", "latin-ext"],
  axes: ["opsz"],
  preload: false,
});

const mono = IBM_Plex_Mono({
  variable: "--font-codigo",
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600"],
  preload: false,
});

export const metadata: Metadata = {
  title: {
    // Cada área pone su nombre ("Planeación · ERP Mobiliarium") y cada página
    // puede afinarlo (ej. el número de O.T. o de PM) para distinguir pestañas.
    template: "%s · ERP Mobiliarium",
    default: "ERP Mobiliarium",
  },
  description: "Sistema interno de Mobiliarium: Planeación, Producción, Calidad y Estimaciones.",
  // Aplicación interna: que los buscadores no la indexen.
  robots: { index: false, follow: false },
  // Al agregarla a la pantalla de inicio de iOS abre como app, sin la barra de
  // Safari (el manifest cubre Android; ver src/app/manifest.ts).
  appleWebApp: { capable: true, title: "ERP Mobiliarium", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
};

// viewportFit "cover" extiende la página bajo la muesca del iPhone (el
// contenido respeta las zonas seguras con env(safe-area-inset-*)). No se
// desactiva el zoom: quien lo necesite debe poder ampliar.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // No se puede alejar por debajo de la vista normal (la página queda fija al ancho
  // del dispositivo); acercar sigue permitido por accesibilidad.
  minimumScale: 1,
  viewportFit: "cover",
  themeColor: "#0c1a06",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: el script de abajo pone data-tema en <html>
    // antes de que React hidrate (el servidor no conoce la preferencia).
    <html
      lang="es"
      className={`${geistSans.variable} ${geistMono.variable} ${sans.variable} ${serif.variable} ${mono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        {/* Aplica el tema elegido antes de pintar, para que no parpadee en
            claro al cargar una página en modo oscuro (o al revés). */}
        <script dangerouslySetInnerHTML={{ __html: SCRIPT_TEMA }} />
        {/* Igual con los colores y el vidrio elegidos en "Personalizar
            apariencia". */}
        <script dangerouslySetInnerHTML={{ __html: SCRIPT_APARIENCIA }} />
      </head>
      <body className="min-h-full flex flex-col">
        <FondoMobiliario />
        <BarraProgreso />
        {children}
        <Avisos />
        <EstadoEnvios />
        <SalidasSuaves />
        <ToqueDeshabilitado />
        <EasterEgg />
      </body>
    </html>
  );
}
