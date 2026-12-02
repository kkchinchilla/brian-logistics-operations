-- Increment 1.4.69: Brian-controlled attendance groups, order and daily columns.
-- Stable category keys preserve every existing assignment and payroll reference.
BEGIN;
SELECT private.dashboard143_lock();
CREATE TABLE private.attendance_board_groups(
 category text PRIMARY KEY, label text NOT NULL CHECK(length(btrim(label)) BETWEEN 1 AND 30),
 prefix text NOT NULL DEFAULT '' CHECK(length(prefix)<=12), default_slots integer NOT NULL CHECK(default_slots BETWEEN 1 AND 30),
 position integer NOT NULL CHECK(position>0), active boolean NOT NULL DEFAULT true
);
INSERT INTO private.attendance_board_groups(category,label,prefix,default_slots,position) VALUES
 ('日配','日配','日',2,1),('OC','OC','OC',3,2),('鮮二','鮮二','鮮二',3,3),('冷凍','冷凍','冷凍',4,4),('低鮮','低鮮','低鮮',4,5);
CREATE TABLE private.attendance_board_versions(
 revision integer PRIMARY KEY, groups jsonb NOT NULL, changed_at timestamptz NOT NULL DEFAULT now(), changed_by uuid
);
CREATE TABLE private.attendance_board_day_defaults(service_date date PRIMARY KEY, defaults jsonb NOT NULL);
CREATE TABLE private.attendance_board_close_layouts(
 event_id bigint PRIMARY KEY REFERENCES public.attendance_closeout_events(id) ON DELETE CASCADE,
 groups jsonb NOT NULL, layouts jsonb NOT NULL
);
ALTER TABLE private.attendance_board_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.attendance_board_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.attendance_board_day_defaults ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.attendance_board_close_layouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.attendance_board_groups,private.attendance_board_versions,private.attendance_board_day_defaults,private.attendance_board_close_layouts FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.attendance_board_groups_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('key',category,'label',label,'prefix',prefix,'default_slots',default_slots,'active',active) ORDER BY position,category),'[]') FROM private.attendance_board_groups;
$$;
INSERT INTO private.attendance_board_versions(revision,groups) VALUES(1,private.attendance_board_groups_json());
INSERT INTO private.attendance_board_day_defaults(service_date,defaults)
 SELECT DISTINCT service_date,(SELECT jsonb_object_agg(category,default_slots) FROM private.attendance_board_groups) FROM public.daily_attendance_slot_counts;

CREATE FUNCTION private.attendance_board_group_active(p_category text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM private.attendance_board_groups WHERE category=p_category AND active);
$$;
CREATE FUNCTION private.attendance_board_default(p_date date,p_category text) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce((SELECT (defaults->>p_category)::integer FROM private.attendance_board_day_defaults WHERE service_date=p_date),
  (SELECT default_slots FROM private.attendance_board_groups WHERE category=p_category),0);
$$;
CREATE OR REPLACE FUNCTION public.dashboard_attendance_slot_base(p_category text) RETURNS integer
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT private.attendance_board_default(NULL,p_category); $$;

CREATE FUNCTION private.attendance_board_used(p_date date,p_category text) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(max(n),0) FROM (
 SELECT attendance_slot_index n FROM public.runs r WHERE service_date=p_date AND attendance_category=p_category
  AND (status::text<>'cancelled' OR EXISTS(SELECT 1 FROM public.daily_run_observations WHERE run_id=r.id))
 UNION ALL SELECT attendance_slot_index FROM public.daily_attendance_extra_trips WHERE service_date=p_date AND attendance_category=p_category AND status='active'
 UNION ALL SELECT attendance_slot_index FROM public.v055_standby_shifts WHERE service_date=p_date AND attendance_category=p_category AND review_status<>'rejected'
 UNION ALL SELECT attendance_slot_index FROM public.attendance_duty_entries WHERE service_date=p_date AND attendance_category=p_category AND status='active'
 ) used;
$$;
-- Existing occupied columns remain available when an unconfigured date's default shrinks.
CREATE OR REPLACE FUNCTION private.attendance_board_default(p_date date,p_category text) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT greatest(coalesce((SELECT (defaults->>p_category)::integer FROM private.attendance_board_day_defaults WHERE service_date=p_date),
  (SELECT default_slots FROM private.attendance_board_groups WHERE category=p_category),0),private.attendance_board_used(p_date,p_category));
$$;
CREATE FUNCTION private.attendance_board_open_layout(p_date date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('key',g.category,'label',g.label,'prefix',g.prefix,'base',g.default_slots,
  'count',greatest(coalesce(c.slot_count,private.attendance_board_default(p_date,g.category)),private.attendance_board_used(p_date,g.category))) ORDER BY g.position,g.category),'[]')
 FROM private.attendance_board_groups g LEFT JOIN public.daily_attendance_slot_counts c ON c.service_date=p_date AND c.category=g.category WHERE g.active;
$$;

-- Backfill layout metadata from each immutable closing snapshot, without changing it.
CREATE FUNCTION private.attendance_board_snapshot_layout(p_date date,p_snapshot jsonb,p_groups jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(g || jsonb_build_object('count',greatest((g->>'count')::integer,
  coalesce((SELECT (c->>'slot_count')::integer FROM jsonb_array_elements(coalesce(p_snapshot->'slot_counts','[]')) c
   WHERE c->>'service_date'=p_date::text AND c->>'category'=g->>'key' LIMIT 1),0),
  coalesce((SELECT max((r->>'attendance_slot_index')::integer) FROM jsonb_array_elements(
   coalesce(p_snapshot->'runs','[]')||coalesce(p_snapshot->'extra_trips','[]')||coalesce(p_snapshot->'standby','[]')||coalesce(p_snapshot->'duty_entries','[]')) r
   WHERE r->>'service_date'=p_date::text AND r->>'attendance_category'=g->>'key'
   AND coalesce(r->>'status','') NOT IN ('void','voided') AND coalesce(r->>'review_status','')<>'rejected'
   AND (coalesce(r->>'status','')<>'cancelled' OR EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(p_snapshot->'observations','[]')) o WHERE o->>'run_id'=r->>'id'))),0))) ORDER BY ord),'[]')
 FROM jsonb_array_elements(p_groups) WITH ORDINALITY x(g,ord);
