import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
const MIG = process.env.DORES_MIGRATIONS || new URL('../../migrations', import.meta.url).pathname
const Y='0000ffff-0000-0000-0000-000000000001'
const db=new PGlite(); let pass=0,fail=0
const ok=(n,c,x='')=>{(c?pass++:fail++);console.log(`${c?'✅':'❌'} ${n}${x?'  '+x:''}`)}
await db.exec(`
 create role anon; create role authenticated; create role service_role;
 grant anon to postgres; grant authenticated to postgres; grant service_role to postgres;
 create schema if not exists auth; create table if not exists auth.users(id uuid primary key,email text);
 create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims',true),'')::json->>'sub','')::uuid $$;
 create schema if not exists storage; create table if not exists storage.buckets(id text primary key,name text,public boolean default false);
 create table if not exists storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text);
 alter table storage.objects enable row level security;`)
for(const f of readdirSync(MIG).filter(f=>f.endsWith('.sql')).sort())
  await db.exec(readFileSync(path.join(MIG,f),'utf8').replace(/create extension if not exists pgcrypto;/gi,''))
await db.exec(`grant usage on schema public to anon,authenticated,service_role; grant select,insert,update,delete on all tables in schema public to anon,authenticated,service_role;`)
const q=(s,p=[])=>db.query(s,p); const one=async(s,p=[])=>(await q(s,p)).rows[0]
const claims=async(sub)=>q(`select set_config('request.jwt.claims',$1,false)`,[JSON.stringify(sub?{sub,aal:'aal1',role:'authenticated'}:{role:'authenticated'})])
const role=async(r)=>q(`select set_config('role',$1,false)`,[r])
const uid=async()=>(await one(`select gen_random_uuid() id`)).id
await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`,[Y])
const brand=(await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`,[Y])).id
const comp=(await one(`select id from companies where tenant_id=$1`,[Y])).id
const area1=(await one(`insert into areas(tenant_id,name) values ($1,'A1') returning id`,[Y])).id
const st=(await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'A','店A',$2,$3,$4,'direct') returning id`,[Y,brand,comp,area1])).id
const st2=(await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'B2','店B',$2,$3,$4,'direct') returning id`,[Y,brand,comp,area1])).id
async function person(code,role_,scope,sid){ const u=await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`,[u,code+'@x'])
  const p=(await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`,[Y,code,u])).id
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,'employee',current_date)`,[Y,p])
  if(role_) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,current_date)`,[Y,p,role_,scope,sid])
  return {u,p} }
const MAS=await person('本部','MAS','all',null)
const LEA=await person('店長','LEA','store',st); await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary',current_date)`,[Y,LEA.p,st])
await role('authenticated'); await claims(MAS.u)
const comp_=async(store,date,lines)=>JSON.parse((await one(`select labor_compute($1,$2,$3) r`,[store,date,JSON.stringify(lines)])).r?JSON.stringify((await one(`select labor_compute($1,$2,$3) r`,[store,date,JSON.stringify(lines)])).r):'{}')
const compute=async(store,date,lines)=> (await one(`select labor_compute($1,$2,$3) r`,[store,date,JSON.stringify(lines)])).r
const L=[{gid:'g',name:'A',kind:'part',start:600,end:1080}] // 10-18 → net 7h


const LT=[{gid:'t',name:'タイミー1',kind:'timee',start:600,end:1080}]
await one(`select set_labor_timee($1,'2026-01-01',1200,0.30)`,[st])
const c=await compute(st,'2026-12-17',LT)
ok('タイミー費=10,920(1200×7×1.3)', Number(c.timee_cost)===10920, JSON.stringify({t:c.timee_cost,labor:c.labor_cost,part:c.part_cost}))
ok('人件費=タイミー費のみ・アルバイト費0', Number(c.labor_cost)===10920 && Number(c.part_cost)===0)
ok('総労働にタイミーの時間(7h)', Number(c.total_hours)===7)
const n=(await one(`select set_labor_timee_all('2027-02-01',1500,0.25) n`)).n
ok('全店タイミー登録=2店', Number(n)===2)
const c2=await compute(st2,'2027-02-05',LT)
ok('全店が店Bに効く(1500×7×1.25=13125)', Number(c2.timee_cost)===13125, JSON.stringify({t:c2.timee_cost}))
let delF=false,delP=false
try{ await one(`select delete_labor_timee($1,'2027-02-01')`,[st]); delF=true }catch(e){}
try{ await one(`select delete_labor_timee($1,'2026-01-01')`,[st]) }catch(e){ delP=true }
ok('未来は消せる/過去は消せない', delF&&delP)
await claims(LEA.u)
let leaDenied=false; try{ await one(`select set_labor_timee($1,'2027-03-01',1600,0.3)`,[st]) }catch(e){ leaDenied=true }
ok('店長はタイミー設定を変えられない', leaDenied)
ok('store_labor_daily に timee_cost 列', Number((await one(`select count(*) c from information_schema.columns where table_name='store_labor_daily' and column_name='timee_cost'`)).c)===1)
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail?1:0)
