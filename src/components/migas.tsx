import Link from "next/link";

export interface Miga {
  etiqueta: string;
  // Sin href: es la pantalla actual.
  href?: string;
}

// Migas de pan: dónde estás y cómo volver ("Pedidos › O.T. 157-26 › PM157-26"). Todas menos la última
// son enlaces. Un tramo largo (el PM con el nombre del proyecto) se recorta con "…" en vez de desbordar la
// pantalla o encimarse con los botones de al lado; los cortos ("Pedidos", "O.T. 157-26") quedan completos.
const TRAMO_CORTO = 14;

export default function Migas({ items, className = "" }: { items: Miga[]; className?: string }) {
  return (
    <nav aria-label="Migas de pan" className={className}>
      <ol className="flex min-w-0 items-center gap-1.5 text-sm text-slate-500">
        {items.map((m, i) => {
          const ultima = i === items.length - 1;
          const corto = !ultima && m.etiqueta.length <= TRAMO_CORTO;
          return (
            <li key={`${i}-${m.etiqueta}`} className={`flex items-center gap-1.5 ${corto ? "shrink-0" : "min-w-0"}`}>
              {i > 0 && (
                <span aria-hidden="true" className="shrink-0 text-slate-300">
                  ›
                </span>
              )}
              {m.href && !ultima ? (
                <Link
                  href={m.href}
                  className="truncate font-medium text-slate-600 transition-colors hover:text-brand-700 hover:underline"
                >
                  {m.etiqueta}
                </Link>
              ) : (
                <span aria-current={ultima ? "page" : undefined} className="truncate font-medium text-slate-900">
                  {m.etiqueta}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