$$;
INSERT INTO private.attendance_board_close_layouts(event_id,groups,layouts)
 SELECT e.id,b.groups,coalesce((SELECT jsonb_object_agg(d::text,private.attendance_board_snapshot_layout(d,e.snapshot,b.groups)) FROM unnest(e.affected_dates) d),'{}')
 FROM public.attendance_closeout_events e CROSS JOIN LATERAL (SELECT private.attendance_board_open_layout(NULL) groups) b WHERE e.action='close';

CREATE FUNCTION private.attendance_board_capture_close() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.action='close' THEN
  INSERT INTO private.attendance_board_close_layouts(event_id,groups,layouts)
   VALUES(NEW.id,private.attendance_board_open_layout(NULL),coalesce((SELECT jsonb_object_agg(d::text,private.attendance_board_open_layout(d)) FROM unnest(NEW.affected_dates) d),'{}'));
 END IF;RETURN NEW;
END;$$;
CREATE TRIGGER attendance1469_capture_close AFTER INSERT ON public.attendance_closeout_events FOR EACH ROW EXECUTE FUNCTION private.attendance_board_capture_close();

CREATE FUNCTION private.attendance_board_read_layout(p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; is_closed boolean; history private.attendance_board_close_layouts%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active) THEN RAISE EXCEPTION '請先登入' USING ERRCODE='42501';END IF;
 IF p_date IS NULL THEN RAISE EXCEPTION '請指定日期';END IF;
 is_closed:=private.dashboard146_is_closed(p_date);
 IF is_closed THEN
  SELECT l.* INTO history FROM private.attendance_board_close_layouts l JOIN public.attendance_closeout_events e ON e.id=l.event_id
   WHERE p_date=ANY(e.affected_dates) ORDER BY e.id DESC LIMIT 1;
  IF NOT FOUND THEN
   -- Empty dates are covered by the FIRST cumulative close that reached them.
   SELECT l.* INTO history FROM private.attendance_board_close_layouts l JOIN public.attendance_closeout_events e ON e.id=l.event_id
    WHERE e.through_date>=p_date ORDER BY e.id LIMIT 1;
  END IF;
  result:=coalesce(history.layouts->p_date::text,history.groups);
 END IF;
 RETURN jsonb_build_object('groups',coalesce(result,private.attendance_board_open_layout(p_date)),
  'revision',(SELECT max(revision) FROM private.attendance_board_versions),'closed',is_closed,'shared_groups',private.attendance_board_open_layout(NULL));
END;$$;
CREATE FUNCTION public.dashboard_get_attendance_layout(p_date date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT private.attendance_board_read_layout(p_date); $$;

CREATE FUNCTION private.attendance_board_references(p_category text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('open_dates',(SELECT count(DISTINCT d) FROM (
  SELECT service_date d FROM public.runs r WHERE attendance_category=p_category AND (status::text<>'cancelled' OR EXISTS(SELECT 1 FROM public.daily_run_observations WHERE run_id=r.id))
  UNION SELECT service_date FROM public.daily_attendance_extra_trips WHERE attendance_category=p_category AND status='active'
  UNION SELECT service_date FROM public.v055_standby_shifts WHERE attendance_category=p_category AND review_status<>'rejected'
  UNION SELECT service_date FROM public.attendance_duty_entries WHERE attendance_category=p_category AND status='active'
  UNION SELECT service_date FROM public.attendance_driver_days WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(applied_rows,'[]')) x WHERE x->>'category'=p_category)
 ) refs WHERE NOT private.dashboard146_is_closed(d)),
 'templates',(SELECT count(*) FROM public.driver_day_templates WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(rows) x WHERE x->>'category'=p_category)));
