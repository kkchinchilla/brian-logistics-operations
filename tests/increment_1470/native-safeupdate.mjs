// Emit SQL for an EMPTY, disposable PostgreSQL 17 container, never Supabase.
// The real pg-safeupdate library must be installed in that test container.
import fs from 'node:fs';
const root=new URL('../../',import.meta.url),dir=new URL('supabase/migrations/',root);
const migration=n=>fs.readFileSync(new URL(fs.readdirSync(dir).find(f=>f.includes('_increment_'+n+'_')),dir),'utf8');
const parts=[fs.readFileSync(new URL('tests/increment_146/baseline_fixture.sql',root),'utf8')];
for(const n of ['146','147','148','149','1491','1410','1411','14111','1412','1413','1414','1415','1416','1418'])parts.push(migration(n));
parts.push('ALTER TABLE auth.users ADD COLUMN phone text,ADD COLUMN phone_confirmed_at timestamptz,ADD COLUMN deleted_at timestamptz;CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid,not_after timestamptz);');
for(const n of ['1419','1421','1424','1431','1451','1469'])parts.push(migration(n));
parts.push(`
-- All following values are fictional test settings in the disposable database.
INSERT INTO private.attendance_board_day_defaults(service_date,defaults)
 SELECT date '2026-12-01',jsonb_object_agg(category,default_slots)||'{"日配":7}'::jsonb FROM private.attendance_board_groups;
INSERT INTO private.attendance_board_day_defaults(service_date,defaults) VALUES('2026-12-02','{"日配":7}');
CREATE TEMP TABLE updated_defaults(service_date date);
CREATE FUNCTION pg_temp.track_defaults() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN INSERT INTO pg_temp.updated_defaults VALUES(NEW.service_date);RETURN NEW;END;$$;
CREATE TRIGGER track_defaults AFTER UPDATE ON private.attendance_board_day_defaults FOR EACH ROW EXECUTE FUNCTION pg_temp.track_defaults();
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
LOAD 'safeupdate';
DO $$
BEGIN
 IF current_setting('safeupdate.enabled') NOT IN ('on','true','1') THEN RAISE EXCEPTION 'Native safeupdate guard must be enabled';END IF;
 BEGIN
  PERFORM public.dashboard_save_attendance_board_groups(jsonb_set(private.attendance_board_groups_json(),'{0,label}','"常溫"'),1);
  RAISE EXCEPTION 'Expected the original save routine to fail';
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM<>'UPDATE requires a WHERE clause' THEN RAISE;END IF;
 END;
 IF (SELECT max(revision) FROM private.attendance_board_versions)<>1 THEN RAISE EXCEPTION 'Failed save changed the revision';END IF;
 IF (SELECT label FROM private.attendance_board_groups WHERE category='日配')<>'日配' THEN RAISE EXCEPTION 'Failed save changed the label';END IF;
 RAISE NOTICE 'PASS: real safeupdate reproduces the reported error and rolls back the save';
END;$$;
`);
parts.push(migration('1470'));
parts.push(`
DO $$
DECLARE result jsonb; payload jsonb;
BEGIN
 payload:=jsonb_set(private.attendance_board_groups_json(),'{0,label}','"常溫"');
 result:=public.dashboard_save_attendance_board_groups(payload,1);
 IF result->>'revision'<>'2' OR (SELECT label FROM private.attendance_board_groups WHERE category='日配')<>'常溫' THEN RAISE EXCEPTION 'Rename failed';END IF;
 IF (SELECT count(*) FROM pg_temp.updated_defaults)<>1 OR (SELECT service_date FROM pg_temp.updated_defaults)<>'2026-12-02'::date THEN RAISE EXCEPTION 'Only the incomplete saved default row should be updated';END IF;
 IF (SELECT defaults->>'日配' FROM private.attendance_board_day_defaults WHERE service_date='2026-12-02')<>'7'
 OR (SELECT defaults->>'OC' FROM private.attendance_board_day_defaults WHERE service_date='2026-12-02')<>'3' THEN RAISE EXCEPTION 'Saved overrides or missing defaults were not preserved correctly';END IF;
 PERFORM public.dashboard_save_attendance_board_groups(payload,2);
 IF (SELECT count(*) FROM pg_temp.updated_defaults)<>1 THEN RAISE EXCEPTION 'Complete default rows must not receive no-op updates';END IF;
 IF current_setting('safeupdate.enabled') NOT IN ('on','true','1') THEN RAISE EXCEPTION 'Safety guard was disabled';END IF;
 RAISE NOTICE 'PASS: rename succeeds with real safeupdate enabled; only missing defaults are filled, overrides retained';
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
 BEGIN
  PERFORM public.dashboard_save_attendance_board_groups(payload,3);
  RAISE EXCEPTION 'Supervisor must be denied';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 IF has_function_privilege('anon','public.dashboard_save_attendance_board_groups(jsonb,integer)','EXECUTE')
 OR has_table_privilege('authenticated','public.daily_attendance_slot_counts','UPDATE') THEN RAISE EXCEPTION 'Access controls changed';END IF;
 RAISE NOTICE 'PASS: Brian-only permissions and direct-write restrictions remain enforced';
END;$$;
`);
process.stdout.write(parts.join('\n'));
