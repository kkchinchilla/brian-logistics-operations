-- Increment 1.4.79: assignment eligibility is separate from account permissions.
BEGIN;
SELECT private.dashboard143_lock();

-- Keep inactive identities for history, but never include the bound Brian account.
CREATE FUNCTION private.assignment1479_is_account(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_id AND role IN ('driver','dispatcher')
  AND id<>private.dashboard146_finance_owner());
$$;
CREATE FUNCTION private.assignment1479_accounts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM private.dashboard143_require_dispatcher();
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'display_name',display_name,'role',role,'active',active) ORDER BY id)
  FROM public.profiles WHERE private.assignment1479_is_account(id)),'[]'::jsonb);
END;$$;
CREATE FUNCTION public.dashboard_get_assignment_accounts() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT private.assignment1479_accounts(); $$;

CREATE OR REPLACE FUNCTION private.dashboard143_require_driver(p_driver uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT private.assignment1479_is_account(p_driver) OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_driver AND active)
 THEN RAISE EXCEPTION '請選擇已啟用的司機或主管（不含 Brian）';END IF;
END;$$;

-- Direct table writes must enforce the same new-assignment rule as the scheduling RPCs.
-- Editing an existing record does not reclassify its historical assignee.
CREATE FUNCTION private.assignment1479_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  PERFORM private.dashboard143_require_driver(NEW.driver_id);
 ELSIF NEW.driver_id IS DISTINCT FROM OLD.driver_id THEN
  PERFORM private.dashboard143_require_driver(NEW.driver_id);
 END IF;
 RETURN NEW;
END;$$;
CREATE TRIGGER aab_assignment1479_driver BEFORE INSERT OR UPDATE OF driver_id ON public.runs
 FOR EACH ROW EXECUTE FUNCTION private.assignment1479_guard();
CREATE TRIGGER aab_assignment1479_driver BEFORE INSERT OR UPDATE OF driver_id ON public.daily_attendance_extra_trips
 FOR EACH ROW EXECUTE FUNCTION private.assignment1479_guard();
CREATE TRIGGER aab_assignment1479_driver BEFORE INSERT OR UPDATE OF driver_id ON public.attendance_duty_entries
 FOR EACH ROW EXECUTE FUNCTION private.assignment1479_guard();

CREATE OR REPLACE FUNCTION private.attendance_driver_order_current()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT coalesce(array_agg(p.id ORDER BY array_position(v.driver_ids,p.id) NULLS LAST,p.id),'{}'::uuid[])
 FROM public.profiles p CROSS JOIN (SELECT driver_ids FROM private.attendance_driver_order_versions ORDER BY revision DESC LIMIT 1) v
 WHERE private.assignment1479_is_account(p.id);
$function$;

CREATE OR REPLACE FUNCTION private.attendance_driver_order_settings()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE ids uuid[];
BEGIN
 IF NOT private.can_manage_finance() THEN RAISE EXCEPTION '只有 Brian 可以調整司機順序' USING ERRCODE='42501';END IF;
 ids:=private.attendance_driver_order_current();
 RETURN jsonb_build_object('revision',(SELECT max(revision) FROM private.attendance_driver_order_versions),
  'drivers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'label',p.display_name,'active',p.active) ORDER BY array_position(ids,p.id))
   FROM public.profiles p WHERE private.assignment1479_is_account(p.id)),'[]'::jsonb));
END;$function$;

