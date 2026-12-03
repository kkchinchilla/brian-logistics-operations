// Continue the isolated PostgreSQL fixture after the multiple-admin check.
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {migration,id} from '../increment_1471/setup.mjs';
const container=process.env.POSTGRES_CONTAINER;if(!container)throw Error('Disposable database required');
const sql=s=>execFileSync('docker',['exec','-i',container,'psql','-X','-qAt','-U','postgres','-d','billing1479','-v','ON_ERROR_STOP=1'],{input:s,encoding:'utf8',maxBuffer:15e6});
const fingerprint="SELECT md5(jsonb_build_object('profiles',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM profiles p),'runs',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM runs r),'orders',(SELECT jsonb_agg(to_jsonb(o) ORDER BY revision) FROM private.attendance_driver_order_versions o))::text);";
const before=sql(fingerprint);sql("LOAD 'safeupdate';"+migration('1482'));assert.equal(sql(fingerprint),before);
for(const n of [1,2])assert.equal(sql(`SELECT private.attendance1482_is_participant('${id(n)}');`).trim(),'f');
assert.equal(sql(`SELECT private.attendance1482_is_participant('${id(3)}');`).trim(),'t');
assert.equal(sql(`SELECT '${id(2)}'::uuid=ANY(private.attendance_driver_order_current());`).trim(),'f');
console.log('PASS: native admin exclusion migration preserves records and removes both admins from the attendance order');
