"use client";

import { createContext, useContext } from "react";
import { usarCatalogo, type Linea, type ProcesoCatalogo } from "@/lib/produccion/procesos";

// Pasa al navegador el catálogo de procesos (para las etiquetas y listas) y la línea de quien
// está viendo (null = ve las dos, como el desarrollador). Se monta en los layouts que muestran
// procesos. El catálogo se registra al renderizar, antes que los hijos, para que sus etiquetas
// salgan igual en el servidor y en el navegador.

const LineaUsuarioContext = createContext<Linea | null>(null);

export function CatalogoProcesos({
  catalogo,
  lineaUsuario,
  children,
}: {
  catalogo: readonly ProcesoCatalogo[];
  lineaUsuario: Linea | null;
  children: React.ReactNode;
}) {
  usarCatalogo(catalogo);
  return <LineaUsuarioContext.Provider value={lineaUsuario}>{children}</LineaUsuarioContext.Provider>;
}

// Línea de quien está viendo: "madera", "metal" o null (ve las dos).
export function useLineaUsuario(): Linea | null {
  return useContext(LineaUsuarioContext);
}
