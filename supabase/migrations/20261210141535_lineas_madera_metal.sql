-- Objetos que esta migración debe dejar en la base (los comprueba `npm run db:verificar`):
-- @verifica table public.procesos_produccion
-- @verifica policy public.procesos_produccion.select_procesos_produccion
-- @verifica function public.guardar_proceso_produccion
-- @verifica function public.linea_de_proceso
-- @verifica function public.linea_produccion_actual
-- @verifica function public.puede_operar_linea
-- @verifica column public.perfiles.linea_produccion
-- @verifica constraint public.perfiles.perfiles_linea_produccion_check
-- @verifica function-contiene public.protect_perfiles_privileged_fields linea_produccion
-- @verifica column public.equipos_produccion.linea
-- @verifica trigger public.equipos_produccion.trg_validar_procesos_equipo
-- @verifica trigger public.partes_despiece.trg_validar_procesos_omitidos
-- @verifica constraint public.asignaciones_produccion.asignaciones_produccion_proceso_fkey
-- @verifica constraint public.pasos_ruta_produccion.pasos_ruta_produccion_proceso_fkey
-- @verifica trigger public.asignaciones_produccion.trg_linea_asignacion
-- @verifica trigger public.entregas_produccion.trg_linea_entrega
-- @verifica trigger public.entregas_partes_produccion.trg_linea_entrega_parte
-- @verifica function-contiene public.crear_asignacion_produccion procesos_produccion
-- @verifica function-contiene public.crear_asignacion_produccion linea_de_proceso
-- @verifica function-contiene public.guardar_despiece_produccion procesos_produccion
-- @verifica function-contiene public.guardar_ruta_produccion p_linea
-- @verifica function-contiene public.ruta_sugerida_produccion metal
-- @verifica function-contiene public.piezas_listas_revision_final linea
-- @verifica function-contiene public.siguiente_paso_revision_final desde_linea
-- @verifica policy public.equipos_produccion.produccion_insert_equipos_produccion
-- @verifica policy public.equipos_produccion.produccion_update_equipos_produccion
--
-- Líneas Madera y Metal en Producción.
--
-- Hasta ahora Producción solo conocía Madera: 4 procesos fijos (Armado, Barniz, Electrificación y
-- Superficie Sólida) escritos en CHECKs y en las funciones. Ya trabaja también el área de Metal, así que:
--
--   · Los procesos pasan a un CATÁLOGO (`procesos_produccion`) que se llena desde la app; cada proceso es
--     de una línea, `madera` o `metal`. Los 4 de siempre quedan como Madera con la misma clave, así que
--     nada de lo guardado cambia.
--   · Cada usuario de Producción (administrador o trabajador) tiene su línea (`perfiles.linea_produccion`)
--     y solo opera la suya; el desarrollador (sin línea) opera las dos. Las demás áreas no tienen línea.
--   · Cada equipo es de una línea (`equipos_produccion.linea`) y solo hace procesos de esa línea.
--   · La ruta de un mueble sigue siendo una lista, pero cada línea es un CARRIL: el "paso anterior" de un
--     paso es el anterior de su misma línea, así Metal y Madera avanzan en paralelo. La revisión final
--     espera el último paso de cada línea que la ruta lleve.
--   · `guardar_ruta_produccion` recibe la línea que se edita (`p_linea`): un usuario con línea solo
--     reemplaza los pasos de la suya y los de la otra se conservan. Se guardan Madera primero y Metal
--     después; el orden solo importa dentro de cada línea.
--
-- Lo que se escribe lo controla la base (RPC, políticas y triggers de abajo). Lo que se VE se filtra en la
-- app: la lectura sigue con `is_staff()` para no romper vistas ni reportes que juntan todo.
--
-- El cobro (Estimaciones) no cambia: Barniz → Acabados, Armado → Armado y Electrificación siguen igual y los
-- procesos de Metal no se cobran (las funciones de cobro ya ignoran cualquier otro proceso).
--
-- Las funciones que solo cambian en una o dos líneas se parchan sobre su versión VIGENTE en la base
-- (pg_get_functiondef + regexp_replace), como migraciones anteriores; si el texto esperado ya no está, la
-- migración se detiene en lugar de dejar la función a medias.

-- ── 1. Catálogo de procesos ───────────────────────────────────────────────────────────
create table public.procesos_produccion (
  clave text primary key check (clave ~ '^[a-z][a-z0-9_]{1,39}$'),
  nombre text not null check (char_length(btrim(nombre)) between 1 and 40),
  linea text not null check (linea in ('madera', 'metal')),
  orden integer not null default 0,
  activo boolean not null default true,
  es_base boolean not null default false,
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  creado_en timestamptz not null default now()
);

comment on table public.procesos_produccion is
  'Procesos de Producción por línea (madera / metal). Los 4 de base (es_base) son los de siempre; los demás se dan de alta desde la app con guardar_proceso_produccion.';

create unique index procesos_produccion_nombre_key
  on public.procesos_produccion (linea, lower(btrim(nombre)));
