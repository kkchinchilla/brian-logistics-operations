-- Increment 1.4.73: Brian can remove any route from the catalog without erasing work.
BEGIN;
SELECT private.dashboard143_lock();
ALTER TABLE public.routes
 ADD COLUMN deleted_at timestamptz,
 ADD COLUMN deleted_by uuid,
 ADD COLUMN deletion_revision integer NOT NULL DEFAULT 0,
 ADD CONSTRAINT routes1473_deleted_state CHECK
  ((deleted_at IS NULL AND deleted_by IS NULL) OR (deleted_at IS NOT NULL AND deleted_by IS NOT NULL AND NOT active));

REVOKE DELETE,UPDATE,INSERT ON public.routes FROM PUBLIC,anon,authenticated;
GRANT INSERT(id,route_name,active,created_at,temperature_zone,default_start_time,default_end_time,delivery_region_id),
 UPDATE(id,route_name,active,created_at,temperature_zone,default_start_time,default_end_time,delivery_region_id)
 ON public.routes TO authenticated;
DROP POLICY IF EXISTS routes_delete_dispatcher ON public.routes;

CREATE FUNCTION private.route1473_revision_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.deleted_at IS NOT NULL OR NEW.deleted_by IS NOT NULL THEN RAISE EXCEPTION '新增路線不能設定刪除狀態';END IF;
  NEW.deletion_revision:=0;
 ELSE
  -- Shared temperature-zone renaming already propagates to every route. Keep that
  -- behavior, while protecting the deleted identity and forbidding reactivation.
  IF OLD.deleted_at IS NOT NULL AND
   (to_jsonb(NEW)-'temperature_zone'-'deletion_revision') IS DISTINCT FROM
   (to_jsonb(OLD)-'temperature_zone'-'deletion_revision')
  THEN RAISE EXCEPTION '此路線已刪除，無法編輯或重新啟用';END IF;
  NEW.deletion_revision:=OLD.deletion_revision+1;
  IF NEW.deleted_at IS NOT NULL THEN NEW.active:=false;END IF;
 END IF;
 RETURN NEW;
END;$$;
CREATE TRIGGER route1473_revision BEFORE INSERT OR UPDATE ON public.routes
 FOR EACH ROW EXECUTE FUNCTION private.route1473_revision_guard();

