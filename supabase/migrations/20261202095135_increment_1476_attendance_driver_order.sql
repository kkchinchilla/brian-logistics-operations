-- Increment 1.4.76: Brian-controlled attendance row order; preserve closed layouts.
BEGIN;
SELECT private.dashboard143_lock();
CREATE TABLE private.attendance_driver_order_versions(
 revision integer PRIMARY KEY CHECK(revision>0),driver_ids uuid[] NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT now(),changed_by uuid
);
ALTER TABLE private.attendance_driver_order_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.attendance_driver_order_versions FROM PUBLIC,anon,authenticated;
-- The pre-increment board fetches profiles with ORDER BY id. Preserve that order.
INSERT INTO private.attendance_driver_order_versions(revision,driver_ids)
 SELECT 1,coalesce(array_agg(id ORDER BY id),'{}'::uuid[]) FROM public.profiles WHERE role='driver';

CREATE FUNCTION private.attendance_driver_order_current() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(array_agg(p.id ORDER BY array_position(v.driver_ids,p.id) NULLS LAST,p.id),'{}'::uuid[])
 FROM public.profiles p CROSS JOIN (SELECT driver_ids FROM private.attendance_driver_order_versions ORDER BY revision DESC LIMIT 1) v
 WHERE p.role='driver';
$$;
CREATE FUNCTION private.attendance_driver_order_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE ids uuid[];
BEGIN
 IF NOT private.can_manage_finance() THEN RAISE EXCEPTION '只有 Brian 可以調整司機順序' USING ERRCODE='42501';END IF;
 ids:=private.attendance_driver_order_current();
 RETURN jsonb_build_object('revision',(SELECT max(revision) FROM private.attendance_driver_order_versions),
  'drivers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'label',p.display_name,'active',p.active) ORDER BY array_position(ids,p.id))
   FROM public.profiles p WHERE p.role='driver'),'[]'::jsonb));
END;$$;
CREATE FUNCTION private.attendance_driver_order_save(p_driver_ids uuid[],p_expected_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE rev integer;roster uuid[];submitted uuid[];
BEGIN
 PERFORM private.dashboard143_lock();
 IF NOT private.can_manage_finance() THEN RAISE EXCEPTION '只有 Brian 可以調整司機順序' USING ERRCODE='42501';END IF;
 SELECT max(revision) INTO rev FROM private.attendance_driver_order_versions;
 IF p_expected_revision IS DISTINCT FROM rev THEN RAISE EXCEPTION '司機順序已變更，請重新載入後再試' USING ERRCODE='40001';END IF;
 IF p_driver_ids IS NULL OR coalesce(array_ndims(p_driver_ids),1)<>1 OR array_position(p_driver_ids,NULL) IS NOT NULL
  OR cardinality(p_driver_ids)<>(SELECT count(DISTINCT id) FROM unnest(p_driver_ids) d(id))
 THEN RAISE EXCEPTION '司機清單不可重複或留空，請重新載入';END IF;
 SELECT coalesce(array_agg(id ORDER BY id),'{}'::uuid[]) INTO roster FROM public.profiles WHERE role='driver';
 SELECT coalesce(array_agg(id ORDER BY id),'{}'::uuid[]) INTO submitted FROM unnest(p_driver_ids) d(id);
 IF roster IS DISTINCT FROM submitted THEN RAISE EXCEPTION '司機名單已變更，請重新載入後再排序' USING ERRCODE='40001';END IF;
 INSERT INTO private.attendance_driver_order_versions(revision,driver_ids,changed_by) VALUES(rev+1,p_driver_ids,auth.uid());
 RETURN jsonb_build_object('revision',rev+1);
END;$$;
CREATE FUNCTION public.dashboard_save_attendance_driver_order(p_driver_ids uuid[],p_expected_revision integer) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.attendance_driver_order_save(p_driver_ids,p_expected_revision); $$;

ALTER TABLE private.attendance_board_close_layouts ADD COLUMN driver_order uuid[];
-- New metadata only; never modify operational close snapshots or attendance rows.
UPDATE private.attendance_board_close_layouts SET driver_order=private.attendance_driver_order_current() WHERE driver_order IS NULL;
CREATE OR REPLACE FUNCTION private.attendance_board_capture_close() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.action='close' THEN
  INSERT INTO private.attendance_board_close_layouts(event_id,groups,layouts,driver_order)
   VALUES(NEW.id,private.attendance_board_open_layout(NULL),coalesce((SELECT jsonb_object_agg(d::text,private.attendance_board_open_layout(d)) FROM unnest(NEW.affected_dates) d),'{}'),private.attendance_driver_order_current());
 END IF;RETURN NEW;
END;$$;
CREATE OR REPLACE FUNCTION private.attendance_board_read_layout(p_date date) RETURNS jsonb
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
  'revision',(SELECT max(revision) FROM private.attendance_board_versions),'closed',is_closed,'shared_groups',private.attendance_board_open_layout(NULL),
  'driver_order',CASE WHEN private.is_dispatcher() THEN coalesce(history.driver_order,private.attendance_driver_order_current()) ELSE '{}'::uuid[] END);
END;$$;
CREATE OR REPLACE FUNCTION private.attendance_board_read_settings(p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT private.can_manage_finance() THEN RAISE EXCEPTION '只有 Brian 可以調整表格設定' USING ERRCODE='42501';END IF;
 RETURN private.attendance_board_read_layout(p_date)||jsonb_build_object('driver_order_settings',private.attendance_driver_order_settings(),'catalog',
  (SELECT jsonb_agg(x||private.attendance_board_references(x->>'key') ORDER BY ord) FROM jsonb_array_elements(private.attendance_board_groups_json()) WITH ORDINALITY a(x,ord)),
  'used',(SELECT jsonb_object_agg(category,private.attendance_board_used(p_date,category)) FROM private.attendance_board_groups WHERE active));
END;$$;

REVOKE ALL ON FUNCTION private.attendance_driver_order_current(),private.attendance_driver_order_settings(),
 private.attendance_driver_order_save(uuid[],integer),public.dashboard_save_attendance_driver_order(uuid[],integer)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.attendance_driver_order_save(uuid[],integer),public.dashboard_save_attendance_driver_order(uuid[],integer) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
