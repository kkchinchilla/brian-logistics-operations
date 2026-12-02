-- Increment 1.4.71: Brian-only logical deletion; historical identities remain readable.
BEGIN;
SELECT private.dashboard143_lock();
ALTER TABLE public.vehicles
 ADD COLUMN deleted_at timestamptz,
 ADD COLUMN deleted_by uuid,
 ADD COLUMN deletion_revision integer NOT NULL DEFAULT 0,
 ADD CONSTRAINT vehicles1471_deleted_state CHECK
  ((deleted_at IS NULL AND deleted_by IS NULL) OR (deleted_at IS NOT NULL AND deleted_by IS NOT NULL AND NOT active));

-- Keep the pre-existing editable columns, but reserve deletion metadata for the checked RPC.
REVOKE DELETE,UPDATE,INSERT ON public.vehicles FROM PUBLIC,anon,authenticated;
GRANT INSERT(id,plate_number,label,active,created_at),UPDATE(id,plate_number,label,active,created_at) ON public.vehicles TO authenticated;
DROP POLICY IF EXISTS vehicles_delete_dispatcher ON public.vehicles;

CREATE FUNCTION private.vehicle1471_revision_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.deleted_at IS NOT NULL OR NEW.deleted_by IS NOT NULL THEN RAISE EXCEPTION '新增車輛不能設定刪除狀態';END IF;
  NEW.deletion_revision:=0;
 ELSE
  IF OLD.deleted_at IS NOT NULL THEN RAISE EXCEPTION '此車輛已刪除，歷史資料不可由車輛編輯修改';END IF;
  NEW.deletion_revision:=OLD.deletion_revision+1;
 END IF;
 RETURN NEW;
END;$$;
CREATE TRIGGER vehicle1471_revision BEFORE INSERT OR UPDATE ON public.vehicles
 FOR EACH ROW EXECUTE FUNCTION private.vehicle1471_revision_guard();

-- Return every retained reference; only current/future bindings, reusable templates
-- and unclosed, non-cancelled operational records block deletion.
CREATE FUNCTION private.vehicle1471_references(p_vehicle bigint)
RETURNS TABLE(kind text,source text,record_id text,service_date date,driver_id uuid,blocking boolean)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT 'bindings','vehicle_owner_bindings',b.id::text,b.effective_from,b.driver_id,
  b.effective_to IS NULL OR b.effective_to>=(now() AT TIME ZONE 'Asia/Taipei')::date
 FROM public.vehicle_owner_bindings b WHERE b.vehicle_id=p_vehicle
 UNION ALL
 SELECT 'templates','driver_day_templates',t.driver_id::text,NULL::date,t.driver_id,true
 FROM public.driver_day_templates t WHERE EXISTS
  (SELECT 1 FROM jsonb_array_elements(t.rows) x WHERE x->>'vehicle_id'=p_vehicle::text)
 UNION ALL
 SELECT 'records','runs',r.id::text,r.service_date,r.driver_id,
  NOT private.dashboard146_is_closed(r.service_date) AND
  (r.status<>'cancelled' OR EXISTS(SELECT 1 FROM public.daily_run_observations o WHERE o.run_id=r.id))
 FROM public.runs r WHERE r.vehicle_id=p_vehicle
 UNION ALL
 SELECT 'records','daily_run_observations',o.id::text,r.service_date,o.driver_id,NOT private.dashboard146_is_closed(r.service_date)
 FROM public.daily_run_observations o JOIN public.runs r ON r.id=o.run_id WHERE o.actual_vehicle_id=p_vehicle
 UNION ALL
 SELECT 'records','daily_attendance_extra_trips',x.id::text,x.service_date,x.driver_id,
  x.status='active' AND NOT private.dashboard146_is_closed(x.service_date)
 FROM public.daily_attendance_extra_trips x WHERE x.actual_vehicle_id=p_vehicle
 UNION ALL
 SELECT 'records','trip_executions',e.id::text,e.service_date,e.driver_id,
  e.review_status<>'rejected' AND NOT private.dashboard146_is_closed(e.service_date)
 FROM public.trip_executions e WHERE e.vehicle_id=p_vehicle
 UNION ALL
 SELECT 'records','attendance_records',a.id::text,a.service_date,a.driver_id,
  a.review_status<>'rejected' AND NOT private.dashboard146_is_closed(a.service_date)
 FROM public.attendance_records a WHERE a.vehicle_id=p_vehicle
 UNION ALL
 SELECT 'records','expense_records',e.id::text,e.service_date,e.driver_id,NOT private.dashboard146_is_closed(e.service_date)
 FROM public.expense_records e WHERE e.vehicle_id=p_vehicle
 UNION ALL
 SELECT 'records','v055_run_work',w.id::text,w.service_date,w.driver_id,
  w.review_status<>'rejected' AND NOT private.dashboard146_is_closed(w.service_date)
 FROM public.v055_run_work w WHERE w.vehicle_id=p_vehicle
 UNION ALL
 SELECT 'records','v05512_execution_attribution_corrections',c.id::text,e.service_date,c.corrected_driver_id,
  NOT private.dashboard146_is_closed(e.service_date)
 FROM public.v05512_execution_attribution_corrections c JOIN public.trip_executions e ON e.id=c.execution_id
 WHERE c.original_vehicle_id=p_vehicle OR c.corrected_vehicle_id=p_vehicle
 UNION ALL
 SELECT 'records','attendance_change_requests',q.id::text,q.service_date,q.driver_id,
  q.status='pending' AND NOT private.dashboard146_is_closed(q.service_date)
 FROM public.attendance_change_requests q WHERE q.proposed_vehicle_id=p_vehicle;
