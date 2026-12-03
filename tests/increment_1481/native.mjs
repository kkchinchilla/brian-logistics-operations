// Continue the disposable PostgreSQL 17 fixture built by the prior billing check.
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {migration,id} from '../increment_1471/setup.mjs';
const container=process.env.POSTGRES_CONTAINER;if(!container)throw Error('Disposable PostgreSQL container required');
const sql=s=>execFileSync('docker',['exec','-i',container,'psql','-X','-qAt','-U','postgres','-d','billing1479','-v','ON_ERROR_STOP=1'],{input:s,encoding:'utf8',maxBuffer:15e6});
const before=sql('SELECT md5(jsonb_agg(to_jsonb(p) ORDER BY id)::text) FROM profiles p;').trim();
sql("LOAD 'safeupdate';"+migration('1481'));
assert.equal(sql('SELECT md5(jsonb_agg(to_jsonb(p) ORDER BY id)::text) FROM profiles p;').trim(),before);
sql(`LOAD 'safeupdate';BEGIN;INSERT INTO private.account_admin_members(account_id,reason) VALUES('${id(2)}','Synthetic native authorization');UPDATE profiles SET can_manage_finance=true WHERE id='${id(2)}';COMMIT;`);
for(const n of [1,2]){
 assert.equal(sql(`SELECT private.account1481_is_admin('${id(n)}');`).trim(),'t');
 const users=JSON.parse(sql(`SET ROLE service_role;SELECT dashboard_account_directory('${id(n)}');`).trim());
 assert.equal(users.filter(u=>u.is_admin).length,2);
}
assert.equal(sql(`SELECT private.account1481_is_admin('${id(3)}');`).trim(),'f');
assert.equal(sql("SELECT has_table_privilege('authenticated','private.account_admin_members','INSERT') OR has_table_privilege('service_role','private.account_admin_members','INSERT');").trim(),'f');
console.log('PASS: native PostgreSQL migration/grant succeeds under safeupdate; both admin identities work and other accounts remain denied');
