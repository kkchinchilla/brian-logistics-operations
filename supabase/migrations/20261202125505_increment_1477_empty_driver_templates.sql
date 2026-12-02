-- Increment 1.4.77: save an empty template for the selected driver.
-- Empty templates never apply to dates. Existing templates and schedules are retained.
BEGIN;
SELECT private.dashboard143_lock();

ALTER TABLE public.driver_day_templates DROP CONSTRAINT driver_day_templates_rows_check;
ALTER TABLE public.driver_day_templates ADD CONSTRAINT driver_day_templates_rows_check
 CHECK(jsonb_typeof(rows)='array' AND jsonb_array_length(rows) BETWEEN 0 AND 150
  AND (driver_id IS NOT NULL OR jsonb_array_length(rows)>0));

CREATE FUNCTION private.template1477_save_driver(p_driver_id uuid,p_rows jsonb,p_expected_revision integer) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE current_rev integer;clean jsonb;outrec public.driver_day_templates%ROWTYPE;
BEGIN
 PERFORM private.dashboard143_lock();PERFORM private.dashboard143_require_dispatcher();PERFORM private.dashboard143_require_driver(p_driver_id);
 SELECT revision INTO current_rev FROM public.driver_day_templates WHERE driver_id=p_driver_id FOR UPDATE;
 IF p_expected_revision IS NULL OR p_expected_revision<>coalesce(current_rev,0) THEN RAISE EXCEPTION '範本已被其他人更新，請重新載入';END IF;
 -- Only an explicit empty array clears a personal template. NULL, malformed and
 -- nonempty payloads still pass through the existing complete-row validation.
 clean:=CASE WHEN p_rows='[]'::jsonb THEN p_rows ELSE private.dashboard143_normalize_rows(p_rows) END;
 INSERT INTO public.driver_day_templates(driver_id,rows,revision,updated_by) VALUES(p_driver_id,clean,1,auth.uid())
 ON CONFLICT(driver_id) DO UPDATE SET rows=excluded.rows,revision=public.driver_day_templates.revision+1,updated_at=now(),updated_by=auth.uid() RETURNING * INTO outrec;
 RETURN to_jsonb(outrec);
END;$$;

CREATE OR REPLACE FUNCTION public.dashboard_save_day_template(p_driver_id uuid,p_rows jsonb,p_expected_revision integer) RETURNS jsonb
 LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT private.template1477_save_driver(p_driver_id,p_rows,p_expected_revision);
$$;
REVOKE ALL ON FUNCTION private.template1477_save_driver(uuid,jsonb,integer),public.dashboard_save_day_template(uuid,jsonb,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.template1477_save_driver(uuid,jsonb,integer),public.dashboard_save_day_template(uuid,jsonb,integer) TO authenticated,service_role;

-- dashboard143_normalize_rows still requires 1–150 trips. Shared saves and all
-- template application call it, so saving [] cannot become a bulk cancellation.
COMMIT;