$$;
CREATE FUNCTION private.attendance_board_read_settings(p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT private.can_manage_finance() THEN RAISE EXCEPTION '只有 Brian 可以調整表格設定' USING ERRCODE='42501';END IF;
 RETURN private.attendance_board_read_layout(p_date)||jsonb_build_object('catalog',
  (SELECT jsonb_agg(x||private.attendance_board_references(x->>'key') ORDER BY ord) FROM jsonb_array_elements(private.attendance_board_groups_json()) WITH ORDINALITY a(x,ord)),
  'used',(SELECT jsonb_object_agg(category,private.attendance_board_used(p_date,category)) FROM private.attendance_board_groups WHERE active));
END;$$;
CREATE FUNCTION public.dashboard_get_attendance_board_settings(p_date date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT private.attendance_board_read_settings(p_date); $$;

CREATE FUNCTION private.attendance_board_save_groups(p_groups jsonb,p_expected_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE x jsonb; n integer:=0; rev integer; k text; refs jsonb; old_defaults jsonb;
BEGIN
 PERFORM private.dashboard143_lock();
 IF NOT private.can_manage_finance() THEN RAISE EXCEPTION '只有 Brian 可以調整表格設定' USING ERRCODE='42501';END IF;
 SELECT max(revision) INTO rev FROM private.attendance_board_versions;
 IF p_expected_revision IS DISTINCT FROM rev THEN RAISE EXCEPTION '表格設定已變更，請重新載入後再試' USING ERRCODE='40001';END IF;
 IF p_groups IS NULL OR jsonb_typeof(p_groups)<>'array' OR jsonb_array_length(p_groups)>300
  OR (SELECT count(*) FROM jsonb_array_elements(p_groups) g WHERE g->>'active'='true') NOT BETWEEN 1 AND 30
 THEN RAISE EXCEPTION '請保留 1 至 30 個啟用中的群組';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_groups) g GROUP BY g->>'key' HAVING count(*)>1)
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_groups) g WHERE g->>'active'='true' GROUP BY lower(btrim(g->>'label')) HAVING count(*)>1)
 THEN RAISE EXCEPTION '群組名稱或識別碼重複';END IF;
 IF EXISTS(SELECT 1 FROM private.attendance_board_groups g WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_groups) item WHERE item->>'key'=g.category))
 THEN RAISE EXCEPTION '既有群組請使用停用，不能刪除歷史識別碼';END IF;
 -- Freeze visible columns before a smaller default could hide occupied columns.
 INSERT INTO private.attendance_board_day_defaults(service_date,defaults)
 SELECT d,(SELECT jsonb_object_agg(g->>'key',g->'count') FROM jsonb_array_elements(private.attendance_board_open_layout(d)) g)
 FROM (SELECT service_date d FROM public.runs UNION SELECT service_date FROM public.daily_attendance_extra_trips
  UNION SELECT service_date FROM public.v055_standby_shifts UNION SELECT service_date FROM public.attendance_duty_entries) dates
 WHERE NOT private.dashboard146_is_closed(d) AND EXISTS(SELECT 1 FROM jsonb_array_elements(p_groups) candidate
  WHERE coalesce(candidate->>'default_slots','') ~ '^[0-9]{1,2}$'
  AND private.attendance_board_used(d,candidate->>'key') > (candidate->>'default_slots')::integer)
 ON CONFLICT(service_date) DO NOTHING;
 SELECT jsonb_object_agg(category,default_slots) INTO old_defaults FROM private.attendance_board_groups;
 -- A date with saved column settings keeps its previous defaults for unspecified groups.
 UPDATE private.attendance_board_day_defaults SET defaults=old_defaults||defaults;
 FOR x IN SELECT value FROM jsonb_array_elements(p_groups) LOOP
  k:=x->>'key';n:=n+1;
  IF jsonb_typeof(x)<>'object' OR k IS NULL OR NOT (EXISTS(SELECT 1 FROM private.attendance_board_groups WHERE category=k) OR k ~ '^group_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
   OR coalesce(length(btrim(x->>'label')),0) NOT BETWEEN 1 AND 30 OR coalesce(length(x->>'prefix'),0)>12
   OR coalesce(x->>'default_slots','')!~'^[0-9]{1,2}$' OR (x->>'default_slots')::integer NOT BETWEEN 1 AND 30
   OR coalesce(jsonb_typeof(x->'active'),'null')<>'boolean'
  THEN RAISE EXCEPTION '請填妥群組名稱（1–30 字）、欄位簡稱（最多 12 字）及預設欄數（1–30）';END IF;
  IF (x->>'active')::boolean=false AND EXISTS(SELECT 1 FROM private.attendance_board_groups WHERE category=k AND active) THEN
   refs:=private.attendance_board_references(k);
   IF (refs->>'open_dates')::integer>0 OR (refs->>'templates')::integer>0 THEN
    RAISE EXCEPTION '「%」仍用於 % 個未結案日期、% 份範本，請先調整再停用',x->>'label',refs->>'open_dates',refs->>'templates';
   END IF;
  END IF;
  INSERT INTO private.attendance_board_groups(category,label,prefix,default_slots,position,active)
   VALUES(k,btrim(x->>'label'),btrim(coalesce(x->>'prefix','')),(x->>'default_slots')::integer,n,(x->>'active')::boolean)
   ON CONFLICT(category) DO UPDATE SET label=excluded.label,prefix=excluded.prefix,default_slots=excluded.default_slots,position=excluded.position,active=excluded.active;
 END LOOP;
 INSERT INTO private.attendance_board_versions(revision,groups,changed_by) VALUES(rev+1,private.attendance_board_groups_json(),auth.uid());
 RETURN jsonb_build_object('revision',rev+1);
END;$$;
CREATE FUNCTION public.dashboard_save_attendance_board_groups(p_groups jsonb,p_expected_revision integer) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.attendance_board_save_groups(p_groups,p_expected_revision); $$;

CREATE OR REPLACE FUNCTION public.dashboard_guard_attendance_slot_count() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE highest integer;
BEGIN
 IF NOT private.can_manage_finance() THEN RAISE EXCEPTION '只有 Brian 可以調整當日欄數' USING ERRCODE='42501';END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION '請使用表格設定調整欄數';END IF;
 IF TG_OP='UPDATE' AND (OLD.service_date,OLD.category) IS DISTINCT FROM (NEW.service_date,NEW.category) THEN RAISE EXCEPTION '不可變更設定的日期或群組識別碼';END IF;
 PERFORM private.dashboard143_open_day(NEW.service_date);
 IF NOT private.attendance_board_group_active(NEW.category) THEN RAISE EXCEPTION '此群組已停用';END IF;
 highest:=private.attendance_board_used(NEW.service_date,NEW.category);
 IF NEW.slot_count<highest THEN RAISE EXCEPTION '第 % 欄已有資料，不能減少至 % 欄',highest,NEW.slot_count;END IF;
 INSERT INTO private.attendance_board_day_defaults(service_date,defaults)
  SELECT NEW.service_date,jsonb_object_agg(category,default_slots) FROM private.attendance_board_groups ON CONFLICT(service_date) DO NOTHING;
 NEW.updated_at:=now();NEW.updated_by:=auth.uid();RETURN NEW;
END;$$;
-- Block direct writes from all browser roles; writes go through the checked RPC.
REVOKE INSERT,UPDATE,DELETE ON public.daily_attendance_slot_counts FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.attendance_board_save_columns(p_service_date date,p_counts jsonb,p_expected_revision integer,p_expected_counts jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE g record; raw text; current_counts jsonb;
BEGIN
 PERFORM private.dashboard143_lock();
 IF NOT private.can_manage_finance() THEN RAISE EXCEPTION '只有 Brian 可以調整當日欄數' USING ERRCODE='42501';END IF;
 PERFORM private.dashboard143_open_day(p_service_date);
 IF p_expected_revision IS DISTINCT FROM (SELECT max(revision) FROM private.attendance_board_versions) THEN RAISE EXCEPTION '共用版型已變更，請重新載入' USING ERRCODE='40001';END IF;
 SELECT jsonb_object_agg(x->>'key',x->'count') INTO current_counts FROM jsonb_array_elements(private.attendance_board_open_layout(p_service_date)) x;
 IF p_expected_counts IS DISTINCT FROM current_counts THEN RAISE EXCEPTION '當日欄數或排班已變更，請重新載入' USING ERRCODE='40001';END IF;
 IF p_counts IS NULL OR jsonb_typeof(p_counts)<>'object' OR (SELECT count(*) FROM jsonb_object_keys(p_counts))<>(SELECT count(*) FROM private.attendance_board_groups WHERE active)
 THEN RAISE EXCEPTION '請提供全部啟用群組的當日欄數';END IF;
 FOR g IN SELECT * FROM private.attendance_board_groups WHERE active LOOP
  raw:=p_counts->>g.category;
  IF raw IS NULL OR raw!~'^[0-9]{1,2}$' OR raw::integer NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION '「%」欄數須為 1–30',g.label;END IF;
  INSERT INTO public.daily_attendance_slot_counts(service_date,category,slot_count) VALUES(p_service_date,g.category,raw::integer)
   ON CONFLICT(service_date,category) DO UPDATE SET slot_count=excluded.slot_count;
 END LOOP;
END;$$;
CREATE FUNCTION public.dashboard_save_attendance_columns(p_service_date date,p_counts jsonb,p_expected_revision integer,p_expected_counts jsonb) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.attendance_board_save_columns(p_service_date,p_counts,p_expected_revision,p_expected_counts); $$;
-- Cached older clients receive the same Brian-only check.
CREATE OR REPLACE FUNCTION public.dashboard_set_attendance_slot_counts(p_service_date date,p_counts jsonb) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE s jsonb;c jsonb;
BEGIN
 s:=private.attendance_board_read_settings(p_service_date);
 SELECT jsonb_object_agg(x->>'key',x->'count') INTO c FROM jsonb_array_elements(s->'groups') x;
 PERFORM private.attendance_board_save_columns(p_service_date,p_counts,(s->>'revision')::integer,c);
END;$$;

-- Replace fixed-name CHECKs with stable catalog foreign keys; never rewrite rows.
ALTER TABLE public.runs DROP CONSTRAINT runs_attendance_slot_pair_check;
ALTER TABLE public.runs ADD CONSTRAINT runs_attendance_slot_pair_check CHECK(
 (attendance_category IS NULL AND attendance_slot_index IS NULL) OR (attendance_category IS NOT NULL AND attendance_slot_index IS NOT NULL AND attendance_slot_index BETWEEN 1 AND 30));
ALTER TABLE public.v055_standby_shifts DROP CONSTRAINT standby1410_slot;
ALTER TABLE public.v055_standby_shifts ADD CONSTRAINT standby1410_slot CHECK(
 (attendance_category IS NULL AND attendance_slot_index IS NULL) OR (attendance_category IS NOT NULL AND attendance_slot_index IS NOT NULL AND attendance_slot_index BETWEEN 1 AND 30));
ALTER TABLE public.daily_attendance_slot_counts DROP CONSTRAINT daily_attendance_slot_counts_category_check;
ALTER TABLE public.daily_attendance_extra_trips DROP CONSTRAINT daily_attendance_extra_trips_attendance_category_check;
ALTER TABLE public.attendance_duty_entries DROP CONSTRAINT attendance_duty_entries_attendance_category_check;
ALTER TABLE public.runs ADD CONSTRAINT runs_board_group_fk FOREIGN KEY(attendance_category) REFERENCES private.attendance_board_groups(category);
ALTER TABLE public.v055_standby_shifts ADD CONSTRAINT standby_board_group_fk FOREIGN KEY(attendance_category) REFERENCES private.attendance_board_groups(category);
ALTER TABLE public.daily_attendance_slot_counts ADD CONSTRAINT slots_board_group_fk FOREIGN KEY(category) REFERENCES private.attendance_board_groups(category);
ALTER TABLE public.daily_attendance_extra_trips ADD CONSTRAINT extras_board_group_fk FOREIGN KEY(attendance_category) REFERENCES private.attendance_board_groups(category);
ALTER TABLE public.attendance_duty_entries ADD CONSTRAINT duties_board_group_fk FOREIGN KEY(attendance_category) REFERENCES private.attendance_board_groups(category);


-- dashboard1410_validate: dynamic groups; existing dispatch rules retained.
CREATE OR REPLACE FUNCTION private.dashboard1410_validate(p_date date, p_driver uuid, p_category text, p_slot integer, p_base jsonb, p_target jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE k text:=p_target->>'kind';source_kind text:=p_base->'source'->>'kind';t1 time;t2 time;lim integer;sid bigint;
BEGIN
 PERFORM private.dashboard143_open_day(p_date);PERFORM private.dashboard143_require_driver(p_driver);
 IF p_category IS NULL OR NOT private.attendance_board_group_active(p_category) OR p_slot IS NULL OR p_slot NOT BETWEEN 1 AND 30
 THEN RAISE EXCEPTION '請選擇有效出勤欄位';END IF;
 SELECT coalesce((SELECT slot_count FROM public.daily_attendance_slot_counts WHERE service_date=p_date AND category=p_category),private.attendance_board_default(p_date,p_category)) INTO lim;
 IF p_slot>lim THEN RAISE EXCEPTION '出勤欄位已變更，請重新整理';END IF;
 IF EXISTS(SELECT 1 FROM public.attendance_driver_days WHERE service_date=p_date AND driver_id=p_driver AND is_leave) THEN RAISE EXCEPTION '此司機當日休假';END IF;
 IF k IS NULL OR k NOT IN ('standby','route','delete') OR (k<>'standby' AND source_kind<>'standby')
 THEN RAISE EXCEPTION '請使用對應的勤務編輯方式';END IF;
 IF length(coalesce(p_target->>'note',''))>1000 THEN RAISE EXCEPTION '備註不可超過 1000 字';END IF;
 IF k='delete' AND nullif(btrim(coalesce(p_target->>'note','')),'') IS NULL THEN RAISE EXCEPTION '刪除值班請填寫原因';END IF;
 IF source_kind='run' AND (p_base->>'status'<>'assigned' OR p_base->'execution'<>'null'::jsonb)
 THEN RAISE EXCEPTION '只有尚未開始且沒有執行紀錄的趟次可改為值班';END IF;
 IF source_kind='standby' THEN sid:=(p_base->'source'->>'id')::bigint;END IF;
 IF k='standby' THEN
  IF (nullif(p_target->>'start_time','') IS NULL)<>(nullif(p_target->>'end_time','') IS NULL) THEN RAISE EXCEPTION '舊式時段資料須同時提供開始與結束時間，或全部留空';END IF;
  t1:=(p_target->>'start_time')::time;t2:=(p_target->>'end_time')::time;
  IF t1=t2 THEN RAISE EXCEPTION '值班開始與結束時間不可相同';END IF;
  IF nullif(p_target->>'vehicle_id','') IS NOT NULL OR nullif(p_target->>'route_id','') IS NOT NULL
  THEN RAISE EXCEPTION '值班車號為不指定，且不設定配送路線或溫層';END IF;
  IF t1 IS NOT NULL AND t2 IS NOT NULL AND EXISTS(SELECT 1 FROM public.v055_standby_shifts s WHERE s.start_time IS NOT NULL AND s.end_time IS NOT NULL AND s.driver_id=p_driver AND s.review_status<>'rejected' AND s.id<>coalesce(sid,-1)
   AND tsrange(s.service_date+s.start_time,s.service_date+s.end_time+CASE WHEN s.end_time<s.start_time THEN interval '1 day' ELSE interval '0 day' END,'[)')
    && tsrange(p_date+t1,p_date+t2+CASE WHEN t2<t1 THEN interval '1 day' ELSE interval '0 day' END,'[)'))
  THEN RAISE EXCEPTION '司機值班時段重疊';END IF;
 ELSIF k='route' THEN
  IF NOT EXISTS(SELECT 1 FROM public.routes WHERE id=(p_target->>'route_id')::bigint AND active)
   OR NOT EXISTS(SELECT 1 FROM public.vehicles WHERE id=(p_target->>'vehicle_id')::bigint AND active)
  THEN RAISE EXCEPTION '請選擇有效的路線與車輛';END IF;
 END IF;
END;$function$
;

-- dashboard1411_validate: dynamic groups; existing dispatch rules retained.
CREATE OR REPLACE FUNCTION private.dashboard1411_validate(p_date date, p_driver uuid, p_category text, p_slot integer, p_base jsonb, p_target jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE k text:=p_target->>'kind';sk text:=p_base->'source'->>'kind';lim integer;
BEGIN
 PERFORM private.dashboard143_open_day(p_date);PERFORM private.dashboard143_require_driver(p_driver);
 IF p_category IS NULL OR NOT private.attendance_board_group_active(p_category) OR p_slot IS NULL OR p_slot NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION '請選擇有效出勤欄位';END IF;
 SELECT coalesce((SELECT slot_count FROM public.daily_attendance_slot_counts WHERE service_date=p_date AND category=p_category),private.attendance_board_default(p_date,p_category)) INTO lim;
 IF p_slot>lim THEN RAISE EXCEPTION '出勤欄位已變更，請重新整理';END IF;
 IF EXISTS(SELECT 1 FROM public.attendance_driver_days WHERE service_date=p_date AND driver_id=p_driver AND is_leave) THEN RAISE EXCEPTION '此司機當日休假';END IF;
 IF k IS NULL OR k NOT IN ('follow_along','learning','standby','route','delete') OR (k NOT IN ('follow_along','learning') AND sk<>'duty') THEN RAISE EXCEPTION '請使用對應的勤務編輯方式';END IF;
 IF length(coalesce(p_target->>'note',''))>1000 THEN RAISE EXCEPTION '備註不可超過 1000 字';END IF;
 IF k='delete' AND nullif(btrim(p_target->>'note'),'') IS NULL THEN RAISE EXCEPTION '刪除勤務請填寫原因';END IF;
 IF sk='run' AND (p_base->>'status'<>'assigned' OR p_base->'execution'<>'null'::jsonb) THEN RAISE EXCEPTION '只有尚未開始且沒有執行紀錄的趟次可改為勤務';END IF;
 IF k IN ('standby','route') THEN
  PERFORM private.dashboard1410_validate(p_date,p_driver,p_category,p_slot,jsonb_set(p_base,'{source}',jsonb_build_object('kind','standby','id',-1)),p_target);
 ELSIF k IN ('follow_along','learning') THEN
  IF nullif(p_target->>'vehicle_id','') IS NOT NULL OR nullif(p_target->>'route_id','') IS NOT NULL OR nullif(p_target->>'linked_run_id','') IS NOT NULL OR p_target->'linked_source' IS NOT NULL
   OR nullif(p_target->>'start_time','') IS NOT NULL OR nullif(p_target->>'end_time','') IS NOT NULL THEN RAISE EXCEPTION '跟車／學習已簡化為備註，不需車輛、趟次或時間；請重新整理後送出';END IF;
 END IF;
END;$function$
;

-- dashboard143_normalize_rows: dynamic groups; existing dispatch rules retained.
CREATE OR REPLACE FUNCTION private.dashboard143_normalize_rows(p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE x jsonb;outrows jsonb:='[]'::jsonb;k text;keys text[]:='{}';r public.routes%ROWTYPE;
 c text;n integer;rid bigint;vid bigint;
BEGIN
 IF p_rows IS NULL OR jsonb_typeof(p_rows)<>'array' OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 150
 THEN RAISE EXCEPTION '請建立 1 至 150 筆完整的單日預排趟次';END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
  c:=x->>'category';
  IF jsonb_typeof(x)<>'object' OR c IS NULL OR NOT private.attendance_board_group_active(c)
   OR coalesce(x->>'slot_index','')!~'^[0-9]{1,2}$'
   OR coalesce(x->>'route_id','')!~'^[1-9][0-9]*$' OR coalesce(x->>'vehicle_id','')!~'^[1-9][0-9]*$'
  THEN RAISE EXCEPTION '每趟需指定出勤類別、欄位、路線及車號';END IF;
  n:=(x->>'slot_index')::integer;rid:=(x->>'route_id')::bigint;vid:=(x->>'vehicle_id')::bigint;
  IF n NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION '出勤欄位序號須為 1–30';END IF;
  k:=c||':'||n;
  IF k=ANY(keys) THEN RAISE EXCEPTION '%第%趟重複',c,n;END IF;keys:=array_append(keys,k);
  SELECT * INTO r FROM public.routes WHERE id=rid AND active FOR SHARE;
  IF NOT FOUND OR nullif(btrim(r.temperature_zone),'') IS NULL
   THEN RAISE EXCEPTION '路線 % 未啟用或缺少溫層',rid;END IF;
  IF NOT EXISTS(SELECT 1 FROM public.vehicles WHERE id=vid AND active) THEN RAISE EXCEPTION '車輛 % 不存在或未啟用',vid;END IF;
  outrows:=outrows||jsonb_build_array(jsonb_build_object('category',c,'slot_index',n,'route_id',rid,'vehicle_id',vid));
 END LOOP;
 -- One driver cannot run two independent regular routes at the same time.
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(outrows) WITH ORDINALITY a(x,i)
 JOIN jsonb_array_elements(outrows) WITH ORDINALITY b(x,i) ON a.i<b.i
 JOIN public.routes ar ON ar.id=(a.x->>'route_id')::bigint
 JOIN public.routes br ON br.id=(b.x->>'route_id')::bigint
 WHERE private.dashboard1418_known_period(date '2000-01-01'+ar.default_start_time,date '2000-01-01'+ar.default_end_time+CASE WHEN ar.default_end_time<ar.default_start_time THEN interval '1 day' ELSE interval '0 day' END,'[)')
 && private.dashboard1418_known_period(date '2000-01-01'+br.default_start_time,date '2000-01-01'+br.default_end_time+CASE WHEN br.default_end_time<br.default_start_time THEN interval '1 day' ELSE interval '0 day' END,'[)'))
 THEN RAISE EXCEPTION '單日範本包含重疊的固定路線時段';END IF;
 RETURN outrows;
END;$function$
;

-- dashboard148_add_problem: dynamic groups; existing dispatch rules retained.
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
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_driver AND active AND role='driver') THEN RETURN '司機帳號未啟用';END IF;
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
END $function$
;

-- dashboard_save_day_plan: dynamic groups; existing dispatch rules retained.
CREATE OR REPLACE FUNCTION public.dashboard_save_day_plan(p_service_date date, p_driver_id uuid, p_category text, p_slot_index integer, p_route_id bigint, p_vehicle_id bigint, p_is_rental boolean, p_note text, p_run_id bigint, p_expected_run_revision integer, p_expected_day_revision integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE oldrun public.runs%ROWTYPE;d public.attendance_driver_days%ROWTYPE;outid bigint;clean jsonb;
BEGIN
 PERFORM private.dashboard143_lock();PERFORM private.dashboard143_require_dispatcher();PERFORM private.dashboard143_require_driver(p_driver_id);
 PERFORM private.dashboard143_open_day(p_service_date);
 SELECT * INTO d FROM public.attendance_driver_days WHERE service_date=p_service_date AND driver_id=p_driver_id FOR UPDATE;
 IF p_expected_day_revision IS NULL OR coalesce(d.revision,0)<>p_expected_day_revision THEN RAISE EXCEPTION '此日出勤已被更新，請重新整理後再編輯';END IF;
 IF coalesce(d.is_leave,false) THEN RAISE EXCEPTION '該司機當日已標示「休」，請先取消休假';END IF;
 IF p_category IS NULL OR NOT private.attendance_board_group_active(p_category) OR p_slot_index IS NULL OR p_slot_index NOT BETWEEN 1 AND 30
 THEN RAISE EXCEPTION '請指定有效的出勤欄位';END IF;
 IF length(coalesce(p_note,''))>1000 THEN RAISE EXCEPTION '備註不可超過 1000 字';END IF;
 IF p_run_id IS NOT NULL THEN
  SELECT * INTO oldrun FROM public.runs WHERE id=p_run_id FOR UPDATE;
  IF NOT FOUND OR (oldrun.service_date,oldrun.driver_id) IS DISTINCT FROM (p_service_date,p_driver_id)
   OR p_expected_run_revision IS NULL OR oldrun.dashboard_schedule_revision<>p_expected_run_revision
  THEN RAISE EXCEPTION '預排趟次已被更新，請重新整理後再編輯';END IF;
  IF oldrun.status::text NOT IN ('assigned','cancelled') OR EXISTS(SELECT 1 FROM public.trip_executions WHERE run_id=oldrun.id)
  THEN RAISE EXCEPTION '此趟次已執行或送審，須透過既有更正流程處理';END IF;
 END IF;
 IF p_route_id IS NULL AND p_vehicle_id IS NULL AND oldrun.id IS NULL THEN RETURN jsonb_build_object('unchanged',true);END IF;
 IF d.applied_rows IS NULL THEN
  INSERT INTO public.attendance_driver_days(service_date,driver_id,applied_rows) VALUES(p_service_date,p_driver_id,private.dashboard143_day_snapshot(p_service_date,p_driver_id))
  ON CONFLICT(service_date,driver_id) DO UPDATE SET applied_rows=excluded.applied_rows;
 END IF;
 IF p_route_id IS NULL AND p_vehicle_id IS NULL THEN
  UPDATE public.runs SET status='cancelled',dispatcher_notes=nullif(btrim(coalesce(p_note,'')),'') WHERE id=oldrun.id;
  RETURN jsonb_build_object('run_id',oldrun.id,'cancelled',true);
 END IF;
 clean:=private.dashboard143_normalize_rows(jsonb_build_array(jsonb_build_object('category',p_category,'slot_index',p_slot_index,'route_id',p_route_id,'vehicle_id',p_vehicle_id,'is_rental',p_is_rental)));
 PERFORM private.dashboard143_check_conflict(p_service_date,p_driver_id,p_vehicle_id,p_route_id,oldrun.id);
 IF oldrun.id IS NULL THEN
  INSERT INTO public.runs(service_date,driver_id,route_id,vehicle_id,is_rental,status,dispatcher_notes,attendance_category,attendance_slot_index)
  VALUES(p_service_date,p_driver_id,p_route_id,p_vehicle_id,p_is_rental,'assigned',nullif(btrim(coalesce(p_note,'')),''),p_category,p_slot_index) RETURNING id INTO outid;
 ELSE
  UPDATE public.runs SET route_id=p_route_id,vehicle_id=p_vehicle_id,is_rental=p_is_rental,status='assigned',
   dispatcher_notes=nullif(btrim(coalesce(p_note,'')),''),attendance_category=p_category,attendance_slot_index=p_slot_index
  WHERE id=oldrun.id RETURNING id INTO outid;
 END IF;
 RETURN jsonb_build_object('run_id',outid,'cancelled',false);
END;$function$
;

-- dashboard_save_extra_actual_trip: dynamic groups; existing dispatch rules retained.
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
 IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=p_driver_id AND active AND role='driver')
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
END;$function$
;

-- dashboard_guard_attendance_slot_assignment: dynamic groups; existing dispatch rules retained.
CREATE OR REPLACE FUNCTION public.dashboard_guard_attendance_slot_assignment()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE limit_slots integer;
BEGIN
 IF NEW.status::text='cancelled' THEN RETURN NEW;END IF;
 IF TG_OP='UPDATE' AND (OLD.service_date,OLD.driver_id,OLD.attendance_category,OLD.attendance_slot_index) IS NOT DISTINCT FROM
 (NEW.service_date,NEW.driver_id,NEW.attendance_category,NEW.attendance_slot_index) AND OLD.status::text<>'cancelled' THEN RETURN NEW;END IF;
 IF TG_OP='UPDATE' AND (OLD.attendance_category,OLD.attendance_slot_index) IS DISTINCT FROM
   (NEW.attendance_category,NEW.attendance_slot_index) AND EXISTS (
     SELECT 1 FROM public.trip_executions e WHERE e.run_id=OLD.id AND e.review_status='confirmed')
 THEN RAISE EXCEPTION '此趟次已確認，無法改動出勤類別或欄位';END IF;
 IF NEW.attendance_category IS NULL THEN RETURN NEW; END IF;
 IF NOT private.attendance_board_group_active(NEW.attendance_category) THEN RAISE EXCEPTION '此群組已停用，請重新載入表格';END IF;
 IF NOT (SELECT private.is_dispatcher()) THEN RAISE EXCEPTION '只有主管可指定出勤欄位';END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(20261019,pg_catalog.hashtext(NEW.service_date::text));
 SELECT COALESCE((SELECT c.slot_count FROM public.daily_attendance_slot_counts c
  WHERE c.service_date=NEW.service_date AND c.category=NEW.attendance_category),
  private.attendance_board_default(NEW.service_date,NEW.attendance_category)) INTO limit_slots;
 IF NEW.attendance_slot_index>limit_slots THEN
   RAISE EXCEPTION '此日期的%目前只有%趟；請先調整趟數',NEW.attendance_category,limit_slots;
 END IF;
 IF EXISTS (SELECT 1 FROM public.daily_attendance_extra_trips x
   WHERE x.service_date=NEW.service_date AND x.driver_id=NEW.driver_id
     AND x.attendance_category=NEW.attendance_category
     AND x.attendance_slot_index=NEW.attendance_slot_index AND x.status='active')
 THEN RAISE EXCEPTION '此欄位已有臨時實際趟次，請先處理該紀錄';END IF;
 RETURN NEW;
END;$function$
;

-- v055_validate_shift: dynamic groups; existing dispatch rules retained.
CREATE OR REPLACE FUNCTION private.v055_validate_shift()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE conflict_id bigint;lim integer;
BEGIN
 PERFORM private.dashboard143_require_dispatcher();
 PERFORM private.dashboard143_open_day(NEW.service_date);
 IF TG_OP='UPDATE' THEN
  IF (NEW.id,NEW.service_date,NEW.driver_id,NEW.recorded_by,NEW.created_at,NEW.attendance_category,NEW.attendance_slot_index)
   IS DISTINCT FROM (OLD.id,OLD.service_date,OLD.driver_id,OLD.recorded_by,OLD.created_at,OLD.attendance_category,OLD.attendance_slot_index)
  THEN RAISE EXCEPTION '不可變更值班紀錄的司機、日期、欄位或建立資訊';END IF;
  IF OLD.review_status='rejected' THEN RAISE EXCEPTION '已撤銷值班不可重新啟用，請新增勤務';END IF;
  IF (NEW.start_time,NEW.end_time,NEW.review_status='rejected') IS DISTINCT FROM (OLD.start_time,OLD.end_time,OLD.review_status='rejected')
   AND EXISTS(SELECT 1 FROM public.v055_run_work WHERE standby_shift_id=OLD.id AND review_status<>'rejected')
  THEN RAISE EXCEPTION '此值班已有特殊勤務關聯，請先處理關聯紀錄再調整時段或撤銷';END IF;
  NEW.revision:=OLD.revision+1;
  IF NEW.review_status IS DISTINCT FROM OLD.review_status THEN NEW.reviewed_by:=auth.uid();NEW.reviewed_at:=clock_timestamp();
  ELSE NEW.reviewed_by:=OLD.reviewed_by;NEW.reviewed_at:=OLD.reviewed_at;END IF;
 ELSE
  IF NEW.review_status<>'pending' OR NEW.reviewed_by IS NOT NULL OR NEW.reviewed_at IS NOT NULL
  THEN RAISE EXCEPTION '新值班紀錄狀態不正確';END IF;
  NEW.recorded_by:=auth.uid();NEW.created_at:=clock_timestamp();NEW.revision:=1;
 END IF;
 NEW.updated_at:=clock_timestamp();
 IF length(NEW.note)>1000 THEN RAISE EXCEPTION '備註不可超過 1000 字';END IF;
 IF NEW.review_status='rejected' THEN RETURN NEW;END IF;
 PERFORM private.dashboard143_require_driver(NEW.driver_id);
 IF EXISTS(SELECT 1 FROM public.attendance_driver_days WHERE service_date=NEW.service_date AND driver_id=NEW.driver_id AND is_leave)
 THEN RAISE EXCEPTION '此司機當日休假';END IF;
 IF NEW.attendance_category IS NOT NULL THEN
 IF NOT private.attendance_board_group_active(NEW.attendance_category) THEN RAISE EXCEPTION '此群組已停用，請重新載入表格';END IF;
  SELECT coalesce((SELECT slot_count FROM public.daily_attendance_slot_counts WHERE service_date=NEW.service_date AND category=NEW.attendance_category),private.attendance_board_default(NEW.service_date,NEW.attendance_category)) INTO lim;
  IF NEW.attendance_slot_index>lim THEN RAISE EXCEPTION '出勤欄位已變更，請重新整理';END IF;
  IF EXISTS(SELECT 1 FROM public.runs WHERE service_date=NEW.service_date AND driver_id=NEW.driver_id
    AND attendance_category=NEW.attendance_category AND attendance_slot_index=NEW.attendance_slot_index
    AND (status<>'cancelled' OR EXISTS(SELECT 1 FROM public.daily_run_observations WHERE run_id=public.runs.id)))
   OR EXISTS(SELECT 1 FROM public.daily_attendance_extra_trips WHERE service_date=NEW.service_date AND driver_id=NEW.driver_id
    AND attendance_category=NEW.attendance_category AND attendance_slot_index=NEW.attendance_slot_index AND status='active')
  THEN RAISE EXCEPTION '此欄位已有配送紀錄';END IF;
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('v055-shift-'||NEW.driver_id::text,0));
 IF NEW.start_time IS NULL AND NEW.end_time IS NULL THEN RETURN NEW;END IF;
 SELECT id INTO conflict_id FROM public.v055_standby_shifts s WHERE s.start_time IS NOT NULL AND s.end_time IS NOT NULL AND s.id<>NEW.id AND s.driver_id=NEW.driver_id AND s.review_status<>'rejected'
  AND tsrange(s.service_date+s.start_time,s.service_date+s.end_time+CASE WHEN s.end_time<s.start_time THEN interval '1 day' ELSE interval '0 day' END,'[)')
   && tsrange(NEW.service_date+NEW.start_time,NEW.service_date+NEW.end_time+CASE WHEN NEW.end_time<NEW.start_time THEN interval '1 day' ELSE interval '0 day' END,'[)') LIMIT 1;
 IF conflict_id IS NOT NULL THEN RAISE EXCEPTION '司機值班時段重疊：班段 #%',conflict_id;END IF;
 RETURN NEW;
END;$function$
;

-- Templates never enlarge columns, including when Brian applies them.
CREATE OR REPLACE FUNCTION public.dashboard_apply_day_template(p_driver_id uuid, p_template_revision integer, p_dates date[], p_expected_days jsonb, p_overwrite boolean, p_request_id uuid)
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
 SELECT * INTO batch FROM public.attendance_template_batches WHERE request_id=p_request_id;
 IF FOUND THEN
  IF batch.actor_id<>auth.uid() OR batch.request_payload<>request THEN RAISE EXCEPTION '此請求識別碼已用於另一筆操作';END IF;
  RETURN batch.result; -- retry after a lost response cannot duplicate runs
 END IF;
 SELECT * INTO t FROM public.driver_day_templates WHERE driver_id=p_driver_id FOR UPDATE;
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

-- Public API wrappers are invoker functions. Definer implementation lives in private,
-- checks the authenticated profile/Brian binding, and has no dynamic SQL.
DO $acl$
DECLARE f record;
BEGIN
 FOR f IN SELECT p.oid::regprocedure sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE (n.nspname='private' AND p.proname LIKE 'attendance_board_%')
 OR (n.nspname='public' AND p.proname IN ('dashboard_get_attendance_layout','dashboard_get_attendance_board_settings','dashboard_save_attendance_board_groups','dashboard_save_attendance_columns','dashboard_set_attendance_slot_counts','dashboard_guard_attendance_slot_count')) LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f.sig);
 END LOOP;
END;$acl$;
GRANT EXECUTE ON FUNCTION private.attendance_board_group_active(text),private.attendance_board_default(date,text),private.attendance_board_read_layout(date),private.attendance_board_read_settings(date),private.attendance_board_save_groups(jsonb,integer),private.attendance_board_save_columns(date,jsonb,integer,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.dashboard_get_attendance_layout(date),public.dashboard_get_attendance_board_settings(date),public.dashboard_save_attendance_board_groups(jsonb,integer),public.dashboard_save_attendance_columns(date,jsonb,integer,jsonb),public.dashboard_set_attendance_slot_counts(date,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