CREATE OR REPLACE FUNCTION private.attendance_driver_order_save(p_driver_ids uuid[], p_expected_revision integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE rev integer;roster uuid[];submitted uuid[];
BEGIN
 PERFORM private.dashboard143_lock();
 IF NOT private.can_manage_finance() THEN RAISE EXCEPTION '只有 Brian 可以調整司機順序' USING ERRCODE='42501';END IF;
 SELECT max(revision) INTO rev FROM private.attendance_driver_order_versions;
 IF p_expected_revision IS DISTINCT FROM rev THEN RAISE EXCEPTION '司機順序已變更，請重新載入後再試' USING ERRCODE='40001';END IF;
 IF p_driver_ids IS NULL OR coalesce(array_ndims(p_driver_ids),1)<>1 OR array_position(p_driver_ids,NULL) IS NOT NULL
  OR cardinality(p_driver_ids)<>(SELECT count(DISTINCT id) FROM unnest(p_driver_ids) d(id))
 THEN RAISE EXCEPTION '司機清單不可重複或留空，請重新載入';END IF;
 SELECT coalesce(array_agg(id ORDER BY id),'{}'::uuid[]) INTO roster FROM public.profiles WHERE private.assignment1479_is_account(id);
 SELECT coalesce(array_agg(id ORDER BY id),'{}'::uuid[]) INTO submitted FROM unnest(p_driver_ids) d(id);
 IF roster IS DISTINCT FROM submitted THEN RAISE EXCEPTION '司機名單已變更，請重新載入後再排序' USING ERRCODE='40001';END IF;
 INSERT INTO private.attendance_driver_order_versions(revision,driver_ids,changed_by) VALUES(rev+1,p_driver_ids,auth.uid());
 RETURN jsonb_build_object('revision',rev+1);
END;$function$;

CREATE OR REPLACE FUNCTION public.dashboard_save_extra_actual_trip(p_service_date date, p_driver_id uuid, p_category text, p_slot_index integer, p_route_id bigint, p_vehicle_id bigint, p_is_rental boolean, p_note text, p_expected_revision integer, p_void boolean DEFAULT false)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE old_rec public.daily_attendance_extra_trips%ROWTYPE; n integer; resulting_revision integer;
BEGIN
 PERFORM private.dashboard143_lock();
 IF NOT private.is_dispatcher() THEN RAISE EXCEPTION '司機新增、刪除或修改趟次須先送出申請，經調度員核准後生效' USING ERRCODE='42501';END IF;
 PERFORM private.dashboard143_open_day(p_service_date);
 IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active)
 THEN RAISE EXCEPTION '請使用有效帳號登入';END IF;
 IF NOT (SELECT private.is_dispatcher()) AND auth.uid()<>p_driver_id
 THEN RAISE EXCEPTION '只可填寫自己的出勤資料';END IF;
 IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=p_driver_id AND active AND private.assignment1479_is_account(id))
 THEN RAISE EXCEPTION '此司機帳號不存在或未啟用';END IF;
 IF p_service_date IS NULL OR p_category IS NULL OR NOT private.attendance_board_group_active(p_category)
    OR p_slot_index IS NULL OR p_slot_index NOT BETWEEN 1 AND 30
 THEN RAISE EXCEPTION '出勤類別或欄位錯誤';END IF;
 IF p_expected_revision IS NULL OR p_expected_revision<0 THEN RAISE EXCEPTION '編輯版本無效';END IF;
 IF length(COALESCE(p_note,''))>1000 THEN RAISE EXCEPTION '備註不可超過 1000 字';END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(20261019,pg_catalog.hashtext(p_service_date::text));
 IF EXISTS (SELECT 1 FROM public.daily_attendance_closeouts
   WHERE service_date=p_service_date AND closed_at IS NOT NULL)
 THEN RAISE EXCEPTION '此出勤日期已結案';END IF;
 SELECT COALESCE((SELECT slot_count FROM public.daily_attendance_slot_counts
    WHERE service_date=p_service_date AND category=p_category),
    private.attendance_board_default(p_service_date,p_category)) INTO n;
 IF p_slot_index>n THEN RAISE EXCEPTION '此欄位已被移除，請重新整理';END IF;
 IF EXISTS(SELECT 1 FROM public.runs
   WHERE service_date=p_service_date AND driver_id=p_driver_id
     AND attendance_category=p_category AND attendance_slot_index=p_slot_index
     AND (status::text<>'cancelled' OR EXISTS(SELECT 1 FROM public.daily_run_observations o WHERE o.run_id=public.runs.id)))
 THEN RAISE EXCEPTION '此欄位已有預排趟次，不能建立臨時趟次';END IF;
 SELECT * INTO old_rec FROM public.daily_attendance_extra_trips
  WHERE service_date=p_service_date AND driver_id=p_driver_id AND attendance_category=p_category
   AND attendance_slot_index=p_slot_index FOR UPDATE;
 IF p_expected_revision<>COALESCE(old_rec.revision,0)
 THEN RAISE EXCEPTION '資料已被其他人更新，請重新整理再編輯';END IF;
 IF old_rec.id IS NOT NULL AND NOT private.is_dispatcher()
 THEN RAISE EXCEPTION '司機修改既有趟次必須先送出變更申請，經主管核准後生效';END IF;
 IF COALESCE(p_void,false) AND old_rec.id IS NULL THEN RAISE EXCEPTION '找不到可撤銷的臨時趟次';END IF;
 IF COALESCE(p_void,false) AND NULLIF(btrim(COALESCE(p_note,'')),'') IS NULL
 THEN RAISE EXCEPTION '撤銷臨時趟次需填寫原因';END IF;
 IF NOT COALESCE(p_void,false) THEN
   IF p_route_id IS NULL OR p_vehicle_id IS NULL OR p_is_rental IS NULL
   THEN RAISE EXCEPTION '臨時趟次請填寫實際路線、車號及租車狀態';END IF;
   IF NOT EXISTS(SELECT 1 FROM public.routes WHERE id=p_route_id)
    OR NOT EXISTS(SELECT 1 FROM public.vehicles WHERE id=p_vehicle_id)
   THEN RAISE EXCEPTION '實際路線或車輛不存在';END IF;
 END IF;
 IF old_rec.id IS NULL THEN
  INSERT INTO public.daily_attendance_extra_trips
   (service_date,driver_id,attendance_category,attendance_slot_index,actual_route_id,
    actual_vehicle_id,is_rental,actual_note,status,created_by,updated_by)
  VALUES(p_service_date,p_driver_id,p_category,p_slot_index,p_route_id,p_vehicle_id,p_is_rental,
    COALESCE(p_note,''),'active',auth.uid(),auth.uid()) RETURNING revision INTO resulting_revision;
 ELSE
  UPDATE public.daily_attendance_extra_trips SET
    actual_route_id=CASE WHEN p_void THEN actual_route_id ELSE p_route_id END,
    actual_vehicle_id=CASE WHEN p_void THEN actual_vehicle_id ELSE p_vehicle_id END,
    is_rental=CASE WHEN p_void THEN is_rental ELSE p_is_rental END,
    actual_note=COALESCE(p_note,''),status=CASE WHEN p_void THEN 'void' ELSE 'active' END,
    revision=old_rec.revision+1,updated_at=now(),updated_by=auth.uid()
  WHERE id=old_rec.id RETURNING revision INTO resulting_revision;
 END IF;
 RETURN resulting_revision;
END;$function$;