create index idx_procesos_produccion_creado_por on public.procesos_produccion (creado_por);

alter table public.procesos_produccion enable row level security;

create policy select_procesos_produccion on public.procesos_produccion
  for select to authenticated using ((select public.is_staff()));

-- El orden es el de la ruta sugerida de Madera (Armado → S.S. → Barniz → Electrificación).
insert into public.procesos_produccion (clave, nombre, linea, orden, es_base, creado_por) values
  ('armado', 'Armado', 'madera', 1, true, null),
  ('superficie_solida', 'Superficie Sólida', 'madera', 2, true, null),
  ('barniz', 'Barniz', 'madera', 3, true, null),
  ('electrificacion', 'Electrificación', 'madera', 4, true, null);

create or replace function public.linea_de_proceso(p_proceso text)
returns text
language sql
stable
set search_path = ''
as $$
  select linea from public.procesos_produccion where clave = p_proceso;
$$;

revoke all on function public.linea_de_proceso(text) from public, anon;
grant execute on function public.linea_de_proceso(text) to authenticated, service_role;

-- ── 2. Línea de cada usuario de Producción ────────────────────────────────────────────
alter table public.perfiles add column linea_produccion text;

alter table public.perfiles add constraint perfiles_linea_produccion_valida
  check (linea_produccion is null or linea_produccion in ('madera', 'metal'));

-- Hasta hoy todo Producción es Madera (Rubén).
update public.perfiles
  set linea_produccion = 'madera'
  where rol in ('administrador', 'trabajador') and area = 'produccion' and linea_produccion is null;

-- Un administrador o trabajador de Producción siempre tiene línea; nadie más la tiene.
alter table public.perfiles add constraint perfiles_linea_produccion_check
  check (
    (rol in ('administrador', 'trabajador') and area is not distinct from 'produccion'::public.area_tipo)
    = (linea_produccion is not null)
  );

create or replace function public.protect_perfiles_privileged_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not (public.is_admin() or auth.role() = 'service_role') then
    if new.rol is distinct from old.rol
       or new.area is distinct from old.area
       or new.contratista is distinct from old.contratista
       or new.areas_maquila is distinct from old.areas_maquila
       or new.linea_produccion is distinct from old.linea_produccion then
      raise exception 'Solo un administrador puede cambiar rol, área, contratista, áreas de maquila o línea de Producción';
    end if;
  end if;
  return new;
end;
$function$;

-- Línea de quien llama: null si no la tiene (desarrollador, otras áreas, procesos del servidor).
create or replace function public.linea_produccion_actual()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select linea_produccion from public.perfiles where id = auth.uid();
$$;

-- Quien no tiene línea opera las dos; quien la tiene, solo la suya.
create or replace function public.puede_operar_linea(p_linea text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.linea_produccion_actual() = p_linea, true);
$$;

revoke all on function public.linea_produccion_actual() from public, anon;
revoke all on function public.puede_operar_linea(text) from public, anon;
grant execute on function public.linea_produccion_actual() to authenticated, service_role;
grant execute on function public.puede_operar_linea(text) to authenticated, service_role;

