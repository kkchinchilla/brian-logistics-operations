-- Increment 1.4.70: compatible with the API connection's safeupdate guard.
-- Only fill missing default keys. Existing saved values and complete rows are preserved.
-- No role, extension, grant or production-data changes are performed by this migration.
BEGIN;
SELECT private.dashboard143_lock();
CREATE OR REPLACE FUNCTION private.attendance_board_save_groups(p_groups jsonb,p_expected_revision integer) RETURNS jsonb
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
 UPDATE private.attendance_board_day_defaults SET defaults=old_defaults||defaults
 WHERE defaults IS DISTINCT FROM (old_defaults||defaults);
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

NOTIFY pgrst,'reload schema';
COMMIT;
