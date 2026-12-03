-- Attendance eligibility is independent of historical report membership.
BEGIN;
SELECT private.dashboard143_lock();
CREATE FUNCTION private.attendance1482_is_participant(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT private.assignment1479_is_account(p_id)
  AND NOT EXISTS(SELECT 1 FROM private.account_admin_members WHERE account_id=p_id);
$$;
REVOKE ALL ON FUNCTION private.attendance1482_is_participant(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Keep historical identities available to monthly reports and vehicle records.
-- The attendance page uses this authoritative role flag to omit administrators.
CREATE OR REPLACE FUNCTION private.assignment1479_accounts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM private.dashboard143_require_dispatcher();
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
  'id',p.id,'display_name',p.display_name,'role',p.role,'active',p.active,
  'is_admin',EXISTS(SELECT 1 FROM private.account_admin_members a WHERE a.account_id=p.id)) ORDER BY p.id)
  FROM public.profiles p WHERE private.assignment1479_is_account(p.id)),'[]'::jsonb);
END;$$;

CREATE OR REPLACE FUNCTION private.dashboard143_require_driver(p_driver uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT private.attendance1482_is_participant(p_driver)
  OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_driver AND active)
 THEN RAISE EXCEPTION '請選擇已啟用的司機或主管（不含管理員）';END IF;
END;$$;

-- Read and validate only eligible rows; retain prior order revisions and closed
-- layouts intact. A stale submission containing a promoted admin is rejected.
DO $upgrade$
DECLARE fn regprocedure;definition text;
BEGIN
 FOREACH fn IN ARRAY ARRAY['private.attendance_driver_order_current()'::regprocedure,
  'private.attendance_driver_order_settings()'::regprocedure,
  'private.attendance_driver_order_save(uuid[],integer)'::regprocedure] LOOP
  definition:=pg_get_functiondef(fn);
  IF strpos(definition,'private.assignment1479_is_account(')=0
  THEN RAISE EXCEPTION '出勤排序程式已變更，須重新檢查';END IF;
  definition:=replace(definition,'private.assignment1479_is_account(','private.attendance1482_is_participant(');
  EXECUTE replace(definition,'只有 Brian 可以調整司機順序','只有管理員可以調整司機順序');
 END LOOP;
END;$upgrade$;
NOTIFY pgrst,'reload schema';
COMMIT;