-- ── 3. Alta y cambios de procesos ─────────────────────────────────────────────────────
-- Sin p_clave crea uno (la clave sale del nombre: minúsculas, sin acentos, con "_"; si ya existe se le
-- agrega un número). Con p_clave cambia su nombre, su orden o si está activo. Los de base no se
-- desactivan ni cambian de línea. Nunca se borra un proceso: las rutas y asignaciones lo usan.
create or replace function public.guardar_proceso_produccion(
  p_clave text,
  p_nombre text,
  p_linea text,
  p_activo boolean default true,
  p_orden integer default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_nombre text := btrim(coalesce(p_nombre, ''));
  v_actual record;
  v_base text;
  v_clave text;
  v_n integer := 1;
begin
  if not public.is_produccion() then
    raise exception 'Solo Producción puede cambiar los procesos.';
  end if;
  if p_linea is null or p_linea not in ('madera', 'metal') then
    raise exception 'Elige si el proceso es de Madera o de Metal.';
  end if;
  if not public.puede_operar_linea(p_linea) then
    raise exception 'Tu usuario no es de la línea de %.', case p_linea when 'metal' then 'Metal' else 'Madera' end;
  end if;
  if char_length(v_nombre) = 0 or char_length(v_nombre) > 40 then
    raise exception 'El nombre del proceso debe tener de 1 a 40 letras.';
  end if;
  if exists (
    select 1 from public.procesos_produccion pp
    where pp.linea = p_linea and lower(btrim(pp.nombre)) = lower(v_nombre)
      and pp.clave is distinct from p_clave
  ) then
    raise exception 'Ya hay un proceso "%" en esa línea.', v_nombre;
  end if;

  if nullif(btrim(coalesce(p_clave, '')), '') is null then
    v_base := lower(v_nombre);
    v_base := translate(v_base, 'áéíóúüñ', 'aeiouun');
    v_base := regexp_replace(v_base, '[^a-z0-9]+', '_', 'g');
    v_base := btrim(v_base, '_');
    if v_base !~ '^[a-z]' then
      v_base := 'p_' || v_base;
    end if;
    v_base := left(v_base, 34);
    if char_length(v_base) < 2 then
      v_base := 'proceso';
    end if;
    v_clave := v_base;
    while exists (select 1 from public.procesos_produccion where clave = v_clave) loop
      v_n := v_n + 1;
      v_clave := v_base || '_' || v_n;
    end loop;

    insert into public.procesos_produccion (clave, nombre, linea, orden, activo)
    values (
      v_clave, v_nombre, p_linea,
      coalesce(p_orden, (select coalesce(max(orden), 0) + 1 from public.procesos_produccion where linea = p_linea)),
      coalesce(p_activo, true)
    );

    insert into public.auditoria (usuario_id, tabla, registro_id, accion, detalle)
    values (auth.uid(), 'procesos_produccion', null, 'proceso_creado',
            jsonb_build_object('clave', v_clave, 'nombre', v_nombre, 'linea', p_linea));
    return v_clave;
  end if;

  select * into v_actual from public.procesos_produccion where clave = p_clave for update;
  if not found then
    raise exception 'Ese proceso ya no existe; recarga la página.';
  end if;
  if not public.puede_operar_linea(v_actual.linea) then
    raise exception 'Ese proceso es de otra línea.';
  end if;
  if v_actual.linea <> p_linea then
    raise exception 'Un proceso no cambia de línea; crea uno nuevo en la otra.';
  end if;
  if v_actual.es_base and not coalesce(p_activo, true) then
    raise exception 'Los procesos de siempre (Armado, Barniz, Electrificación y Superficie Sólida) no se desactivan.';
  end if;

  update public.procesos_produccion
    set nombre = v_nombre,
        activo = coalesce(p_activo, activo),
        orden = coalesce(p_orden, orden)
    where clave = p_clave;

  insert into public.auditoria (usuario_id, tabla, registro_id, accion, detalle)
  values (auth.uid(), 'procesos_produccion', null, 'proceso_cambiado',
          jsonb_build_object('clave', p_clave, 'antes', v_actual.nombre, 'nombre', v_nombre,
                             'activo', coalesce(p_activo, v_actual.activo), 'linea', p_linea));
  return p_clave;
end;
$function$;

revoke all on function public.guardar_proceso_produccion(text, text, text, boolean, integer) from public, anon;
grant execute on function public.guardar_proceso_produccion(text, text, text, boolean, integer) to authenticated, service_role;

-- ── 4. Las listas fijas pasan al catálogo ────────────────────────────────────────────
alter table public.asignaciones_produccion drop constraint asignaciones_produccion_proceso_check;
alter table public.asignaciones_produccion
  add constraint asignaciones_produccion_proceso_fkey
  foreign key (proceso) references public.procesos_produccion (clave);
create index if not exists idx_asignaciones_produccion_proceso on public.asignaciones_produccion (proceso);

alter table public.pasos_ruta_produccion drop constraint pasos_ruta_produccion_proceso_check;
alter table public.pasos_ruta_produccion
  add constraint pasos_ruta_produccion_proceso_fkey
  foreign key (proceso) references public.procesos_produccion (clave);
create index if not exists idx_pasos_ruta_produccion_proceso on public.pasos_ruta_produccion (proceso);

-- Equipos: cada uno es de una línea y solo hace procesos de esa línea.
alter table public.equipos_produccion
  add column linea text not null default 'madera' check (linea in ('madera', 'metal'));
alter table public.equipos_produccion drop constraint equipos_produccion_procesos_check;
alter table public.equipos_produccion
  add constraint equipos_produccion_procesos_check check (cardinality(procesos) > 0);

create or replace function public.trg_validar_procesos_equipo()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_proceso text;
  v_linea text;
begin
  foreach v_proceso in array new.procesos loop
    v_linea := public.linea_de_proceso(v_proceso);
    if v_linea is null then
      raise exception 'El proceso "%" no existe.', v_proceso;
    end if;
    if v_linea <> new.linea then
      raise exception 'El equipo es de %, pero "%" es un proceso de %.',
        case new.linea when 'metal' then 'Metal' else 'Madera' end, v_proceso,
        case v_linea when 'metal' then 'Metal' else 'Madera' end;
    end if;
  end loop;
  return new;
end;
$function$;

create trigger trg_validar_procesos_equipo
  before insert or update of procesos, linea on public.equipos_produccion
  for each row execute function public.trg_validar_procesos_equipo();

drop policy produccion_insert_equipos_produccion on public.equipos_produccion;
drop policy produccion_update_equipos_produccion on public.equipos_produccion;
create policy produccion_insert_equipos_produccion on public.equipos_produccion
  for insert to authenticated
  with check ((select public.is_produccion()) and public.puede_operar_linea(linea));
create policy produccion_update_equipos_produccion on public.equipos_produccion
  for update to authenticated
  using ((select public.is_produccion()) and public.puede_operar_linea(linea))
  with check ((select public.is_produccion()) and public.puede_operar_linea(linea));

-- Despiece: "Pasa por" solo acepta procesos que existan.
alter table public.partes_despiece drop constraint partes_despiece_procesos_omitidos_check;

create or replace function public.trg_validar_procesos_omitidos()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if exists (
    select 1 from unnest(coalesce(new.procesos_omitidos, '{}')) p
    where not exists (select 1 from public.procesos_produccion pp where pp.clave = p)
  ) then
    raise exception 'Uno de los procesos de "Pasa por" no existe.';
  end if;
  return new;
end;
$function$;

create trigger trg_validar_procesos_omitidos
  before insert or update of procesos_omitidos on public.partes_despiece
  for each row execute function public.trg_validar_procesos_omitidos();

-- ── 5. Cada quien escribe solo en su línea ───────────────────────────────────────────
-- Asignar, cancelar, entregar y reasignar pasan por estas tablas; los triggers cubren todas las RPC sin
-- tocar cada una. Quien no tiene línea (desarrollador, Calidad, el servidor) pasa.
create or replace function public.trg_linea_asignacion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_linea text := public.linea_de_proceso(new.proceso);
  v_linea_equipo text;
begin
  if tg_op = 'INSERT' or new.equipo_id is distinct from old.equipo_id then
    select linea into v_linea_equipo from public.equipos_produccion where id = new.equipo_id;
    if v_linea_equipo is distinct from v_linea then
      raise exception 'Ese equipo es de % y el proceso es de %.',
        case v_linea_equipo when 'metal' then 'Metal' else 'Madera' end,
        case v_linea when 'metal' then 'Metal' else 'Madera' end;
    end if;
  end if;
  if not public.puede_operar_linea(v_linea) then
    raise exception 'Ese proceso es de la línea de %; tu usuario es de otra línea.',
      case v_linea when 'metal' then 'Metal' else 'Madera' end;
  end if;
  return new;
end;
$function$;

create trigger trg_linea_asignacion
  before insert or update on public.asignaciones_produccion
  for each row execute function public.trg_linea_asignacion();

create or replace function public.trg_linea_entrega()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_linea text;
begin
  select public.linea_de_proceso(a.proceso) into v_linea
    from public.asignaciones_produccion a where a.id = new.asignacion_id;
  if not public.puede_operar_linea(v_linea) then
    raise exception 'Esa entrega es de la línea de %; tu usuario es de otra línea.',
      case v_linea when 'metal' then 'Metal' else 'Madera' end;
  end if;
  return new;
end;
$function$;

create trigger trg_linea_entrega
  before insert or update on public.entregas_produccion
  for each row execute function public.trg_linea_entrega();

create trigger trg_linea_entrega_parte
  before insert or update on public.entregas_partes_produccion
  for each row execute function public.trg_linea_entrega();

revoke all on function public.trg_linea_asignacion() from public, anon, authenticated;
revoke all on function public.trg_linea_entrega() from public, anon, authenticated;
revoke all on function public.trg_validar_procesos_equipo() from public, anon, authenticated;
revoke all on function public.trg_validar_procesos_omitidos() from public, anon, authenticated;

-- ── 6. Funciones que validaban contra la lista fija ──────────────────────────────────
do $migracion$
declare
  v_def text;
  v_nueva text;
begin
  -- crear_asignacion_produccion: proceso del catálogo y paso anterior de la misma línea.
  v_def := pg_get_functiondef(
    'public.crear_asignacion_produccion(uuid,uuid,text,numeric,date,text,text,uuid,uuid)'::regprocedure);
  v_nueva := regexp_replace(
    v_def,
    'or p_proceso not in \(''armado'', ''barniz'', ''electrificacion'', ''superficie_solida''\)',
    'or not exists (select 1 from public.procesos_produccion pp where pp.clave = p_proceso and pp.activo)');
  if v_nueva = v_def then
    raise exception 'crear_asignacion_produccion: no se encontró la lista fija de procesos.';
  end if;
  v_def := v_nueva;
  v_nueva := regexp_replace(
    v_def,
    's\.orden < v_paso\.orden(\s+)and s\.parte_id is not distinct from p_parte_id',
    's.orden < v_paso.orden\1and s.parte_id is not distinct from p_parte_id\1and public.linea_de_proceso(s.proceso) = public.linea_de_proceso(v_paso.proceso)');
  if v_nueva = v_def then
    raise exception 'crear_asignacion_produccion: no se encontró la búsqueda del paso anterior.';
  end if;
  execute v_nueva;

  -- guardar_despiece_produccion: "Pasa por" contra el catálogo.
  v_def := pg_get_functiondef('public.guardar_despiece_produccion'::regproc);
  v_nueva := regexp_replace(
    v_def,
    'where p not in \(''armado'', ''superficie_solida'', ''barniz'', ''electrificacion''\)',
    'where not exists (select 1 from public.procesos_produccion pp where pp.clave = p)');
  if v_nueva = v_def then
    raise exception 'guardar_despiece_produccion: no se encontró la lista fija de procesos.';
  end if;
  execute v_nueva;
end;
$migracion$;

-- ── 7. Ruta por carriles ──────────────────────────────────────────────────────────────
drop function public.guardar_ruta_produccion(uuid, jsonb, integer, uuid);

create function public.guardar_ruta_produccion(
  p_item_id uuid,
  p_pasos jsonb,
  p_version_esperada integer,
  p_parte_id uuid default null,
  p_linea text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_item record;
  v_parte record;
  v_version integer;
  v_paso jsonb;
  v_n integer := 0;
  v_id uuid;
  v_proceso text;
  v_proc record;
  v_existente record;
  v_ids uuid[] := '{}';
  v_quitado record;
  v_folio text;
  v_etiqueta text;
  v_con_asignaciones uuid[];
  v_orden_nuevo uuid[];
  v_tiene_partes boolean;
  v_nombre_parte text;
  v_linea_usuario text := public.linea_produccion_actual();
  v_editar text := p_linea;
  v_linea text;
  v_por_linea integer;
begin
  if not public.is_produccion() then
    raise exception 'Solo Producción puede cambiar la ruta.';
  end if;
  if p_version_esperada is null or p_version_esperada < 0 then
    raise exception 'Falta la versión de la ruta que tenías abierta.';
  end if;
  if v_editar is not null and v_editar not in ('madera', 'metal') then
    raise exception 'Línea no válida.';
  end if;
  -- Un usuario con línea solo cambia los pasos de la suya.
  if v_linea_usuario is not null then
    if v_editar is null then
      v_editar := v_linea_usuario;
    elsif v_editar <> v_linea_usuario then
      raise exception 'Solo puedes cambiar los pasos de %.',
        case v_linea_usuario when 'metal' then 'Metal' else 'Madera' end;
    end if;
  end if;

  select pi.id, pi.item_code, pi.modelo, pi.tipo_registro, pi.estado_liberacion,
         pi.eliminacion_solicitada_en, pi.estado_revision, pv.es_version_activa,
         p.numero_pedido, p.eliminado_en, p.cancelado_en
    into v_item
    from public.planeacion_items pi
    join public.pedido_versiones pv on pv.id = pi.pedido_version_id
    join public.pedidos p on p.id = pv.pedido_id
    where pi.id = p_item_id
    for update of pi;

  if not found then
    raise exception 'El ítem no existe.';
  end if;
  if v_item.tipo_registro <> 'MO' then
    raise exception 'La ruta es de los muebles (ítems padre), no de sus componentes.';
  end if;
  if not v_item.es_version_activa then
    raise exception 'El ítem es de una versión anterior del PM; cambia la ruta desde la versión activa.';
  end if;
  if v_item.estado_liberacion <> 'enviado_a_produccion' then
    raise exception 'El ítem % todavía no está liberado a producción.', v_item.item_code;
  end if;
  if v_item.eliminacion_solicitada_en is not null
     or v_item.estado_revision = 'cancelado'
     or v_item.eliminado_en is not null
     or v_item.cancelado_en is not null then
    raise exception 'El ítem % o su PM está cancelado o eliminado.', v_item.item_code;
  end if;

  if p_parte_id is not null then
    select pd.id, pd.descripcion into v_parte
      from public.partes_despiece pd
      where pd.id = p_parte_id and pd.planeacion_item_id = p_item_id and pd.retirada_en is null
      for update;
    if not found then
      raise exception 'Esa parte ya no está en el despiece del ítem %; recarga la página.', v_item.item_code;
    end if;
    v_nombre_parte := v_parte.descripcion;
  end if;
  v_tiene_partes := exists (
    select 1 from public.partes_despiece pd
    where pd.planeacion_item_id = p_item_id and pd.retirada_en is null
  );

  -- Una versión por mueble: cubre su ruta (las dos líneas) y las de sus partes.
  select version into v_version
    from public.rutas_produccion where planeacion_item_id = p_item_id
    for update;
  if coalesce(v_version, 0) <> p_version_esperada then
    raise exception 'Alguien más cambió la ruta de este mueble mientras la editabas. Recarga la página y vuelve a hacer tus cambios.';
  end if;

  if p_pasos is null or jsonb_typeof(p_pasos) <> 'array' then
    raise exception 'Formato de ruta no válido.';
  end if;

  if v_version is null then
    insert into public.rutas_produccion (planeacion_item_id, version)
    values (p_item_id, 0);
  end if;
  if p_parte_id is not null then
    update public.partes_despiece set ruta_guardada_en = now() where id = p_parte_id;
  end if;
  -- Las demás partes que nunca guardaron su ruta toman la sugerida.
  perform public.asegurar_ruta_produccion(p_item_id);

  for v_paso in select value from jsonb_array_elements(p_pasos) loop
    v_n := v_n + 1;
    if jsonb_typeof(v_paso) <> 'object' then
      raise exception 'Paso %: formato no válido.', v_n;
    end if;
    v_proceso := v_paso->>'proceso';
    select pp.linea, pp.activo, pp.nombre into v_proc
      from public.procesos_produccion pp where pp.clave = v_proceso;
    if v_proceso is null or not found then
      raise exception 'Paso %: proceso no válido.', v_n;
    end if;
    if v_editar is not null and v_proc.linea <> v_editar then
      raise exception 'Paso %: % es de %; aquí solo van pasos de %.', v_n, v_proc.nombre,
        case v_proc.linea when 'metal' then 'Metal' else 'Madera' end,
        case v_editar when 'metal' then 'Metal' else 'Madera' end;
    end if;
    if nullif(v_paso->>'id', '') is not null then
      if (v_paso->>'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'Paso %: no es válido.', v_n;
      end if;
      v_id := (v_paso->>'id')::uuid;
      if v_id = any(v_ids) then
        raise exception 'Paso %: se repite en la ruta.', v_n;
      end if;
      select s.proceso into v_existente
        from public.pasos_ruta_produccion s
        where s.id = v_id and s.planeacion_item_id = p_item_id and s.retirado_en is null
          and s.parte_id is not distinct from p_parte_id;
      if not found then
        raise exception 'Paso %: ya no está en la ruta. Recarga la página.', v_n;
      end if;
      if v_existente.proceso <> v_proceso then
        raise exception 'Paso %: un paso guardado no cambia de proceso; quítalo y agrega otro.', v_n;
      end if;
      v_ids := v_ids || v_id;
    elsif not v_proc.activo then
      raise exception 'Paso %: el proceso % está desactivado.', v_n, v_proc.nombre;
    end if;
  end loop;

  -- Hasta 12 pasos por línea.
  foreach v_linea in array array['madera', 'metal'] loop
    select count(*) into v_por_linea
      from jsonb_array_elements(p_pasos) e
      where public.linea_de_proceso(e.value->>'proceso') = v_linea;
    if v_por_linea > 12 then
      raise exception 'La ruta de % no puede pasar de 12 pasos.',
        case v_linea when 'metal' then 'Metal' else 'Madera' end;
    end if;
  end loop;

  -- Se quitan los pasos de las líneas que se editan que ya no vienen.
  for v_quitado in
    select s.id, s.orden, s.proceso
    from public.pasos_ruta_produccion s
    where s.planeacion_item_id = p_item_id and s.retirado_en is null
      and s.parte_id is not distinct from p_parte_id
      and (v_editar is null or public.linea_de_proceso(s.proceso) = v_editar)
      and not (s.id = any(v_ids))
    order by s.orden
  loop
    if exists (
      select 1 from public.asignaciones_produccion a
      where a.paso_id = v_quitado.id and a.cancelada_en is null
    ) then
      raise exception 'El paso % (%) tiene asignaciones; cancélalas antes de quitarlo de la ruta.',
        v_quitado.orden, v_quitado.proceso;
    end if;
    select r.folio into v_folio
      from public.revisiones_finales_calidad r
      where r.paso_retrabajo_id = v_quitado.id and not r.aprobado
      limit 1;
    if found then
      raise exception 'La revisión final (%) regresó piezas al paso % (%) que faltan por reasignar; reasígnalas antes de quitarlo de la ruta.',
        v_folio, v_quitado.orden, v_quitado.proceso;
    end if;
    update public.pasos_ruta_produccion
      set retirado_en = now(), retirado_por = auth.uid()
      where id = v_quitado.id;
  end loop;

  -- Dentro de cada línea, los pasos con asignaciones vigentes no cambian de orden entre sí (lo listo y
  -- lo adelantado dependen de su paso anterior); los demás se mueven libres.
  foreach v_linea in array array['madera', 'metal'] loop
    continue when v_editar is not null and v_linea <> v_editar;
    select coalesce(array_agg(s.id order by s.orden), '{}') into v_con_asignaciones
      from public.pasos_ruta_produccion s
      where s.planeacion_item_id = p_item_id and s.retirado_en is null
        and s.parte_id is not distinct from p_parte_id
        and public.linea_de_proceso(s.proceso) = v_linea
        and exists (
          select 1 from public.asignaciones_produccion a
          where a.paso_id = s.id and a.cancelada_en is null
        );
    select coalesce(array_agg(x.id order by x.n), '{}') into v_orden_nuevo
      from (
        select nullif(e.value->>'id', '')::uuid as id, e.n
        from jsonb_array_elements(p_pasos) with ordinality as e(value, n)
      ) x
      where x.id = any (v_con_asignaciones);
    if v_orden_nuevo <> v_con_asignaciones then
      raise exception 'Los pasos con asignaciones no cambian de orden entre sí; mueve solo los pasos sin asignar.';
    end if;
  end loop;

  -- Se numera todo otra vez: Madera primero y Metal después. Las líneas que no se editan conservan sus
  -- pasos y su orden.
  update public.pasos_ruta_produccion
    set orden = orden + 1000
    where planeacion_item_id = p_item_id and retirado_en is null
      and parte_id is not distinct from p_parte_id;

  v_n := 0;
  foreach v_linea in array array['madera', 'metal'] loop
    if v_editar is null or v_linea = v_editar then
      for v_paso in
        select e.value from jsonb_array_elements(p_pasos) with ordinality as e(value, k)
        where public.linea_de_proceso(e.value->>'proceso') = v_linea
        order by e.k
      loop
        v_n := v_n + 1;
        if nullif(v_paso->>'id', '') is not null then
          update public.pasos_ruta_produccion set orden = v_n where id = (v_paso->>'id')::uuid;
        else
          insert into public.pasos_ruta_produccion (planeacion_item_id, parte_id, orden, proceso)
          values (p_item_id, p_parte_id, v_n, v_paso->>'proceso');
        end if;
      end loop;
    else
      for v_existente in
        select s.id from public.pasos_ruta_produccion s
        where s.planeacion_item_id = p_item_id and s.retirado_en is null
          and s.parte_id is not distinct from p_parte_id
          and public.linea_de_proceso(s.proceso) = v_linea
        order by s.orden
      loop
        v_n := v_n + 1;
        update public.pasos_ruta_produccion set orden = v_n where id = v_existente.id;
      end loop;
    end if;
  end loop;

  -- Una parte puede no llevar procesos; el mueble completo, solo si tiene partes.
  if v_n = 0 and p_parte_id is null and not v_tiene_partes then
    raise exception 'La ruta necesita al menos un paso.';
  end if;

  update public.rutas_produccion
    set version = version + 1, actualizado_por = auth.uid(), actualizado_en = now()
    where planeacion_item_id = p_item_id
    returning version into v_version;

  select string_agg(pp.nombre, ' → ' order by s.orden)
    into v_etiqueta
    from public.pasos_ruta_produccion s
    join public.procesos_produccion pp on pp.clave = s.proceso
    where s.planeacion_item_id = p_item_id and s.retirado_en is null
      and s.parte_id is not distinct from p_parte_id;

  insert into public.auditoria (usuario_id, tabla, registro_id, accion, detalle)
  values (auth.uid(), 'rutas_produccion', p_item_id, 'ruta_guardada',
          jsonb_build_object(
            'numero_pedido', v_item.numero_pedido, 'item_code', v_item.item_code,
            'modelo', v_item.modelo, 'parte', v_nombre_parte, 'linea', v_editar,
            'ruta', coalesce(v_etiqueta, '(sin pasos)'), 'version', v_version
          ));

  return v_version;
end;
$function$;

revoke all on function public.guardar_ruta_produccion(uuid, jsonb, integer, uuid, text) from public, anon;
grant execute on function public.guardar_ruta_produccion(uuid, jsonb, integer, uuid, text) to authenticated, service_role;

-- Ruta sugerida: Madera como siempre (salvo un mueble solo de METAL) y, si el mueble es de METAL o
-- HÍBRIDO, los procesos de Metal activos en su orden. Mientras no haya procesos de Metal, un mueble de
-- METAL sigue tomando la de Madera para no quedarse sin ruta.
create or replace function public.ruta_sugerida_produccion(p_item_id uuid)
returns text[]
language sql
stable
set search_path = ''
as $$
  with m as (
    select upper(btrim(coalesce(pi.tipo_material, ''))) as material
    from public.planeacion_items pi where pi.id = p_item_id
  ),
  metal as (
    select coalesce(array_agg(pp.clave order by pp.orden, pp.clave), '{}'::text[]) as pasos
    from public.procesos_produccion pp
    where pp.linea = 'metal' and pp.activo
  ),
  madera as (
    select array['armado']
      || case when public.admite_superficie_solida(p_item_id) then array['superficie_solida'] else '{}'::text[] end
      || array['barniz']
      || case when public.admite_electrificacion(p_item_id) then array['electrificacion'] else '{}'::text[] end
      as pasos
  )
  select
    case
      when coalesce((select material from m), '') = 'METAL' and cardinality((select pasos from metal)) > 0
        then '{}'::text[]
      else (select pasos from madera)
    end
    || case
      when coalesce((select material from m), '') in ('METAL', 'HIBRIDO') then (select pasos from metal)
      else '{}'::text[]
    end;
$$;

-- Revisión final: lo que alcanza el último paso de CADA línea de la ruta del mueble (lo menor).
create or replace function public.piezas_listas_revision_final(p_item_id uuid)
returns numeric
language sql
stable
set search_path = ''
as $function$
  -- Ya no usa procesos_omitidos: cada parte tiene su propia ruta. Con líneas (lineas_madera_metal),
  -- el mueble está listo cuando lo está el último paso de cada línea que lleve.
  with ultimos as (
    select distinct on (pp.linea) s.id
    from public.pasos_ruta_produccion s
    join public.procesos_produccion pp on pp.clave = s.proceso
    where s.planeacion_item_id = p_item_id and s.retirado_en is null and s.parte_id is null
    order by pp.linea, s.orden desc
  ),
  l as (
    select a.parte_id, a.paso_id, l.cantidad - l.rechazadas as n
    from public.lotes_calidad l
    join public.asignaciones_produccion a on a.id = l.asignacion_id
    where a.planeacion_item_id = p_item_id and a.cancelada_en is null and l.vigente
  )
  select case
    when exists (select 1 from ultimos) then
      (select min(coalesce((select sum(l.n) from l where l.parte_id is null and l.paso_id = u.id), 0))
       from ultimos u)
    else coalesce(public.muebles_por_partes(p_item_id, (
      select jsonb_object_agg(t.paso_id, t.n)
      from (
        select paso_id, sum(n) as n from l
        where parte_id is not null and paso_id is not null
        group by paso_id
      ) t
    )), 0)
  end;
$function$;

-- Lo que Calidad regresa en la revisión final sigue la ruta de SU línea desde el paso al que regresó.
create or replace function public.siguiente_paso_revision_final(p_revision_id uuid)
returns table(paso_id uuid, orden integer, proceso text, reasignado numeric, listo numeric, parte_id uuid, objetivo numeric)
language sql
stable
set search_path = ''
as $function$
  with r as (
    select x.id, x.cantidad, x.planeacion_item_id, s.orden as desde, s.parte_id as desde_parte,
      public.linea_de_proceso(s.proceso) as desde_linea
    from public.revisiones_finales_calidad x
    join public.pasos_ruta_produccion s on s.id = x.paso_retrabajo_id and s.retirado_en is null
    where x.id = p_revision_id and not x.aprobado
  ),
  seq as (
    select s.id, s.orden, s.proceso, s.parte_id,
      case when s.parte_id is null then 1 else 0 end as grupo,
      r.cantidad * coalesce(pd.piezas_por_mueble, 1) as objetivo,
      coalesce(pd.piezas_por_mueble, 1) as ppm
    from r
    join public.pasos_ruta_produccion s
      on s.planeacion_item_id = r.planeacion_item_id and s.retirado_en is null
    left join public.partes_despiece pd on pd.id = s.parte_id
    where (r.desde_parte is not null and s.parte_id = r.desde_parte and s.orden >= r.desde)
       or (s.parte_id is null
           and public.linea_de_proceso(s.proceso) = r.desde_linea
           and (r.desde_parte is not null or s.orden >= r.desde))
  ),
  pasos as (
    select q.*,
      lag(q.id) over (order by q.grupo, q.orden) as anterior,
      lag(q.ppm) over (order by q.grupo, q.orden) as ppm_anterior,
      coalesce((
        select sum(a.cantidad) from public.asignaciones_produccion a
        where a.revision_final_rechazo_id = p_revision_id and a.paso_id = q.id
          and a.cancelada_en is null and a.informe_rechazo_id is null
      ), 0) as reasignado
    from seq q
  )
  select p.id, p.orden, p.proceso, p.reasignado,
         case when p.anterior is null then p.objetivo
              else trunc(coalesce((
                select sum(e.cantidad)
                from public.asignaciones_produccion a
                join public.entregas_produccion e on e.asignacion_id = a.id
                where a.revision_final_rechazo_id = p_revision_id and a.paso_id = p.anterior
                  and a.cancelada_en is null and a.informe_rechazo_id is null
                  and e.anulada_en is null and e.rechazada_en is null and e.verificada_en is not null
              ), 0) / p.ppm_anterior * p.ppm, 2)
         end,
         p.parte_id, p.objetivo
  from pasos p
  where p.reasignado < p.objetivo
  order by p.grupo, p.orden
  limit 1;
$function$;

-- ── Para deshacer (solo si se cierra el PR sin fusionar y ya se aplicó) ────────────────
-- Antes: npm run db:respaldo. Las asignaciones o pasos con procesos de Metal impiden volver a los CHECK
-- fijos: hay que cancelarlos o borrarlos primero. Pasos, en orden:
--   1. drop trigger trg_linea_asignacion, trg_linea_entrega, trg_linea_entrega_parte,
--      trg_validar_procesos_equipo, trg_validar_procesos_omitidos y sus funciones.
--   2. Recrear guardar_ruta_produccion(uuid, jsonb, integer, uuid) desde
--      20261105155803_ruta_por_mueble_completo.sql (versión vigente antes de esta) y borrar la de 5 argumentos.
--   3. Volver a parchar crear_asignacion_produccion y guardar_despiece_produccion a la lista fija.
--   4. Recrear ruta_sugerida_produccion, piezas_listas_revision_final y siguiente_paso_revision_final
--      desde 20261026190235_rutas_por_parte.sql.
--   5. Quitar las FK de proceso, volver a poner los 4 CHECK, quitar equipos_produccion.linea,
--      perfiles.linea_produccion (y sus constraints), y drop table procesos_produccion.
--   6. Restaurar protect_perfiles_privileged_fields y las políticas de equipos_produccion.
