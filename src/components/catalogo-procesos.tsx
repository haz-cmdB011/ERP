"use client";

import { createContext, useContext } from "react";
import { usarCatalogo, type Linea, type ProcesoCatalogo } from "@/lib/produccion/procesos";

// Pasa al navegador el catálogo de procesos (para las etiquetas y listas) y la línea de quien
// está viendo (null = ve las dos, como el desarrollador). Se monta en los layouts que muestran
// procesos. El catálogo se registra al renderizar, antes que los hijos, para que sus etiquetas
// salgan igual en el servidor y en el navegador.

const LineaUsuarioContext = createContext<Linea | null>(null);
// El administrador de Madera (Rubén) puede AGREGAR pasos de Metal a la ruta de un mueble (migración
// agregar_pasos_otra_linea, RPC agregar_pasos_metal_produccion); el desarrollador ya ve y edita las dos líneas.
const AgregaPasosMetalContext = createContext(false);

export function CatalogoProcesos({
  catalogo,
  lineaUsuario,
  agregaPasosMetal = false,
  children,
}: {
  catalogo: readonly ProcesoCatalogo[];
  lineaUsuario: Linea | null;
  agregaPasosMetal?: boolean;
  children: React.ReactNode;
}) {
  usarCatalogo(catalogo);
  return (
    <LineaUsuarioContext.Provider value={lineaUsuario}>
      <AgregaPasosMetalContext.Provider value={agregaPasosMetal}>{children}</AgregaPasosMetalContext.Provider>
    </LineaUsuarioContext.Provider>
  );
}

// Línea de quien está viendo: "madera", "metal" o null (ve las dos).
export function useLineaUsuario(): Linea | null {
  return useContext(LineaUsuarioContext);
}

// Quien ve es de Madera y puede agregar pasos de Metal (administrador de Madera).
export function useAgregaPasosMetal(): boolean {
  return useContext(AgregaPasosMetalContext);
}