CREATE FUNCTION private.route1473_state(p_route bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.routes%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR NOT private.can_manage_finance() THEN RAISE EXCEPTION '只有 Brian 可以刪除路線' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM public.routes WHERE id=p_route;
 IF NOT FOUND THEN RAISE EXCEPTION '找不到此路線，請重新載入列表';END IF;
 RETURN jsonb_build_object('route',jsonb_build_object('id',r.id,'route_name',r.route_name,'temperature_zone',r.temperature_zone,
  'revision',r.deletion_revision,'deleted',r.deleted_at IS NOT NULL),'counts',jsonb_build_object(
   'runs',(SELECT count(*) FROM public.runs WHERE route_id=p_route AND status<>'cancelled'),
   'templates',(SELECT count(*) FROM public.driver_day_templates t WHERE EXISTS
    (SELECT 1 FROM jsonb_array_elements(t.rows) x WHERE x->>'route_id'=p_route::text))));
END;$$;

CREATE FUNCTION private.route1473_delete(p_route bigint,p_expected_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.routes%ROWTYPE;
BEGIN
 PERFORM private.dashboard143_lock();
 IF auth.uid() IS NULL OR NOT private.can_manage_finance() THEN RAISE EXCEPTION '只有 Brian 可以刪除路線' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM public.routes WHERE id=p_route FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION '找不到此路線，請重新載入列表';END IF;
 IF r.deleted_at IS NOT NULL THEN RETURN jsonb_build_object('deleted',true,'already_deleted',true,'id',r.id);END IF;
 IF r.deletion_revision IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION '路線資料已變更，請重新檢查後再刪除' USING ERRCODE='40001';END IF;
 -- The revision trigger sets active=false. Updating only deletion metadata avoids
 -- revalidating incomplete legacy route fields; Brian can delete those rows too.
 UPDATE public.routes SET deleted_at=clock_timestamp(),deleted_by=auth.uid() WHERE id=p_route;
 RETURN jsonb_build_object('deleted',true,'id',r.id);
END;$$;
CREATE FUNCTION public.dashboard_get_route_deletion(p_route_id bigint) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.route1473_state(p_route_id);$$;
CREATE FUNCTION public.dashboard_delete_route(p_route_id bigint,p_expected_revision integer) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.route1473_delete(p_route_id,p_expected_revision);$$;

-- Existing assignments can be completed, corrected and closed. A deleted route
-- cannot be assigned to a new trip, copied to another date or revived after cancellation.
CREATE FUNCTION private.route1473_reference_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE rid bigint;n jsonb:=to_jsonb(NEW);o jsonb;changed boolean;
BEGIN
 rid:=nullif(n->>TG_ARGV[0],'')::bigint;
 IF rid IS NULL OR NOT EXISTS(SELECT 1 FROM public.routes WHERE id=rid AND deleted_at IS NOT NULL) THEN RETURN NEW;END IF;
 IF TG_OP='UPDATE' THEN o:=to_jsonb(OLD);END IF;
 changed:=TG_OP='INSERT' OR n->TG_ARGV[0] IS DISTINCT FROM o->TG_ARGV[0]
  OR n->'service_date' IS DISTINCT FROM o->'service_date' OR n->'run_id' IS DISTINCT FROM o->'run_id'
  OR (o->>'status' IN ('cancelled','void') AND n->>'status' IS DISTINCT FROM o->>'status')
  OR (o->>'review_status'='rejected' AND n->>'review_status' IS DISTINCT FROM o->>'review_status');
 IF TG_OP='INSERT' AND TG_TABLE_NAME IN ('daily_run_observations','trip_executions')
  AND EXISTS(SELECT 1 FROM public.runs r WHERE r.id=(n->>'run_id')::bigint AND r.route_id=rid
   AND (n->>'service_date' IS NULL OR r.service_date=(n->>'service_date')::date))
 THEN changed:=false;END IF;
 IF changed THEN RAISE EXCEPTION '路線已刪除，請選擇其他路線' USING ERRCODE='23503';END IF;
 RETURN NEW;
END;$$;
CREATE FUNCTION private.route1473_template_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.rows) x JOIN public.routes r ON x->>'route_id'=r.id::text WHERE r.deleted_at IS NOT NULL)
 THEN RAISE EXCEPTION '範本使用的路線已刪除，請更換路線後再儲存';END IF;
 RETURN NEW;
END;$$;
DO $$
DECLARE t text;col text;
BEGIN
 FOREACH t IN ARRAY ARRAY['routes','driver_day_templates','runs','daily_run_observations',
 'daily_attendance_extra_trips','trip_executions','attendance_records','attendance_change_requests'] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=('public.'||t)::regclass AND tgname='aaa_dashboard143_statement_lock') THEN
   EXECUTE format('CREATE TRIGGER aaa_dashboard143_statement_lock BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION private.dashboard143_statement_lock()',t);
  END IF;
  IF t IN ('routes','driver_day_templates') THEN CONTINUE;END IF;
  col:=CASE WHEN t IN ('daily_run_observations','daily_attendance_extra_trips') THEN 'actual_route_id'
   WHEN t='attendance_change_requests' THEN 'proposed_route_id' ELSE 'route_id' END;
  EXECUTE format('CREATE TRIGGER aab_route1473_reference BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION private.route1473_reference_guard(%L)',t,col);
 END LOOP;
END;$$;
CREATE TRIGGER aab_route1473_template BEFORE INSERT OR UPDATE ON public.driver_day_templates
 FOR EACH ROW EXECUTE FUNCTION private.route1473_template_guard();
-- payroll_rules, report_route_mappings and route_change_history deliberately keep
-- their route references. Deletion must not remove pricing/reporting/audit history.
REVOKE ALL ON FUNCTION private.route1473_revision_guard(),private.route1473_state(bigint),private.route1473_delete(bigint,integer),
 private.route1473_reference_guard(),private.route1473_template_guard(),public.dashboard_get_route_deletion(bigint),public.dashboard_delete_route(bigint,integer)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.route1473_state(bigint),private.route1473_delete(bigint,integer),
 public.dashboard_get_route_deletion(bigint),public.dashboard_delete_route(bigint,integer) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