CREATE OR REPLACE FUNCTION private.dashboard148_add_problem(p_date date, p_driver uuid, p_category text, p_slot integer, p_source_revision integer, p_route bigint, p_vehicle bigint)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE slots integer;x public.daily_attendance_extra_trips%ROWTYPE;
BEGIN
 IF EXISTS(SELECT 1 FROM public.attendance_duty_entries WHERE service_date=p_date AND driver_id=p_driver AND attendance_category=p_category AND attendance_slot_index=p_slot AND status='active') THEN RETURN '此欄位已有跟車／學習';END IF;
 IF EXISTS(SELECT 1 FROM public.v055_standby_shifts WHERE service_date=p_date AND driver_id=p_driver AND attendance_category=p_category AND attendance_slot_index=p_slot AND review_status<>'rejected') THEN RETURN '此欄位已有值班';END IF;
 IF p_date IS NULL OR p_category IS NULL OR NOT private.attendance_board_group_active(p_category) OR p_slot IS NULL OR p_slot NOT BETWEEN 1 AND 30
  OR p_source_revision IS NULL OR p_source_revision<0 THEN RETURN '出勤日期、類別、欄位或版本無效';END IF;
 IF private.dashboard146_is_closed(p_date) THEN RETURN '此日期已結案，請先由調度員填寫原因重新開啟';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_driver AND active AND private.assignment1479_is_account(id)) THEN RETURN '司機帳號未啟用';END IF;
 IF EXISTS(SELECT 1 FROM public.attendance_driver_days WHERE service_date=p_date AND driver_id=p_driver AND is_leave) THEN RETURN '此司機當日休假';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.routes WHERE id=p_route AND active) OR NOT EXISTS(SELECT 1 FROM public.vehicles WHERE id=p_vehicle AND active)
  THEN RETURN '路線或車輛已變更／停用，請重新送審';END IF;
 SELECT coalesce((SELECT slot_count FROM public.daily_attendance_slot_counts WHERE service_date=p_date AND category=p_category),private.attendance_board_default(p_date,p_category)) INTO slots;
 IF p_slot>slots THEN RETURN '此欄位已被移除，請重新整理';END IF;
 IF EXISTS(SELECT 1 FROM public.runs r WHERE service_date=p_date AND driver_id=p_driver AND attendance_category=p_category AND attendance_slot_index=p_slot
  AND (status<>'cancelled' OR EXISTS(SELECT 1 FROM public.daily_run_observations o WHERE o.run_id=r.id))) THEN RETURN '此欄位已有預排趟次，新增申請未套用';END IF;
 SELECT * INTO x FROM public.daily_attendance_extra_trips WHERE service_date=p_date AND driver_id=p_driver AND attendance_category=p_category AND attendance_slot_index=p_slot;
 IF x.status='active' OR coalesce(x.revision,0)<>p_source_revision THEN RETURN '此欄位的趟次已變更，請重新整理';END IF;
 RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.dashboard_rename_driver(p_driver uuid, p_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$BEGIN
 IF NOT (SELECT private.is_dispatcher()) THEN RAISE EXCEPTION '只有主管可修改司機姓名';END IF;
 IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 70 THEN RAISE EXCEPTION '請輸入司機姓名';END IF;
 UPDATE public.profiles SET display_name=btrim(p_name) WHERE id=p_driver AND private.assignment1479_is_account(id);
 IF NOT FOUND THEN RAISE EXCEPTION '找不到司機帳號';END IF;
END$function$;

CREATE OR REPLACE FUNCTION private.v055_validate_run_work()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare src public.runs%rowtype; active_stage text; src_start time; src_end time;
    src_range tsrange; conflict_id bigint; lock_a bigint; lock_b bigint;
begin
  if not private.is_dispatcher() then raise exception '只有主管可以登記支援、接替或跟車'; end if;
  if tg_op='UPDATE' then
    if row(new.run_id,new.service_date,new.kind,new.driver_id,new.vehicle_id,new.standby_shift_id,
           new.follow_stage_snapshot,new.replacement_payee,new.support_reference,new.note,new.recorded_by,new.created_at)
       is distinct from row(old.run_id,old.service_date,old.kind,old.driver_id,old.vehicle_id,old.standby_shift_id,
           old.follow_stage_snapshot,old.replacement_payee,old.support_reference,old.note,old.recorded_by,old.created_at) then
      raise exception '特殊勤務來源資料不可直接修改；請退回並新增';
    end if;
    if old.review_status <> 'pending' and new.review_status is distinct from old.review_status then
      raise exception '此勤務已審核，不可直接重複審核';
    end if;
    if new.review_status='confirmed' and old.review_status is distinct from new.review_status then
      if not exists (select 1 from public.trip_executions e join public.runs r on r.id=e.run_id
          where e.run_id=new.run_id and e.review_status='confirmed' and r.status='completed') then
        raise exception '原始配送趟次尚未完成且確認，不能核准此特殊勤務';
      end if;
      if new.standby_shift_id is not null and not exists(
        select 1 from public.v055_standby_shifts s where s.id=new.standby_shift_id and s.review_status<>'rejected') then
        raise exception '關聯值班已被退回，無法核准';
      end if;
    end if;
    if new.review_status is distinct from old.review_status then
      new.reviewed_by:=auth.uid();new.reviewed_at:=clock_timestamp();
    else
      new.reviewed_by:=old.reviewed_by;new.reviewed_at:=old.reviewed_at;
    end if;
    new.updated_at:=clock_timestamp();
    return new;
  end if;
  if new.review_status<>'pending' or new.reviewed_by is not null or new.reviewed_at is not null then
    raise exception '新特殊勤務必須先進入待審核狀態'; end if;
  new.recorded_by:=auth.uid();new.created_at:=clock_timestamp();
  select * into src from public.runs where id=new.run_id for share;
  if not found or src.status='cancelled' then raise exception '原始趟次不存在或已取消'; end if;
  new.service_date:=src.service_date;
  src_start:=src.planned_start_time;src_end:=src.planned_end_time;
  if src_start is null or src_end is null or src_start=src_end then
    raise exception '此趟次缺少有效的原始固定時段，請檢查歷史資料';
  end if;
  src_range:=tsrange(src.service_date+src_start,
    src.service_date+src_end+case when src_end<src_start then interval '1 day' else interval '0 days' end,'[)');
  if not exists (select 1 from public.profiles p where p.id=new.driver_id and private.assignment1479_is_account(p.id) and p.active) then
    raise exception '請選擇有效司機';
  end if;
  if new.kind='attached_support' then
    if new.driver_id<>src.driver_id or new.vehicle_id is distinct from src.vehicle_id then
      raise exception '附屬支援必須使用主線的同一位司機與車輛';
    end if;
    new.follow_stage_snapshot:=null;new.replacement_payee:=null;
    new.support_reference:=btrim(new.support_reference);
  elsif new.kind='breakdown_replacement' then
    if new.driver_id=src.driver_id or new.vehicle_id is null or new.vehicle_id=src.vehicle_id then
      raise exception '故障接替必須改派其他司機與其他車輛';
    end if;
    if new.replacement_payee not in ('replacement_only','both') or new.replacement_payee is null then
      raise exception '故障接替須選擇趟次歸屬（預設只計接替司機）';
    end if;
    new.follow_stage_snapshot:=null;new.support_reference:=null;
  elsif new.kind='follow_along' then
    if new.driver_id=src.driver_id or new.vehicle_id is distinct from src.vehicle_id then
      raise exception '跟車司機須不同於主線司機，並搭乘主線車輛';
    end if;
    select s.stage into active_stage from public.v055_driver_stages s
      where s.driver_id=new.driver_id and s.effective_from<=src.service_date
      order by s.effective_from desc limit 1;
    if active_stage is null then raise exception '請先設定跟車司機於配送當日的訓練／正式任職階段'; end if;
    new.follow_stage_snapshot:=active_stage;new.replacement_payee:=null;new.support_reference:=null;
    if new.standby_shift_id is not null then raise exception '跟車不可關聯值班班段'; end if;
  end if;
  -- If the driver has an overlapping standby shift, it must be explicitly
  -- associated. This avoids paying both standby and support for that shift.
  if new.kind in ('attached_support','breakdown_replacement')
     and new.standby_shift_id is null and exists(
        select 1 from public.v055_standby_shifts s
        where s.driver_id=new.driver_id and s.review_status<>'rejected' and s.start_time is not null and s.end_time is not null
          and tsrange(s.service_date+s.start_time,
              s.service_date+s.end_time+case when s.end_time<s.start_time then interval '1 day' else interval '0 days' end,'[)') && src_range)
  then raise exception '此司機有重疊值班班段，請明確選擇該班段以轉換支援'; end if;
  if new.standby_shift_id is not null then
    if not exists(select 1 from public.v055_standby_shifts s
      where s.id=new.standby_shift_id and s.driver_id=new.driver_id and s.start_time is not null and s.end_time is not null
        and s.review_status<>'rejected'
        and tsrange(s.service_date+s.start_time,
             s.service_date+s.end_time+case when s.end_time<s.start_time then interval '1 day' else interval '0 days' end,'[)') && src_range)
    then raise exception '關聯值班班段必須屬於同一司機並與此路線時段重疊'; end if;
  end if;
  -- A follow passenger or replacement driver cannot simultaneously drive another
  -- independent route. Attached support is explicitly nested in its parent.
  if new.kind in ('breakdown_replacement','follow_along') then
    lock_a:=pg_catalog.hashtextextended('dispatch-driver-'||new.driver_id::text,0);
    lock_b:=pg_catalog.hashtextextended('dispatch-vehicle-'||new.vehicle_id::text,0);
    perform pg_catalog.pg_advisory_xact_lock(least(lock_a,lock_b));
    if lock_a<>lock_b then perform pg_catalog.pg_advisory_xact_lock(greatest(lock_a,lock_b)); end if;
    select q.id into conflict_id from public.runs q
      join public.routes r on r.id=q.route_id
      where q.id<>src.id and q.driver_id=new.driver_id and q.status<>'cancelled'
        and coalesce(q.planned_start_time,r.default_start_time) is not null
        and coalesce(q.planned_end_time,r.default_end_time) is not null
        and tsrange(q.service_date+coalesce(q.planned_start_time,r.default_start_time),
          q.service_date+coalesce(q.planned_end_time,r.default_end_time)+
            case when coalesce(q.planned_end_time,r.default_end_time)<coalesce(q.planned_start_time,r.default_start_time)
            then interval '1 day' else interval '0 days' end,'[)') && src_range
      limit 1;
    if conflict_id is not null then raise exception '此司機已有衝突的獨立趟次 #%',conflict_id; end if;
    -- A separate replacement cannot use a vehicle on a different scheduled route.
    if new.kind='breakdown_replacement' then
      select q.id into conflict_id from public.runs q join public.routes r on r.id=q.route_id
        where q.id<>src.id and q.vehicle_id=new.vehicle_id and q.status<>'cancelled'
          and coalesce(q.planned_start_time,r.default_start_time) is not null
          and coalesce(q.planned_end_time,r.default_end_time) is not null
          and tsrange(q.service_date+coalesce(q.planned_start_time,r.default_start_time),
            q.service_date+coalesce(q.planned_end_time,r.default_end_time)+
            case when coalesce(q.planned_end_time,r.default_end_time)<coalesce(q.planned_start_time,r.default_start_time)
            then interval '1 day' else interval '0 days' end,'[)') && src_range limit 1;
      if conflict_id is not null then raise exception '接替車輛已有衝突趟次 #%',conflict_id; end if;
    end if;
    select w.id into conflict_id from public.v055_run_work w
      join public.runs q on q.id=w.run_id
      where w.review_status<>'rejected'
        and w.kind in ('follow_along','breakdown_replacement')
        and (w.driver_id=new.driver_id or (new.kind='breakdown_replacement' and w.kind='breakdown_replacement' and w.vehicle_id=new.vehicle_id))
        and tsrange(q.service_date+q.planned_start_time,
          q.service_date+q.planned_end_time+case when q.planned_end_time<q.planned_start_time then interval '1 day' else interval '0 days' end,'[)') && src_range
      limit 1;
    if conflict_id is not null then raise exception '司機或車輛已有重疊的跟車／接替勤務 #%',conflict_id; end if;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.v055_validate_stage()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_dispatcher() then raise exception '只有主管可以登記司機任職階段'; end if;
  if tg_op = 'UPDATE' then raise exception '任職階段紀錄不可修改，請新增新的生效日'; end if;
  new.created_by:=auth.uid();new.created_at:=clock_timestamp();
  if not exists (select 1 from public.profiles p where p.id=new.driver_id and private.assignment1479_is_account(p.id)) then
    raise exception '階段紀錄只能套用於司機';
  end if;
  return new;
end $function$;

REVOKE ALL ON FUNCTION private.assignment1479_is_account(uuid),private.assignment1479_accounts(),private.assignment1479_guard(),public.dashboard_get_assignment_accounts() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.assignment1479_is_account(uuid),private.assignment1479_accounts(),public.dashboard_get_assignment_accounts() TO authenticated;
-- Per-account effective-date history. Absence of a version means 計費＝是.
GRANT USAGE ON SCHEMA private TO service_role;
CREATE TABLE private.account_payroll_versions(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES public.profiles(id),
 enabled boolean NOT NULL DEFAULT true,
 effective_from date NOT NULL CHECK(effective_from BETWEEN DATE '1900-01-01' AND DATE '9998-12-31'),
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 changed_by uuid NOT NULL REFERENCES public.profiles(id)
);
ALTER TABLE private.account_payroll_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.account_payroll_versions FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE private.account_payroll_versions_id_seq FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX account_payroll_versions_lookup ON private.account_payroll_versions(account_id,effective_from DESC,id DESC);

-- Preserve all existing directory fields, including deployed retention metadata.
ALTER FUNCTION public.dashboard_account_directory(uuid) SET SCHEMA private;
ALTER FUNCTION private.dashboard_account_directory(uuid) RENAME TO account1479_directory_base;
REVOKE ALL ON FUNCTION private.account1479_directory_base(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION private.account1479_directory(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE accounts jsonb;
BEGIN
 accounts:=private.account1479_directory_base(p_actor);
 RETURN coalesce((SELECT jsonb_agg(item||jsonb_build_object(
  'payroll_enabled',coalesce((SELECT v.enabled FROM private.account_payroll_versions v WHERE v.account_id=(item->>'id')::uuid AND v.effective_from<=(now() AT TIME ZONE 'Asia/Taipei')::date ORDER BY v.effective_from DESC,v.id DESC LIMIT 1),true),
  'payroll_revision',(SELECT coalesce(max(v.id),0) FROM private.account_payroll_versions v WHERE v.account_id=(item->>'id')::uuid),
  'payroll_history',coalesce((SELECT jsonb_agg(jsonb_build_object('id',v.id,'enabled',v.enabled,'effective_from',v.effective_from,'changed_at',v.changed_at) ORDER BY v.effective_from DESC,v.id DESC) FROM private.account_payroll_versions v WHERE v.account_id=(item->>'id')::uuid),'[]'::jsonb)
 ) ORDER BY ordinal) FROM jsonb_array_elements(accounts) WITH ORDINALITY a(item,ordinal)),'[]'::jsonb);
END;$$;
CREATE FUNCTION public.dashboard_account_directory(p_actor uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT private.account1479_directory(p_actor); $$;
REVOKE ALL ON FUNCTION private.account1479_directory(uuid),public.dashboard_account_directory(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.account1479_directory(uuid),public.dashboard_account_directory(uuid) TO service_role;

CREATE FUNCTION private.account1479_save(p_actor uuid,p_target uuid,p_action text,p_name text,p_role text,
 p_payroll_enabled boolean,p_payroll_effective_from date,p_payroll_expected_revision bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE rev bigint;
BEGIN
 PERFORM private.dashboard143_lock();
 IF p_action IS NULL OR p_action NOT IN ('create','edit') THEN RAISE EXCEPTION '操作不正確';END IF;
 IF p_payroll_enabled IS NULL AND (p_payroll_effective_from IS NOT NULL OR p_payroll_expected_revision IS NOT NULL)
 THEN RAISE EXCEPTION '請指定計費狀態';END IF;
 IF p_payroll_enabled IS NOT NULL AND (p_payroll_effective_from IS NULL OR p_payroll_effective_from NOT BETWEEN DATE '1900-01-01' AND DATE '9998-12-31'
  OR p_payroll_expected_revision IS NULL OR p_payroll_expected_revision<0)
 THEN RAISE EXCEPTION '請指定有效的計費生效日及版本';END IF;
 -- Existing service-only mutation rechecks the bound owner and active Auth account,
 -- locks the target, protects the owner role and retains the account audit.
 PERFORM public.dashboard_account_apply(p_actor,p_target,p_action,p_name,p_role);
 IF p_payroll_enabled IS NOT NULL THEN
  SELECT coalesce(max(id),0) INTO rev FROM private.account_payroll_versions WHERE account_id=p_target;
  IF rev IS DISTINCT FROM p_payroll_expected_revision THEN RAISE EXCEPTION '計費設定已變更，請重新載入後再試' USING ERRCODE='40001';END IF;
  INSERT INTO private.account_payroll_versions(account_id,enabled,effective_from,changed_by)
   VALUES(p_target,p_payroll_enabled,p_payroll_effective_from,p_actor);
 END IF;
END;$$;
CREATE FUNCTION public.dashboard_account_save(p_actor uuid,p_target uuid,p_action text,p_name text,p_role text,
 p_payroll_enabled boolean DEFAULT NULL,p_payroll_effective_from date DEFAULT NULL,p_payroll_expected_revision bigint DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT private.account1479_save(p_actor,p_target,p_action,p_name,p_role,p_payroll_enabled,p_payroll_effective_from,p_payroll_expected_revision);
$$;
CREATE FUNCTION private.account1479_billing_rules(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT coalesce(private.can_manage_finance(),false) THEN RAISE EXCEPTION '僅 Brian 可查看計費資料' USING ERRCODE='42501';END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'account_id',account_id,'enabled',enabled,'effective_from',effective_from) ORDER BY effective_from,id)
  FROM private.account_payroll_versions WHERE effective_from<(p_month+INTERVAL '1 month')::date),'[]'::jsonb);
END;$$;
-- Pure lookup over the authorized report's rules, using each record's service date.
CREATE FUNCTION private.account1479_policy(p_rules jsonb,p_account text,p_date text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce((SELECT q FROM jsonb_array_elements(p_rules) q WHERE q->>'account_id'=p_account AND q->>'effective_from'<=p_date
  ORDER BY q->>'effective_from' DESC,(q->>'id')::bigint DESC LIMIT 1),'{"enabled":true,"id":0,"effective_from":null}'::jsonb);
$$;
CREATE FUNCTION private.account1479_month_status(p_rules jsonb,p_account text,p_month date) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 WITH boundaries AS (
  SELECT p_month::text AS day UNION SELECT q->>'effective_from' FROM jsonb_array_elements(p_rules) q
   WHERE q->>'account_id'=p_account AND (q->>'effective_from')::date>=p_month AND (q->>'effective_from')::date<(p_month+INTERVAL '1 month')::date
 ), states AS (SELECT DISTINCT (private.account1479_policy(p_rules,p_account,day)->>'enabled')::boolean enabled FROM boundaries)
 SELECT CASE WHEN count(*)>1 THEN 'mixed' WHEN bool_and(enabled) THEN 'yes' ELSE 'no' END FROM states;
$$;
REVOKE ALL ON FUNCTION private.account1479_save(uuid,uuid,text,text,text,boolean,date,bigint),public.dashboard_account_save(uuid,uuid,text,text,text,boolean,date,bigint),
 private.account1479_billing_rules(date),private.account1479_policy(jsonb,text,text),private.account1479_month_status(jsonb,text,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.account1479_save(uuid,uuid,text,text,text,boolean,date,bigint),public.dashboard_account_save(uuid,uuid,text,text,text,boolean,date,bigint) TO service_role;
GRANT EXECUTE ON FUNCTION private.account1479_billing_rules(date),private.account1479_policy(jsonb,text,text),private.account1479_month_status(jsonb,text,date) TO authenticated;


CREATE OR REPLACE FUNCTION public.dashboard_get_calculated_payroll(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE billing jsonb;paid boolean;b jsonb;f jsonb;d record;x record;r jsonb;rate jsonb;parts jsonb;line jsonb;
 lines jsonb:='[]';issues jsonb:='[]';driver_issues jsonb;summaries jsonb:='[]';counts jsonb;
 amount numeric;subtotal numeric;valid boolean;code text;message text;label text;k text;date_text text;
BEGIN
 IF NOT coalesce(private.can_manage_finance(),false) THEN RAISE EXCEPTION '僅 Brian 可查看月度報表';END IF;
 -- Existing RPC validates month, enforces Brian-only RLS and reads 結案 snapshots.
 b:=public.dashboard_get_route_payroll(p_month);f:=b->'finalized';
 b:=b||jsonb_build_object('billing_rules',private.account1479_billing_rules(p_month));
 b:=b||jsonb_build_object('duty_rates',coalesce((SELECT jsonb_agg(to_jsonb(dr) ORDER BY dr.kind) FROM public.duty_assignment_rates dr),'[]'::jsonb));
 IF f->>'version'<>'147' OR f->>'month'<>p_month::text THEN RAISE EXCEPTION '結案月報資料版本不正確';END IF;
 FOREACH k IN ARRAY ARRAY['deliveries','standby','special_work','attendance_records'] LOOP
  IF jsonb_typeof(f->k)<>'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements(f->k) q WHERE q->>'finalized' IS DISTINCT FROM 'true'
   OR q->>'id' IS NULL OR q->>'driver_id' IS NULL OR q->>'close_event_id' IS NULL
   OR (q->>'service_date')::date<p_month OR (q->>'service_date')::date>=(p_month+interval '1 month')::date
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(f->'dates') z WHERE z->>'status'='finalized' AND z->>'service_date'=q->>'service_date'))
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(f->k) q GROUP BY q->>'id' HAVING count(*)>1)
  THEN RAISE EXCEPTION '結案對帳來源不一致';END IF;
 END LOOP;
 FOR r IN SELECT value FROM jsonb_array_elements(f->'dates') WHERE value->>'status'<>'finalized' LOOP
  issues:=issues||jsonb_build_array(jsonb_build_object('code','date_unfinalized','driverId','','date',r->>'service_date','source','',
   'message',CASE WHEN r->>'status'='reopened' THEN '日期已重新開啟，未計入本次對帳' ELSE '日期尚未結案或缺少結案快照，未計入本次對帳' END));
 END LOOP;
 FOR d IN
  WITH ids AS (
   SELECT id::text id FROM public.profiles WHERE private.assignment1479_is_account(id)
   UNION SELECT q->>'driver_id' FROM jsonb_array_elements((b->'adjustments')||(f->'deliveries')||(f->'standby')||(f->'special_work')||(f->'attendance_records')) q
   UNION SELECT o->>'driver_id' FROM jsonb_array_elements(f->'original_runs') o JOIN jsonb_array_elements(f->'special_work') w ON w->>'kind'='breakdown_replacement' AND w->>'run_id'=o->>'id'
   UNION SELECT o->>'original_driver_id' FROM jsonb_array_elements(f->'deliveries') o JOIN jsonb_array_elements(f->'special_work') w ON w->>'kind'='breakdown_replacement' AND w->>'run_id'=o->>'run_id'
  ) SELECT ids.id,coalesce(p.display_name,'未列於司機名冊') name FROM ids LEFT JOIN public.profiles p ON p.id::text=ids.id WHERE ids.id IS NOT NULL ORDER BY ids.id
 LOOP
  parts:='{"per_run":0,"rental":0,"adjustment":0,"standby":0,"follow_along":0,"learning":0}';driver_issues:='[]';
  FOR x IN
   SELECT 'per_run' kind,q item,q->>'id' source FROM jsonb_array_elements(f->'deliveries') q WHERE q->>'driver_id'=d.id
   UNION ALL SELECT 'rental',q,q->>'id' FROM jsonb_array_elements(f->'deliveries') q WHERE q->>'driver_id'=d.id AND q->>'is_rental'='true'
   UNION ALL SELECT 'standby',q,'standby:'||(q->>'id') FROM jsonb_array_elements(f->'standby') q WHERE q->>'driver_id'=d.id AND NOT coalesce((q->>'converted_to_support')::boolean,false)
   UNION ALL SELECT q->>'kind',q,'duty:'||(q->>'id') FROM jsonb_array_elements(f->'special_work') q WHERE q->>'driver_id'=d.id AND q->>'kind' IN ('follow_along','learning')
   UNION ALL SELECT 'adjustment',q,'adjustment:'||(q->>'id') FROM jsonb_array_elements(b->'adjustments') q WHERE q->>'driver_id'=d.id
  LOOP
   rate:=NULL;code:=NULL;message:=NULL;date_text:=x.item->>'service_date';
   label:='租車費用';
   billing:=private.account1479_policy(b->'billing_rules',d.id,date_text);paid:=(billing->>'enabled')::boolean;
   IF NOT paid THEN
    amount:=0;valid:=true;
    line:=jsonb_build_object('ruleId',NULL,'status','不計費',
     'routeId',CASE WHEN x.kind='per_run' THEN x.item->'route_id' END,
     'routeName',CASE WHEN x.kind='per_run' THEN coalesce(x.item->>'route_name_snapshot','') END,
     'temperatureZone',CASE WHEN x.kind='per_run' THEN coalesce(x.item->>'route_temperature_zone','') END);
   ELSIF x.kind='per_run' THEN
    SELECT q INTO rate FROM jsonb_array_elements(b->'route_rates') q WHERE q->>'route_id'=x.item->>'route_id';
    amount:=(rate->>'amount')::numeric;
    valid:=coalesce(amount>=0 AND amount=trunc(amount,2) AND abs(amount)*100<=9007199254740991 AND rate->>'region_id' IS NOT NULL
     AND nullif(x.item->>'route_temperature_zone','') IS NOT NULL AND rate->>'zone_name'=x.item->>'route_temperature_zone',false);
    IF NOT valid THEN code:='route_rate_missing';message:='路線管理費率未設定，或目前溫層與結案紀錄不符';END IF;
    line:=jsonb_build_object('routeId',x.item->'route_id','routeName',coalesce(x.item->>'route_name_snapshot',''),'temperatureZone',coalesce(x.item->>'route_temperature_zone',''),
     'ruleId',CASE WHEN valid THEN 'route:'||(rate->>'region_id')||':'||(rate->>'zone_name') END,'rateUpdatedAt',rate->'updated_at',
     'status',CASE WHEN valid THEN '路線管理目前費率（試算）' ELSE '待設定' END);
   ELSIF x.kind IN ('standby','follow_along','learning') THEN
    SELECT q INTO rate FROM jsonb_array_elements(b->'duty_rates') q WHERE q->>'kind'=x.kind;
    amount:=(rate->>'amount')::numeric;
    valid:=coalesce(amount>=0 AND amount<=10000000 AND amount=trunc(amount,2),false);
    label:=CASE x.kind WHEN 'standby' THEN '值班' WHEN 'follow_along' THEN '跟車' ELSE '學習' END;
    IF NOT valid THEN code:=x.kind||'_rate_missing';message:=label||'勤務費率尚未設定，請至路線管理的費率表設定';END IF;
    line:=jsonb_build_object('ruleId','duty:'||x.kind||':'||(rate->>'revision'),'rateUpdatedAt',rate->'updated_at','status',CASE WHEN valid THEN '目前勤務費率／每筆（試算）' ELSE '待設定' END);
   ELSIF x.kind='adjustment' THEN
    amount:=(x.item->>'amount')::numeric;
    valid:=coalesce(amount=trunc(amount,2) AND abs(amount)*100<=9007199254740991 AND date_text::date>=p_month AND date_text::date<(p_month+interval '1 month')::date,false);
    IF NOT valid THEN code:='adjustment_invalid';message:='調整金額或月份無效';END IF;
    line:=jsonb_build_object('ruleId',NULL,'status','月報人工調整');
   ELSE
    SELECT q INTO rate FROM jsonb_array_elements(b->'supplements') q WHERE q->>'component'=x.kind AND q->>'effective_from'<=date_text ORDER BY q->>'effective_from' DESC,(q->>'id')::bigint DESC LIMIT 1;
    amount:=(rate->>'amount')::numeric;
    valid:=coalesce(amount>=0 AND amount=trunc(amount,2) AND abs(amount)*100<=9007199254740991,false);
    IF NOT valid THEN code:=x.kind||'_rate_missing';message:=CASE WHEN x.kind='rental' THEN '租車費用尚未設定，扣款待確認' ELSE label||'尚未設定' END;END IF;
    IF x.kind='rental' THEN amount:=-amount;END IF;
    line:=jsonb_build_object('ruleId',rate->'id','status',CASE WHEN NOT valid THEN '待設定' WHEN x.kind='rental' THEN '自薪資扣除' ELSE '加入薪資' END);
   END IF;
   IF NOT valid THEN amount:=NULL;END IF;
   parts:=jsonb_set(parts,ARRAY[x.kind],coalesce(to_jsonb((parts->>x.kind)::numeric+amount),'null'::jsonb));
   lines:=lines||jsonb_build_array(line||jsonb_build_object('driverId',d.id,'date',date_text,'source',x.source,'kind',x.kind,'quantity',1,
    'amount',amount,'payrollEnabled',paid,'payrollRevision',billing->'id','payrollEffectiveFrom',billing->'effective_from','closeEventId',CASE WHEN x.kind='adjustment' THEN NULL ELSE x.item->'close_event_id' END));
   IF code IS NOT NULL THEN driver_issues:=driver_issues||jsonb_build_array(jsonb_build_object('code',code,'driverId',d.id,'date',date_text,'source',x.source,'message',message));END IF;
  END LOOP;
  FOR r IN SELECT q FROM jsonb_array_elements(f->'deliveries') q WHERE q->>'driver_id'=d.id AND (q->>'is_rental' IS NULL OR q->>'is_rental' NOT IN ('true','false'))
   AND (private.account1479_policy(b->'billing_rules',d.id,q->>'service_date')->>'enabled')::boolean LOOP
   parts:=jsonb_set(parts,'{rental}','null');
   driver_issues:=driver_issues||jsonb_build_array(jsonb_build_object('code','rental_unknown','driverId',d.id,'date',r->>'service_date','source',r->>'id','message','結案快照的租車狀態未確認，扣款待確認'));
  END LOOP;
  FOR r IN SELECT q FROM jsonb_array_elements(f->'special_work') q WHERE q->>'kind' NOT IN ('follow_along','learning') AND
   (q->>'driver_id'=d.id OR (q->>'kind'='breakdown_replacement' AND (
    EXISTS(SELECT 1 FROM jsonb_array_elements(f->'original_runs') o WHERE o->>'id'=q->>'run_id' AND o->>'driver_id'=d.id)
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(f->'deliveries') o WHERE o->>'run_id'=q->>'run_id' AND o->>'original_driver_id'=d.id)))) LOOP
   label:=CASE r->>'kind' WHEN 'attached_support' THEN '附屬支援' WHEN 'breakdown_replacement' THEN '故障接替' ELSE '特殊勤務' END;
   billing:=private.account1479_policy(b->'billing_rules',d.id,r->>'service_date');paid:=(billing->>'enabled')::boolean;
   IF paid THEN driver_issues:=driver_issues||jsonb_build_array(jsonb_build_object('code','special_pay','driverId',d.id,'date',r->>'service_date','source','special:'||(r->>'id'),'message',label||'計酬歸屬與金額待確認；不另增加配送總趟次'));END IF;
   lines:=lines||jsonb_build_array(jsonb_build_object('driverId',d.id,'date',r->>'service_date','source','special:'||(r->>'id'),'kind',r->>'kind','quantity',NULL,'ruleId',NULL,'amount',CASE WHEN paid THEN NULL ELSE 0 END,'payrollEnabled',paid,'payrollRevision',billing->'id','payrollEffectiveFrom',billing->'effective_from','closeEventId',r->'close_event_id','status',CASE WHEN paid THEN label||'待對帳' ELSE '不計費' END));
  END LOOP;
  FOR r IN SELECT q FROM jsonb_array_elements(f->'attendance_records') q WHERE q->>'driver_id'=d.id
   AND (private.account1479_policy(b->'billing_rules',d.id,q->>'service_date')->>'enabled')::boolean LOOP
   driver_issues:=driver_issues||jsonb_build_array(jsonb_build_object('code','attendance_exception','driverId',d.id,'date',r->>'service_date','source','attendance:'||(r->>'id'),'message','出勤例外／原始代碼對薪資的影響待確認'));
  END LOOP;
  IF EXISTS(SELECT 1 FROM jsonb_each_text(parts) WHERE abs(value::numeric)*100>9007199254740991) THEN RAISE EXCEPTION '對帳金額超出安全計算範圍';END IF;
  SELECT CASE WHEN count(value)=6 THEN sum(value::numeric) END INTO subtotal FROM jsonb_each_text(parts);
  IF abs(subtotal)*100>9007199254740991 THEN RAISE EXCEPTION '對帳金額超出安全計算範圍';END IF;
  SELECT jsonb_build_object(
   'count',(SELECT count(*) FROM jsonb_array_elements(f->'deliveries') q WHERE q->>'driver_id'=d.id),
   'standbyCount',(SELECT count(*) FROM jsonb_array_elements(f->'standby') q WHERE q->>'driver_id'=d.id AND NOT coalesce((q->>'converted_to_support')::boolean,false)),
   'followAlongCount',(SELECT count(*) FROM jsonb_array_elements(f->'special_work') q WHERE q->>'driver_id'=d.id AND q->>'kind'='follow_along'),
   'learningCount',(SELECT count(*) FROM jsonb_array_elements(f->'special_work') q WHERE q->>'driver_id'=d.id AND q->>'kind'='learning'),
   'rentalCount',(SELECT count(*) FROM jsonb_array_elements(f->'deliveries') q WHERE q->>'driver_id'=d.id AND q->>'is_rental'='true'),
   'unknownRentalCount',(SELECT count(*) FROM jsonb_array_elements(f->'deliveries') q WHERE q->>'driver_id'=d.id AND q->>'is_rental' IS NULL)) INTO counts;
  summaries:=summaries||jsonb_build_array(counts||jsonb_build_object('driverId',d.id,'name',d.name,'basis','route_management','billingStatus',private.account1479_month_status(b->'billing_rules',d.id,p_month),
   'variable',parts->'per_run','standbyPay',parts->'standby','followAlongPay',parts->'follow_along','learningPay',parts->'learning',
   'rentalDeduction',parts->'rental','adjustment',parts->'adjustment','basicSubtotal',subtotal,'salary',CASE WHEN subtotal IS NOT NULL AND jsonb_array_length(driver_issues)=0 THEN subtotal END,'salaryReady',subtotal IS NOT NULL AND jsonb_array_length(driver_issues)=0,'knownItemsReady',subtotal IS NOT NULL,'issues',driver_issues));
  issues:=issues||driver_issues;
 END LOOP;
 FOR r IN SELECT value FROM jsonb_array_elements(b->'expenses') LOOP
  issues:=issues||jsonb_build_array(jsonb_build_object('code','expense_treatment','driverId',coalesce(r->>'driver_id',''),'date',r->>'service_date','source','expense:'||(r->>'id'),'message','停車交通／零用金列為獨立費用；不自動併入薪資'));
 END LOOP;
 RETURN b||jsonb_build_object('calculation',jsonb_build_object('version',1479,'engine','database','month',to_char(p_month,'YYYY-MM'),
  'summaries',summaries,'lines',lines,'issues',issues,'expenses',b->'expenses','dates',f->'dates'));
END $function$;

NOTIFY pgrst,'reload schema';
COMMIT;
