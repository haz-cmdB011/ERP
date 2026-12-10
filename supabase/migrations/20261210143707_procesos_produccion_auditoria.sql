-- Objetos que esta migración debe dejar en la base (los comprueba `npm run db:verificar`):
-- @verifica column public.procesos_produccion.id
-- @verifica function-contiene public.guardar_proceso_produccion v_id
--
-- Corrige lineas_madera_metal: guardar_proceso_produccion escribía en `auditoria` con registro_id null, y esa
-- columna es uuid obligatoria, así que dar de alta o cambiar un proceso fallaba ("null value in column
-- registro_id"). Cada proceso tiene ahora su propio id (uuid) y la auditoría lo usa. La llave sigue siendo
-- `clave`: rutas, asignaciones y equipos no cambian.

alter table public.procesos_produccion
  add column id uuid not null default gen_random_uuid();
alter table public.procesos_produccion
  add constraint procesos_produccion_id_key unique (id);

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
  v_id uuid;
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
    )
    returning id into v_id;

    insert into public.auditoria (usuario_id, tabla, registro_id, accion, detalle)
    values (auth.uid(), 'procesos_produccion', v_id, 'proceso_creado',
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
  values (auth.uid(), 'procesos_produccion', v_actual.id, 'proceso_cambiado',
          jsonb_build_object('clave', p_clave, 'antes', v_actual.nombre, 'nombre', v_nombre,
                             'activo', coalesce(p_activo, v_actual.activo), 'linea', p_linea));
  return p_clave;
end;
$function$;

revoke all on function public.guardar_proceso_produccion(text, text, text, boolean, integer) from public, anon;
grant execute on function public.guardar_proceso_produccion(text, text, text, boolean, integer) to authenticated, service_role;
