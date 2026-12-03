-- Explicit administrator membership; ordinary supervisors cannot promote themselves.
BEGIN;
SELECT private.dashboard143_lock();
CREATE TABLE private.account_admin_members (
 account_id uuid PRIMARY KEY REFERENCES public.profiles(id),
 granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 granted_by text NOT NULL DEFAULT current_user,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500)
);
ALTER TABLE private.account_admin_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.account_admin_members FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO private.account_admin_members(account_id,reason)
 VALUES(private.dashboard146_finance_owner(),'Preserved existing administrator binding');

CREATE FUNCTION private.account1481_is_admin(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM private.account_admin_members a
  JOIN public.profiles p ON p.id=a.account_id JOIN auth.users u ON u.id=p.id
  WHERE p.id=p_id AND p.active AND p.role='dispatcher' AND p.can_manage_finance
   AND u.deleted_at IS NULL);
$$;
REVOKE ALL ON FUNCTION private.account1481_is_admin(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION private.can_manage_finance() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT private.account1481_is_admin((SELECT auth.uid()));
$$;
CREATE OR REPLACE FUNCTION private.dashboard146_guard_finance_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.can_manage_finance AND NOT EXISTS(SELECT 1 FROM private.account_admin_members WHERE account_id=NEW.id)
 THEN RAISE EXCEPTION '此帳號未獲授權為管理員' USING ERRCODE='42501';END IF;
 RETURN NEW;
END;$$;

-- Preserve the deployed directory (including retention metadata), account audit,
-- live-session verification, and existing function ACLs. Replace only owner-specific
-- authorization and expose the real administrator designation to account management.
DO $upgrade$
DECLARE fn regprocedure;before_sql text;after_sql text;
BEGIN
 FOREACH fn IN ARRAY ARRAY['private.account1479_directory_base(uuid)'::regprocedure,
  'public.dashboard_account_apply(uuid,uuid,text,text,text)'::regprocedure] LOOP
  before_sql:=pg_get_functiondef(fn);
  IF strpos(before_sql,'p_actor IS DISTINCT FROM private.dashboard146_finance_owner()')=0
  THEN RAISE EXCEPTION '帳號權限程式已變更，須重新檢查';END IF;
  after_sql:=replace(before_sql,'p_actor IS DISTINCT FROM private.dashboard146_finance_owner()',
   'NOT private.account1481_is_admin(p_actor)');
  after_sql:=replace(after_sql,'帳號管理僅限 Brian 使用','帳號管理僅限管理員使用');
  IF fn='private.account1479_directory_base(uuid)'::regprocedure THEN
   IF strpos(after_sql,'''is_owner'',p.id=private.dashboard146_finance_owner()')=0
   THEN RAISE EXCEPTION '帳號名單格式已變更，須重新檢查';END IF;
   after_sql:=replace(after_sql,'''is_owner'',p.id=private.dashboard146_finance_owner()',
    '''is_owner'',p.id=private.dashboard146_finance_owner(),''is_admin'',EXISTS(SELECT 1 FROM private.account_admin_members a WHERE a.account_id=p.id)');
  ELSE
   IF strpos(after_sql,'p_target=private.dashboard146_finance_owner()')=0
   THEN RAISE EXCEPTION '管理員保護程式已變更，須重新檢查';END IF;
   after_sql:=replace(after_sql,'p_target=private.dashboard146_finance_owner()',
    'EXISTS(SELECT 1 FROM private.account_admin_members a WHERE a.account_id=p_target)');
   after_sql:=replace(after_sql,'無法刪除自己的管理員帳號或變更管理員角色','無法刪除管理員帳號或變更管理員角色');
  END IF;
  EXECUTE after_sql;
 END LOOP;
 before_sql:=pg_get_functiondef('public.dashboard_account_admin_context()'::regprocedure);
 EXECUTE replace(before_sql,'帳號管理僅限 Brian 使用','帳號管理僅限管理員使用');
END;$upgrade$;
COMMENT ON TABLE private.account_admin_members IS 'Administrator role grants bound to account IDs. Provisioned only by authorized database maintenance; never by editable names or browser metadata.';
NOTIFY pgrst,'reload schema';
COMMIT;
