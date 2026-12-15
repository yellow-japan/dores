"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { setLaborSetting } from "@/app/(main)/labor/actions";
import type { LaborSetting } from "@/lib/labor";
import { panel } from "@/components/ui/surface";

const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const toMin = (hhmmStr: string) => { const [h, m] = hhmmStr.split(":").map(Number); return (h || 0) * 60 + (m || 0); };

// 入力1行（親の再描画で作り直されないよう、コンポーネントの外に置く＝入力中にフォーカスが外れない）
function Field({ label, value, set, suffix, w = "w-24", disabled }: { label: string; value: string; set: (v: string) => void; suffix?: string; w?: string; disabled?: boolean }) {
  return (
    <label className="flex items-center justify-between gap-2 py-1.5">
      <span className="text-sm text-white/85">{label}</span>
      <span className="flex items-center gap-1">
        <input value={value} onChange={(e) => set(e.target.value)} disabled={disabled} readOnly={disabled}
          className={`${w} rounded-lg border border-white/25 bg-black/45 px-2 py-1 text-right text-white disabled:border-white/10 disabled:bg-white/5 disabled:text-white/70`} />
        {suffix && <span className="text-xs text-white/75">{suffix}</span>}
      </span>
    </label>
  );
}

export default function LaborSettingForm({ storeId, storeName, setting, canEdit }: { storeId: string; storeName: string; setting: LaborSetting; canEdit: boolean }) {
  const router = useRouter();
  const s = setting;
  const [wd, setWd] = useState(String(s.part_wage_weekday));
  const [we, setWe] = useState(String(s.part_wage_weekend));
  const [night, setNight] = useState(String(s.night_mult));
  const [staffMonthly, setStaffMonthly] = useState(s.staff_monthly?.toString() ?? "");
  const [staffCount, setStaffCount] = useState(s.staff_count?.toString() ?? "");
  const [staffCoef, setStaffCoef] = useState(String(s.staff_coef));
  const [partCoef, setPartCoef] = useState(String(s.part_coef));
  const [breakH, setBreakH] = useState(String(s.break_threshold_h));
  const [breakMin, setBreakMin] = useState(String(s.break_minutes));
  const [open, setOpen] = useState(hhmm(s.open_min));
  const [close, setClose] = useState(s.close_min >= 1440 ? `${Math.floor(s.close_min / 60)}:${String(s.close_min % 60).padStart(2, "0")}` : hhmm(s.close_min));
  const [bizDays, setBizDays] = useState(String(s.biz_days));
  const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true); setMsg("");
    const r = await setLaborSetting({
      storeId, wd: Number(wd), we: Number(we), night: Number(night),
      staffMonthly: staffMonthly.trim() === "" ? null : Number(staffMonthly), staffCount: staffCount.trim() === "" ? null : Number(staffCount),
      staffCoef: Number(staffCoef), partCoef: Number(partCoef), breakH: Number(breakH), breakMin: Number(breakMin),
      open: toMin(open), close: toMin(close), bizDays: Number(bizDays),
    });
    setBusy(false); setMsg(r.ok ? "保存しました" : r.error ?? "保存に失敗しました");
    if (r.ok) router.refresh();
  }

  const ro = !canEdit; // 本部以外は見るだけ
  return (
    <div className="mx-auto w-full max-w-md px-4 pb-24 pt-4">
      <div className="flex items-center gap-2">
        <Link href={`/labor?s=${storeId}`} className="text-sm text-white/80">‹ シミュレーター</Link>
        <h1 className="text-xl font-bold text-white">店の設定 — {storeName}</h1>
      </div>
      {ro && <p className="mt-2 rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-sm text-white/85">この設定を変えられるのは本部だけです。ここでは今の内容を見るだけです。</p>}
      <div className={`mt-3 divide-y divide-white/10 ${panel} p-4`}>
        <Field label="アルバイト時給（平日）" value={wd} set={setWd} suffix="円" disabled={ro} />
        <Field label="アルバイト時給（土日祝）" value={we} set={setWe} suffix="円" disabled={ro} />
        <Field label="深夜割増（22-5時）" value={night} set={setNight} suffix="×" w="w-16" disabled={ro} />
        <Field label="社員の平均月給" value={staffMonthly} set={setStaffMonthly} suffix="円" disabled={ro} />
        <Field label="社員の人数" value={staffCount} set={setStaffCount} suffix="人" w="w-16" disabled={ro} />
        <Field label="社員費係数" value={staffCoef} set={setStaffCoef} w="w-16" disabled={ro} />
        <Field label="アルバイト費係数" value={partCoef} set={setPartCoef} w="w-16" disabled={ro} />
        <Field label="休憩の基準" value={breakH} set={setBreakH} suffix="時間超で" w="w-16" disabled={ro} />
        <Field label="休憩の長さ" value={breakMin} set={setBreakMin} suffix="分" w="w-16" disabled={ro} />
        <Field label="営業開始（HH:MM）" value={open} set={setOpen} w="w-20" disabled={ro} />
        <Field label="営業終了（翌日は26:00等）" value={close} set={setClose} w="w-20" disabled={ro} />
        <Field label="月の営業日数" value={bizDays} set={setBizDays} suffix="日" w="w-16" disabled={ro} />
      </div>
      <p className="mt-2 text-xs text-white/75">社員費＝月給×人数×係数÷営業日数（1日あたり）。個人ごとの時給は持ちません。</p>
      {canEdit && (
        <>
          <button onClick={save} disabled={busy} className="mt-3 rounded-xl bg-amber-400 px-5 py-2.5 font-semibold text-black disabled:opacity-50">{busy ? "保存中…" : "保存する"}</button>
          {msg && <span className="ml-2 text-sm text-amber-300">{msg}</span>}
        </>
      )}
    </div>
  );
}
