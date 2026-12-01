#!/usr/bin/env node
// 取り込み結果の確認（読み取りだけ・個人情報は出さない）。
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
function loadEnvFile(name){const o={};try{for(const l of readFileSync(path.join(process.cwd(),name),"utf8").split("\n")){const m=l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);if(m)o[m[1]]=m[2].replace(/^["']|["']$/g,"");}}catch{}return o;}
const env={...loadEnvFile(".env.local"),...loadEnvFile(".env.import.local"),...process.env};
const sb=createClient(env.NEXT_PUBLIC_SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const c=async(t,f)=>{let q=sb.from(t).select("*",{count:"exact",head:true});if(f)q=f(q);const{count,error}=await q;return error?`err(${error.code})`:count;};

console.log("=== 取り込み結果の確認（本番・書き込みなし）===");
console.log("先:", env.NEXT_PUBLIC_SUPABASE_URL);
console.log("\n[店舗]", await c("stores"), " 内 直営:", await c("stores",q=>q.eq("operation_type","direct")), " FC:", await c("stores",q=>q.eq("operation_type","fc")));
console.log("[人] 合計:", await c("people"));
console.log("[雇用履歴] 社員:", await c("employment_history",q=>q.eq("kind","employee")), " アルバイト:", await c("employment_history",q=>q.eq("kind","part_time")));
console.log("[在籍状況] active:", await c("people",q=>q.eq("employment_status","active")), " leave:", await c("people",q=>q.eq("employment_status","leave")), " resigned:", await c("people",q=>q.eq("employment_status","resigned")));
console.log("[番号履歴] 旧番号(legacy):", await c("person_codes",q=>q.eq("kind","legacy")), " 現社員番号:", await c("person_codes",q=>q.eq("kind","employee").eq("status","current")), " 現バイト番号:", await c("person_codes",q=>q.eq("kind","part_time").eq("status","current")));
console.log("[役割] MAS:", await c("role_grants",q=>q.eq("role","MAS")), " LEA:", await c("role_grants",q=>q.eq("role","LEA")), " AREA:", await c("role_grants",q=>q.eq("role","AREA")));
console.log("[所属]", await c("assignments"));
console.log("[登録アカウント] auth連結済み:", await c("people",q=>q.not("auth_user_id","is",null)), "（取り込みでは作らない＝代表の1のはず）");
// 採番の最大
const mx=async(p)=>{const{data}=await sb.from("person_codes").select("code").eq("kind",p).eq("status","current").order("code",{ascending:false}).limit(1);return data?.[0]?.code??"-";};
console.log("[採番] 社員 最大:", await mx("employee"), " アルバイト 最大:", await mx("part_time"));
console.log("\n（読み取りのみ）");
