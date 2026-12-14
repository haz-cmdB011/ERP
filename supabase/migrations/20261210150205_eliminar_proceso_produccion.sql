-- Objetos que esta migración debe dejar en la base (los comprueba `npm run db:verificar`):
-- @verifica function public.eliminar_proceso_produccion
--
-- Eliminar un proceso de Producción que NUNCA se usó (un error al darlo de alta). Si ya está en alguna
-- ruta (aunque el paso se haya quitado), en una asignación, en un equipo o en el "Pasa por" de una parte, no
-- se borra: se desactiva, para no perder historial. Los 4 de siempre (es_base) nunca se borran. Queda en
-- `auditoria` quién lo borró y cómo se llamaba.

create or replace function public.eliminar_proceso_produccion(p_clave text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_proceso record;
  v_uso text;
begin
  if not public.is_produccion() then
    raise exception 'Solo Producción puede eliminar procesos.';
  end if;

  select * into v_proceso from public.procesos_produccion where clave = p_clave for update;
  if not found then
    raise exception 'Ese proceso ya no existe; recarga la página.';
  end if;
  if not public.puede_operar_linea(v_proceso.linea) then
    raise exception 'Ese proceso es de otra línea.';
  end if;
  if v_proceso.es_base then
    raise exception 'Los procesos de siempre (Armado, Barniz, Electrificación y Superficie Sólida) no se eliminan.';
  end if;

  v_uso := case
    when exists (select 1 from public.pasos_ruta_produccion s where s.proceso = p_clave) then 'una ruta'
    when exists (select 1 from public.asignaciones_produccion a where a.proceso = p_clave) then 'una asignación'
    when exists (select 1 from public.equipos_produccion e where p_clave = any (e.procesos)) then 'un equipo'
    when exists (select 1 from public.partes_despiece pd where p_clave = any (pd.procesos_omitidos)) then 'un despiece'
  end;
  if v_uso is not null then
    raise exception '"%" ya se usó en %; no se puede eliminar. Desactívalo para que ya no se ofrezca.',
      v_proceso.nombre, v_uso;
  end if;

  delete from public.procesos_produccion where clave = p_clave;

  insert into public.auditoria (usuario_id, tabla, registro_id, accion, detalle)
  values (auth.uid(), 'procesos_produccion', v_proceso.id, 'proceso_eliminado',
          jsonb_build_object('clave', p_clave, 'nombre', v_proceso.nombre, 'linea', v_proceso.linea));
end;
$function$;

revoke all on function public.eliminar_proceso_produccion(text) from public, anon;
grant execute on function public.eliminar_proceso_produccion(text) to authenticated, service_role;