$$;

CREATE FUNCTION private.vehicle1471_state(p_vehicle bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.vehicles%ROWTYPE;refs jsonb;result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT private.can_manage_finance() THEN RAISE EXCEPTION '只有 Brian 可以刪除車輛' USING ERRCODE='42501';END IF;
 SELECT * INTO v FROM public.vehicles WHERE id=p_vehicle;
 IF NOT FOUND THEN RAISE EXCEPTION '找不到此車輛，請重新載入清單';END IF;
 WITH r AS MATERIALIZED(SELECT * FROM private.vehicle1471_references(p_vehicle))
 SELECT jsonb_build_object(
  'blocked',EXISTS(SELECT 1 FROM r WHERE blocking),
  'counts',jsonb_build_object('bindings',(SELECT count(*) FROM r WHERE blocking AND kind='bindings'),
   'templates',(SELECT count(*) FROM r WHERE blocking AND kind='templates'),'records',(SELECT count(*) FROM r WHERE blocking AND kind='records')),
  'history_count',(SELECT count(*) FROM r WHERE NOT blocking),
  'items',coalesce((SELECT jsonb_agg(to_jsonb(d)) FROM
   (SELECT r.kind,r.source,r.record_id,r.service_date,r.driver_id,p.display_name AS driver_name
    FROM r LEFT JOIN public.profiles p ON p.id=r.driver_id WHERE r.blocking
    ORDER BY r.kind,r.service_date,r.source,r.record_id LIMIT 200) d),'[]'::jsonb)
 ) INTO result;
 RETURN result||jsonb_build_object('vehicle',jsonb_build_object('id',v.id,'plate_number',v.plate_number,
  'label',v.label,'revision',v.deletion_revision,'deleted',v.deleted_at IS NOT NULL));
END;$$;

CREATE FUNCTION private.vehicle1471_delete(p_vehicle bigint,p_expected_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.vehicles%ROWTYPE;s jsonb;
BEGIN
 PERFORM private.dashboard143_lock();
 IF auth.uid() IS NULL OR NOT private.can_manage_finance() THEN RAISE EXCEPTION '只有 Brian 可以刪除車輛' USING ERRCODE='42501';END IF;
 SELECT * INTO v FROM public.vehicles WHERE id=p_vehicle FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION '找不到此車輛，請重新載入清單';END IF;
 IF v.deleted_at IS NOT NULL THEN RETURN jsonb_build_object('deleted',true,'already_deleted',true,'id',v.id);END IF;
 IF v.deletion_revision IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION '車輛資料已變更，請重新檢查後再刪除' USING ERRCODE='40001';END IF;
 s:=private.vehicle1471_state(p_vehicle);
 IF (s->>'blocked')::boolean THEN RAISE EXCEPTION '此車輛仍有使用關聯，請重新檢查並處理後再刪除' USING ERRCODE='23503';END IF;
 UPDATE public.vehicles SET active=false,deleted_at=clock_timestamp(),deleted_by=auth.uid() WHERE id=p_vehicle;
 RETURN jsonb_build_object('deleted',true,'id',v.id,'history_count',s->'history_count');
END;$$;

CREATE FUNCTION public.dashboard_get_vehicle_deletion(p_vehicle_id bigint) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.vehicle1471_state(p_vehicle_id);$$;
CREATE FUNCTION public.dashboard_delete_vehicle(p_vehicle_id bigint,p_expected_revision integer) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.vehicle1471_delete(p_vehicle_id,p_expected_revision);$$;

-- All reference writers participate in the existing attendance transaction lock.
-- Deleted identities may still be read and unchanged historic rows may be amended;
-- they cannot become a new assignment, revived assignment, binding or template.
CREATE FUNCTION private.vehicle1471_reference_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE col text;vid bigint;n jsonb:=to_jsonb(NEW);o jsonb;changed boolean;
BEGIN
 IF TG_OP='UPDATE' THEN o:=to_jsonb(OLD);END IF;
 FOREACH col IN ARRAY TG_ARGV LOOP
  vid:=nullif(n->>col,'')::bigint;
  IF vid IS NULL OR NOT EXISTS(SELECT 1 FROM public.vehicles WHERE id=vid AND deleted_at IS NOT NULL) THEN CONTINUE;END IF;
  changed:=TG_OP='INSERT' OR n->col IS DISTINCT FROM o->col
   OR n->'service_date' IS DISTINCT FROM o->'service_date' OR n->'driver_id' IS DISTINCT FROM o->'driver_id'
   OR n->'run_id' IS DISTINCT FROM o->'run_id' OR n->'execution_id' IS DISTINCT FROM o->'execution_id'
   OR n->'effective_from' IS DISTINCT FROM o->'effective_from' OR n->'effective_to' IS DISTINCT FROM o->'effective_to'
   OR (o->>'status' IN ('cancelled','void') AND n->>'status' IS DISTINCT FROM o->>'status')
   OR (o->>'review_status'='rejected' AND n->>'review_status' IS DISTINCT FROM o->>'review_status');
  -- A retained assignment can still produce its own observation/execution after reopening.
  IF TG_OP='INSERT' AND TG_TABLE_NAME IN ('daily_run_observations','trip_executions')
   AND EXISTS(SELECT 1 FROM public.runs r WHERE r.id=(n->>'run_id')::bigint AND r.vehicle_id=vid
    AND r.driver_id=(n->>'driver_id')::uuid AND (n->>'service_date' IS NULL OR r.service_date=(n->>'service_date')::date))
  THEN changed:=false;END IF;
  -- A replacement reconciliation records identities already present in retained
  -- execution/work rows. Its immutable audit is not a new vehicle assignment.
  IF TG_OP='INSERT' AND TG_TABLE_NAME='v05512_execution_attribution_corrections'
   AND EXISTS(SELECT 1 FROM public.trip_executions e JOIN public.v055_run_work w ON w.run_id=e.run_id
    WHERE e.id=(n->>'execution_id')::bigint AND w.id=(n->>'replacement_work_id')::bigint
     AND e.vehicle_id=(n->>'original_vehicle_id')::bigint AND e.driver_id=(n->>'original_driver_id')::uuid
     AND w.vehicle_id=(n->>'corrected_vehicle_id')::bigint AND w.driver_id=(n->>'corrected_driver_id')::uuid
     AND (n->>'corrected_by')::uuid=auth.uid() AND (n->>'correction_transaction_id')::bigint=txid_current())
  THEN changed:=false;END IF;
  IF TG_OP='UPDATE' AND TG_TABLE_NAME='trip_executions'
   AND n->'run_id'=o->'run_id' AND n->'service_date'=o->'service_date'
   AND EXISTS(SELECT 1 FROM public.v05512_execution_attribution_corrections c
    WHERE c.execution_id=(o->>'id')::bigint AND c.original_vehicle_id=(o->>'vehicle_id')::bigint
     AND c.original_driver_id=(o->>'driver_id')::uuid AND c.corrected_vehicle_id=vid
     AND c.corrected_driver_id=(n->>'driver_id')::uuid AND c.corrected_by=auth.uid()
     AND c.correction_transaction_id=txid_current())
  THEN changed:=false;END IF;
  IF changed THEN RAISE EXCEPTION '車輛已刪除，請選擇其他車輛' USING ERRCODE='23503';END IF;
 END LOOP;
 RETURN NEW;
END;$$;
CREATE FUNCTION private.vehicle1471_template_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.rows) x JOIN public.vehicles v ON x->>'vehicle_id'=v.id::text WHERE v.deleted_at IS NOT NULL)
 THEN RAISE EXCEPTION '範本使用的車輛已刪除，請選擇其他車輛' USING ERRCODE='23503';END IF;
 RETURN NEW;
