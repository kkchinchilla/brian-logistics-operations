-- Increment 1.4.75: independent named day templates; reuse deleted plate numbers.
-- Retained IDs, dispatch records, snapshots and existing driver templates stay intact.
BEGIN;
SELECT private.dashboard143_lock();

-- Uniqueness applies to undeleted vehicles (including temporarily inactive ones).
-- A new vehicle gets a new ID; no historical reference is reassigned.
ALTER TABLE public.vehicles DROP CONSTRAINT vehicles_plate_number_key;
CREATE UNIQUE INDEX vehicles_plate_number_current_key ON public.vehicles(plate_number) WHERE deleted_at IS NULL;

-- Keep the existing table and policies so deletion guards and usage counts include
-- both kinds of template. Existing driver-keyed API clients remain compatible.
ALTER TABLE public.driver_day_templates ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid(), ADD COLUMN name text;
ALTER TABLE public.driver_day_templates DROP CONSTRAINT driver_day_templates_pkey;
ALTER TABLE public.driver_day_templates ALTER COLUMN driver_id DROP NOT NULL;
ALTER TABLE public.driver_day_templates ADD PRIMARY KEY(id), ADD UNIQUE(driver_id),
 ADD CONSTRAINT template1475_name CHECK(driver_id IS NOT NULL OR (name IS NOT NULL AND length(btrim(name)) BETWEEN 1 AND 60));

