import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
const MIG = process.env.DORES_MIGRATIONS || new URL('../../migrations', import.meta.url).pathname
const db=new PGlite(); let pass=0,fail=0
const ok=(n,c,x='')=>{(c?pass++:fail++);console.log(`${c?'✅':'❌'} ${n}${x?'  '+x:''}`)}
await db.exec(`create role anon; create role authenticated; create role service_role;
 grant anon to postgres; grant authenticated to postgres; grant service_role to postgres;
 create schema if not exists auth; create table if not exists auth.users(id uuid primary key,email text);
 create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims',true),'')::json->>'sub','')::uuid $$;
 create schema if not exists storage; create table if not exists storage.buckets(id text primary key,name text,public boolean default false);
 create table if not exists storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text); alter table storage.objects enable row level security;`)
for(const f of readdirSync(MIG).filter(f=>f.endsWith('.sql')).sort())
  await db.exec(readFileSync(path.join(MIG,f),'utf8').replace(/create extension if not exists pgcrypto;/gi,''))
const Y='0000ffff-0000-0000-0000-000000000001'
const one=async(s)=>(await db.query(s)).rows[0]
ok('電気/ガス/水道が表示', (await one(`select count(*) c from pl_account where tenant_id='${Y}' and key in('electricity','gas','water') and in_pl`)).c==3)
ok('旧utilities/引当金は非表示', (await one(`select count(*) c from pl_account where tenant_id='${Y}' and key in('utilities','allowance') and in_pl`)).c==0)
ok('tax_insurance→保険料', (await one(`select name from pl_account where tenant_id='${Y}' and key='tax_insurance'`)).name==='保険料')
const ord=(k)=>one(`select sort_order o from pl_account where tenant_id='${Y}' and key='${k}'`)
const e=Number((await ord('electricity')).o), g=Number((await ord('gas')).o), w=Number((await ord('water')).o), lw=Number((await ord('legal_welfare')).o)
ok('並び 電53<ガス54<水55<法定56', e===53&&g===54&&w===55&&lw===56, `${e}/${g}/${w}/${lw}`)
ok('store_labor_daily に actual_hours', (await one(`select count(*) c from information_schema.columns where table_name='store_labor_daily' and column_name='actual_hours'`)).c==1)
ok('features に pl(developing・親null・store)', (await one(`select count(*) c from features where key='pl' and stage='developing' and parent_key is null and category='store'`)).c==1)
ok('pl のtenant_featuresは既定hidden(トリガ)', Number((await one(`select count(*) c from tenant_features tf where tf.feature_key='pl' and tf.state='hidden'`)).c)>=1)
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail?1:0)