END;$$;
DO $$
DECLARE t text;cols text;
BEGIN
 FOREACH t IN ARRAY ARRAY['vehicles','vehicle_owner_bindings','driver_day_templates','runs','daily_run_observations',
 'daily_attendance_extra_trips','trip_executions','attendance_records','expense_records','v055_run_work',
 'v05512_execution_attribution_corrections','attendance_change_requests'] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=('public.'||t)::regclass AND tgname='aaa_dashboard143_statement_lock') THEN
   EXECUTE format('CREATE TRIGGER aaa_dashboard143_statement_lock BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION private.dashboard143_statement_lock()',t);
  END IF;
  IF t IN ('vehicles','driver_day_templates') THEN CONTINUE;END IF;
  cols:=CASE WHEN t IN ('daily_run_observations','daily_attendance_extra_trips') THEN '''actual_vehicle_id'''
   WHEN t='attendance_change_requests' THEN '''proposed_vehicle_id'''
   WHEN t='v05512_execution_attribution_corrections' THEN '''original_vehicle_id'',''corrected_vehicle_id'''
   ELSE '''vehicle_id''' END;
  EXECUTE format('CREATE TRIGGER aab_vehicle1471_reference BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION private.vehicle1471_reference_guard(%s)',t,cols);
 END LOOP;
END;$$;
CREATE TRIGGER aab_vehicle1471_template BEFORE INSERT OR UPDATE ON public.driver_day_templates
 FOR EACH ROW EXECUTE FUNCTION private.vehicle1471_template_guard();

REVOKE ALL ON FUNCTION private.vehicle1471_revision_guard(),private.vehicle1471_references(bigint),
 private.vehicle1471_state(bigint),private.vehicle1471_delete(bigint,integer),private.vehicle1471_reference_guard(),
 private.vehicle1471_template_guard(),public.dashboard_get_vehicle_deletion(bigint),public.dashboard_delete_vehicle(bigint,integer)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.vehicle1471_state(bigint),private.vehicle1471_delete(bigint,integer),
 public.dashboard_get_vehicle_deletion(bigint),public.dashboard_delete_vehicle(bigint,integer) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
