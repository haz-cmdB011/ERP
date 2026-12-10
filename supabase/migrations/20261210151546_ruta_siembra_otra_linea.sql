-- Objetos que esta migración debe dejar en la base (los comprueba `npm run db:verificar`):
-- @verifica function-contiene public.guardar_ruta_produccion arranca con su
--
-- Corrige lineas_madera_metal: la primera vez que un usuario con línea (p. ej. Rubén, Madera) guardaba la ruta de
-- un mueble, la función creaba el registro de la ruta antes de llamar a asegurar_ruta_produccion, así que la ruta
-- sugerida nunca se sembraba y un HÍBRIDO se quedaba sin pasos de Metal (o al revés). Ahora, en ese primer guardado,
-- se siembran los pasos sugeridos de la OTRA línea; los de la propia son los que se mandan. El desarrollador (sin
-- línea) manda la ruta completa, como antes. Solo cambia ese bloque; el resto es la versión vigente.

create or replace function public.guardar_ruta_produccion(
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
    -- Primera vez que se guarda la ruta del mueble: si quien guarda es de una línea, la otra línea arranca con su
    -- ruta sugerida (p. ej. Rubén libera un HÍBRIDO y Metal ya tiene sus pasos). Su propia línea es lo que manda.
    if v_editar is not null and p_parte_id is null then
      insert into public.pasos_ruta_produccion (planeacion_item_id, orden, proceso)
      select p_item_id, s.n, s.proceso
      from unnest(public.ruta_sugerida_produccion(p_item_id)) with ordinality as s(proceso, n)
      where public.linea_de_proceso(s.proceso) <> v_editar;
    end if;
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
