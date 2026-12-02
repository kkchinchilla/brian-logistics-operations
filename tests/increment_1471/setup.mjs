// Disposable fixture only: no connection to a company or reviewer database.
import fs from 'node:fs';
const root=new URL('../../',import.meta.url),dir=new URL('supabase/migrations/',root);
export const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
export const migration=n=>fs.readFileSync(new URL(fs.readdirSync(dir).find(f=>f.includes('_increment_'+n+'_')),dir),'utf8');
export function setup(){
 const parts=[fs.readFileSync(new URL('tests/increment_146/baseline_fixture.sql',root),'utf8')];
 for(const n of ['146','147','148','149','1491','1410','1411','14111','1412','1413','1414','1415','1416','1418'])parts.push(migration(n));
 parts.push('ALTER TABLE auth.users ADD COLUMN phone text,ADD COLUMN phone_confirmed_at timestamptz,ADD COLUMN deleted_at timestamptz;CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid,not_after timestamptz);');
 for(const n of ['1419','1421','1424','1431','1451','1469','1470'])parts.push(migration(n));
 return parts.join('\n');
}
