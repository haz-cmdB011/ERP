-- Objetos que esta migración debe dejar en la base (los comprueba `npm run db:verificar`):
-- @verifica function public.puede_agregar_pasos_metal
-- @verifica function public.agregar_pasos_metal_produccion
--
-- A veces un mueble de Madera necesita sobre la marcha un proceso de Metal (p. ej. Soldadura). Cada usuario con
-- línea solo edita la suya (guardar_ruta_produccion con p_linea), así que hasta ahora solo el desarrollador podía
-- agregarlo. Decisión del área: lo pueden agregar el desarrollador y los ADMINISTRADORES de Madera (Rubén); el usuario
-- de Metal no agrega pasos de Madera. Solo se AGREGAN al final del carril de Metal: quitarlos, moverlos y asignarlos
-- sigue siendo del área de Metal.

-- Quién puede agregar pasos de Metal a la ruta de un mueble: el desarrollador (sin línea) o un administrador de
-- Producción de la línea de Madera.
create or replace function public.puede_agregar_pasos_metal()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_produccion() and exists (
    select 1 from public.perfiles p
    where p.id = auth.uid()
      and (p.linea_produccion is null
           or (p.rol = 'administrador' and p.linea_produccion = 'madera'))
  );
$$;

revoke all on function public.puede_agregar_pasos_metal() from public, anon;
grant execute on function public.puede_agregar_pasos_metal() to authenticated, service_role;

-- Agrega, en orden, pasos de Metal al final del carril de Metal del mueble completo. Exige la versión de la ruta
-- que se tenía abierta (como guardar_ruta_produccion) y devuelve la nueva.
create or replace function public.agregar_pasos_metal_produccion(
  p_item_id uuid,
  p_procesos text[],
  p_version_esperada integer
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_item record;
  v_version integer;
  v_proceso text;
  v_proc record;
  v_orden integer;
  v_metal integer;
  v_nombres text[] := '{}';
begin
  if not public.puede_agregar_pasos_metal() then
    raise exception 'Solo el administrador de Madera o el desarrollador agregan pasos de Metal.';
  end if;
  if p_procesos is null or cardinality(p_procesos) = 0 then
    raise exception 'Elige al menos un proceso de Metal.';
  end if;
  if p_version_esperada is null or p_version_esperada < 0 then
    raise exception 'Falta la versión de la ruta que tenías abierta.';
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

  perform public.asegurar_ruta_produccion(p_item_id);
  select version into v_version
    from public.rutas_produccion where planeacion_item_id = p_item_id
    for update;
  if v_version <> p_version_esperada then
    raise exception 'Alguien más cambió la ruta de este mueble mientras la editabas. Recarga la página y vuelve a hacer tus cambios.';
  end if;

  select count(*) into v_metal
    from public.pasos_ruta_produccion s
    where s.planeacion_item_id = p_item_id and s.retirado_en is null and s.parte_id is null
      and public.linea_de_proceso(s.proceso) = 'metal';
  if v_metal + cardinality(p_procesos) > 12 then
    raise exception 'La ruta de Metal no puede pasar de 12 pasos.';
  end if;

  -- Al final de todo: la ruta se numera Madera primero y Metal después, así que el último lugar es el de Metal.
  select coalesce(max(s.orden), 0) into v_orden
    from public.pasos_ruta_produccion s
    where s.planeacion_item_id = p_item_id and s.retirado_en is null and s.parte_id is null;

  foreach v_proceso in array p_procesos loop
    select pp.linea, pp.activo, pp.nombre into v_proc
      from public.procesos_produccion pp where pp.clave = v_proceso;
    if not found then
      raise exception 'El proceso "%" no existe.', v_proceso;
    end if;
    if v_proc.linea <> 'metal' then
      raise exception '% no es un proceso de Metal.', v_proc.nombre;
    end if;
    if not v_proc.activo then
      raise exception 'El proceso % está desactivado.', v_proc.nombre;
    end if;
    v_orden := v_orden + 1;
    insert into public.pasos_ruta_produccion (planeacion_item_id, parte_id, orden, proceso)
    values (p_item_id, null, v_orden, v_proceso);
    v_nombres := v_nombres || v_proc.nombre;
  end loop;

  update public.rutas_produccion
    set version = version + 1, actualizado_por = auth.uid(), actualizado_en = now()
    where planeacion_item_id = p_item_id
    returning version into v_version;

  insert into public.auditoria (usuario_id, tabla, registro_id, accion, detalle)
  values (auth.uid(), 'rutas_produccion', p_item_id, 'pasos_metal_agregados',
          jsonb_build_object(
            'numero_pedido', v_item.numero_pedido, 'item_code', v_item.item_code, 'modelo', v_item.modelo,
            'agregados', array_to_string(v_nombres, ' → '), 'version', v_version
          ));

  return v_version;
end;
$function$;

revoke all on function public.agregar_pasos_metal_produccion(uuid, text[], integer) from public, anon;
grant execute on function public.agregar_pasos_metal_produccion(uuid, text[], integer) to authenticated, service_role;

-- Para deshacer:
--   drop function public.agregar_pasos_metal_produccion(uuid, text[], integer);
--   drop function public.puede_agregar_pasos_metal();
