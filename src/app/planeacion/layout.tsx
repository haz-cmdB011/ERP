import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AreaNav from "@/components/area-nav";
import SinAcceso from "@/components/sin-acceso";
import { areasDePerfil, avisoSinAcceso, puedeEntrarAArea } from "@/lib/auth/acceso";
import { ResumenMenuProvider } from "@/components/resumen-menu";
import { CatalogoProcesos } from "@/components/catalogo-procesos";
import { catalogoDeLaPeticion } from "@/lib/produccion/procesos-db";
import SubnavLink from "@/components/subnav-link";
import { lineaDePerfil, puedeVerPrecioSugerido } from "@/lib/auth/get-perfil";
import { contarPorRevisar } from "@/lib/estimaciones/por-revisar";

export const metadata: Metadata = {
  title: { default: "Planeación", template: "%s · Planeación" },
};

export default async function PlaneacionLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  // "*": trae linea_produccion cuando la base ya la tiene (migración lineas_madera_metal).
  const [{ data: perfil }, catalogo] = await Promise.all([
    supabase.from("perfiles").select("*").eq("id", user.id).single(),
    catalogoDeLaPeticion(),
  ]);

  // Solo las áreas asignadas: quien abre un enlace de otra área ve por qué no puede entrar y
  // cómo ir a la suya, en vez de moverlo en silencio.
  if (!puedeEntrarAArea(perfil, "planeacion")) {
    return <SinAcceso {...avisoSinAcceso(perfil, "planeacion")} />;
  }

  // Aviso de recibos por revisar en la pestaña Estimaciones (solo a quien los revisa).
  const porRevisar = puedeVerPrecioSugerido(perfil) ? await contarPorRevisar(supabase).catch(() => 0) : 0;

  // El catálogo de procesos (Madera y Metal) y la línea de quien ve, para las etiquetas y listas.
  return (
    <CatalogoProcesos catalogo={catalogo} lineaUsuario={lineaDePerfil(perfil)}>
    <ResumenMenuProvider>
    <div className="min-h-screen">
      <AreaNav
        area="planeacion"
        email={user.email ?? ""}
        userId={user.id}
        avatarPath={user.app_metadata?.avatar_path}
        areas={areasDePerfil(perfil)}
        porRevisar={porRevisar}
      >
        <SubnavLink href="/planeacion" icono="pedidos" tambien={["/planeacion/pedidos", "/planeacion/ot"]}>
          Pedidos
        </SubnavLink>
        <SubnavLink href="/planeacion/upload" icono="subir">
          Cargar Excel
        </SubnavLink>
        <SubnavLink href="/planeacion/archivo" icono="archivo">
          Archivo
        </SubnavLink>
      </AreaNav>
      {children}
    </div>
    </ResumenMenuProvider>
    </CatalogoProcesos>
  );
}