CREATE FUNCTION private.template1475_save(p_id uuid,p_name text,p_rows jsonb,p_expected_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.driver_day_templates%ROWTYPE;clean jsonb;
BEGIN
 PERFORM private.dashboard143_lock();PERFORM private.dashboard143_require_dispatcher();
 IF p_id IS NULL OR p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION '請填寫範本名稱（1–60 字）';END IF;
 SELECT * INTO t FROM public.driver_day_templates WHERE id=p_id FOR UPDATE;
 IF t.driver_id IS NOT NULL THEN RAISE EXCEPTION '此範本已綁定司機，請另存共用範本';END IF;
 IF p_expected_revision IS DISTINCT FROM coalesce(t.revision,0) THEN RAISE EXCEPTION '範本已被其他人更新，請重新載入' USING ERRCODE='40001';END IF;
 clean:=private.dashboard143_normalize_rows(p_rows);
 INSERT INTO public.driver_day_templates(id,name,driver_id,rows,revision,updated_by)
 VALUES(p_id,btrim(p_name),NULL,clean,1,auth.uid()) ON CONFLICT(id) DO UPDATE
 SET name=excluded.name,rows=excluded.rows,revision=public.driver_day_templates.revision+1,updated_at=now(),updated_by=auth.uid() RETURNING * INTO t;
 RETURN to_jsonb(t);
END;$$;
CREATE FUNCTION public.dashboard_save_shared_day_template(p_id uuid,p_name text,p_rows jsonb,p_expected_revision integer) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.template1475_save(p_id,p_name,p_rows,p_expected_revision); $$;

-- One shared implementation preserves the existing atomic apply/conflict/retry rules.
CREATE OR REPLACE FUNCTION private.template1475_apply(p_template_id uuid, p_driver_id uuid, p_template_revision integer, p_dates date[], p_expected_days jsonb, p_overwrite boolean, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE t public.driver_day_templates%ROWTYPE;batch public.attendance_template_batches%ROWTYPE;
 d date;s public.attendance_driver_days%ROWTYPE;clean jsonb;x jsonb;r public.runs%ROWTYPE;
 request jsonb;result jsonb;applied jsonb:='[]';skipped jsonb:='[]';why text;cat text;lim integer;need integer;
BEGIN
 PERFORM private.dashboard143_lock();PERFORM private.dashboard143_require_dispatcher();PERFORM private.dashboard143_require_driver(p_driver_id);
 IF p_request_id IS NULL OR p_template_revision IS NULL OR p_dates IS NULL OR cardinality(p_dates)<1
  OR cardinality(p_dates)>366 OR array_position(p_dates,NULL) IS NOT NULL OR p_overwrite IS NULL
  OR p_expected_days IS NULL OR jsonb_typeof(p_expected_days)<>'object'
 THEN RAISE EXCEPTION '請選取日期（單次最多 366 天）並重新載入預覽';END IF;
 request:=jsonb_build_object('driver',p_driver_id,'revision',p_template_revision,'dates',(SELECT jsonb_agg(z.selected_date ORDER BY z.selected_date) FROM (SELECT DISTINCT unnest(p_dates) selected_date) z),
  'expected',p_expected_days,'overwrite',p_overwrite);
 IF p_template_id IS NOT NULL THEN request:=request||jsonb_build_object('template_id',p_template_id);END IF;
 SELECT * INTO batch FROM public.attendance_template_batches WHERE request_id=p_request_id;
 IF FOUND THEN
  IF batch.actor_id<>auth.uid() OR batch.request_payload<>request THEN RAISE EXCEPTION '此請求識別碼已用於另一筆操作';END IF;
  RETURN batch.result; -- retry after a lost response cannot duplicate runs
 END IF;
 SELECT * INTO t FROM public.driver_day_templates WHERE
  (p_template_id IS NULL AND driver_id=p_driver_id) OR (p_template_id IS NOT NULL AND id=p_template_id AND driver_id IS NULL) FOR UPDATE;
 IF NOT FOUND OR t.revision<>p_template_revision THEN RAISE EXCEPTION '範本已被更新，請重新載入後再套用';END IF;
 clean:=private.dashboard143_normalize_rows(t.rows);
 FOR d IN SELECT DISTINCT unnest(p_dates) ORDER BY 1 LOOP
  SELECT * INTO s FROM public.attendance_driver_days WHERE service_date=d AND driver_id=p_driver_id FOR UPDATE;
  why:=NULL;
  IF EXISTS(SELECT 1 FROM public.daily_attendance_closeouts WHERE service_date=d AND closed_at IS NOT NULL) THEN why:='已結案';
  ELSIF coalesce(s.is_leave,false) THEN why:='休假';
  ELSIF EXISTS(SELECT 1 FROM public.attendance_duty_entries WHERE service_date=d AND driver_id=p_driver_id AND status='active') THEN why:='保留跟車／學習，請從出勤表調整';
  ELSIF EXISTS(SELECT 1 FROM public.v055_standby_shifts WHERE service_date=d AND driver_id=p_driver_id AND review_status<>'rejected') THEN why:='保留值班，請從出勤表調整';
  ELSIF NOT p_overwrite AND (coalesce(s.has_plan_exception,false) OR (s.template_revision IS NULL AND private.dashboard143_has_runs(d,p_driver_id))) THEN why:='保留單日調整';
  ELSIF EXISTS(SELECT 1 FROM public.runs WHERE service_date=d AND driver_id=p_driver_id AND status::text NOT IN ('assigned','cancelled'))
   OR EXISTS(SELECT 1 FROM public.trip_executions e LEFT JOIN public.runs er ON er.id=e.run_id
    WHERE (e.service_date=d AND e.driver_id=p_driver_id) OR (er.service_date=d AND er.driver_id=p_driver_id)) THEN why:='已有實際執行或送審紀錄';
  ELSIF private.dashboard143_has_special_links(d,p_driver_id) THEN why:='保留特殊勤務關聯的預排';
  ELSIF EXISTS(SELECT 1 FROM public.runs WHERE service_date=d AND driver_id=p_driver_id AND status::text<>'cancelled' AND attendance_category IS NULL) THEN why:='有未分類預排，請先指定欄位';
  ELSIF EXISTS(SELECT 1 FROM public.daily_attendance_extra_trips WHERE service_date=d AND driver_id=p_driver_id AND status='active') THEN why:='保留臨時實際趟次，請先人工確認';
  END IF;
  IF why IS NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(clean) item
   WHERE (item->>'slot_index')::integer > coalesce((SELECT slot_count FROM public.daily_attendance_slot_counts
    WHERE service_date=d AND category=item->>'category'),private.attendance_board_default(d,item->>'category')))
  THEN why:='欄數不足，請 Brian 在表格設定調整當日欄數';END IF;
  IF why IS NOT NULL THEN skipped:=skipped||jsonb_build_array(jsonb_build_object('date',d,'reason',why));CONTINUE;END IF;
  IF coalesce(p_expected_days->>d::text,'')!~'^[0-9]+$' OR (p_expected_days->>d::text)::integer<>coalesce(s.revision,0)
  THEN RAISE EXCEPTION '日期 % 已被更新；本批未寫入，請重新載入日期後再試',d;END IF;
  PERFORM private.dashboard143_open_day(d);
  -- Preserve each existing run ID (and its observations). Cancelling first avoids
  -- false conflicts while replacing two routes whose order has changed.
  UPDATE public.runs SET status='cancelled' WHERE service_date=d AND driver_id=p_driver_id AND status::text='assigned';
  FOR x IN SELECT value FROM jsonb_array_elements(clean) LOOP
   SELECT * INTO r FROM public.runs q WHERE q.service_date=d AND q.driver_id=p_driver_id
    AND q.attendance_category=x->>'category' AND q.attendance_slot_index=(x->>'slot_index')::integer
    ORDER BY EXISTS(SELECT 1 FROM public.daily_run_observations o WHERE o.run_id=q.id) DESC,q.id DESC LIMIT 1 FOR UPDATE;
   PERFORM private.dashboard143_check_conflict(d,p_driver_id,(x->>'vehicle_id')::bigint,(x->>'route_id')::bigint,r.id);
   IF r.id IS NULL THEN
    INSERT INTO public.runs(service_date,driver_id,route_id,vehicle_id,is_rental,status,attendance_category,attendance_slot_index)
    VALUES(d,p_driver_id,(x->>'route_id')::bigint,(x->>'vehicle_id')::bigint,(x->>'is_rental')::boolean,'assigned',x->>'category',(x->>'slot_index')::integer);
   ELSE
    UPDATE public.runs SET route_id=(x->>'route_id')::bigint,vehicle_id=(x->>'vehicle_id')::bigint,
     is_rental=(x->>'is_rental')::boolean,status='assigned' WHERE id=r.id;
   END IF;
  END LOOP;
  INSERT INTO public.attendance_driver_days(service_date,driver_id,revision,has_plan_exception,template_revision,applied_rows,updated_by)
   VALUES(d,p_driver_id,1,false,t.revision,clean,auth.uid()) ON CONFLICT(service_date,driver_id) DO UPDATE SET
   revision=public.attendance_driver_days.revision+1,has_plan_exception=false,template_revision=t.revision,applied_rows=clean,updated_at=now(),updated_by=auth.uid();
  applied:=applied||jsonb_build_array(d);
 END LOOP;
 result:=jsonb_build_object('request_id',p_request_id,'applied_dates',applied,'skipped',skipped,'template_revision',t.revision);
 INSERT INTO public.attendance_template_batches(request_id,driver_id,actor_id,request_payload,result) VALUES(p_request_id,p_driver_id,auth.uid(),request,result);
 RETURN result;
END;$function$
;

CREATE OR REPLACE FUNCTION public.dashboard_apply_day_template(p_driver_id uuid,p_template_revision integer,p_dates date[],p_expected_days jsonb,p_overwrite boolean,p_request_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.template1475_apply(NULL,p_driver_id,p_template_revision,p_dates,p_expected_days,p_overwrite,p_request_id); $$;
CREATE FUNCTION public.dashboard_apply_shared_day_template(p_template_id uuid,p_driver_id uuid,p_template_revision integer,p_dates date[],p_expected_days jsonb,p_overwrite boolean,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF p_template_id IS NULL THEN RAISE EXCEPTION '請選擇共用範本';END IF;
 RETURN private.template1475_apply(p_template_id,p_driver_id,p_template_revision,p_dates,p_expected_days,p_overwrite,p_request_id);
END;$$;
CREATE OR REPLACE FUNCTION private.vehicle1471_references(p_vehicle bigint)
RETURNS TABLE(kind text,source text,record_id text,service_date date,driver_id uuid,blocking boolean)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT 'bindings','vehicle_owner_bindings',b.id::text,b.effective_from,b.driver_id,
  b.effective_to IS NULL OR b.effective_to>=(now() AT TIME ZONE 'Asia/Taipei')::date
 FROM public.vehicle_owner_bindings b WHERE b.vehicle_id=p_vehicle
 UNION ALL
 SELECT 'templates','driver_day_templates',coalesce(t.driver_id,t.id)::text,NULL::date,t.driver_id,true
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

REVOKE ALL ON FUNCTION private.template1475_save(uuid,text,jsonb,integer),private.template1475_apply(uuid,uuid,integer,date[],jsonb,boolean,uuid),
 public.dashboard_save_shared_day_template(uuid,text,jsonb,integer),public.dashboard_apply_shared_day_template(uuid,uuid,integer,date[],jsonb,boolean,uuid)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.template1475_save(uuid,text,jsonb,integer),private.template1475_apply(uuid,uuid,integer,date[],jsonb,boolean,uuid),
 public.dashboard_save_shared_day_template(uuid,text,jsonb,integer),public.dashboard_apply_shared_day_template(uuid,uuid,integer,date[],jsonb,boolean,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
