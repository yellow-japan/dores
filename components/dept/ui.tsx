import { SC, cardCls } from "@/components/store/StoreToday";

export { SC, cardCls };

// 文字は全部カードの上に置く（背景のイラストの上に直接は書かない）。
export function DeptMessage({ text }: { text: string }) {
  return (
    <div className="mx-auto max-w-md p-4">
      <p className={`${cardCls} m-0 text-sm`} style={{ background: SC.card, color: SC.text }}>{text}</p>
    </div>
  );
}

export function DCard({ title, right, id, children }: { title: string; right?: React.ReactNode; id?: string; children: React.ReactNode }) {
  return (
    <section id={id} className={`${cardCls} flex scroll-mt-20 flex-col gap-3`} style={{ background: SC.card, color: SC.text }}>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
        <h2 className="m-0 whitespace-nowrap text-lg font-bold">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

export const inputCls = "w-full rounded-xl border px-3 py-2.5 text-[15px] focus:outline-none";
export const inputStyle = { background: "#FFFFFF", borderColor: "rgba(91,41,8,0.18)", color: SC.text } as const;
export const btnPrimary = "flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-bold text-white disabled:opacity-50";
export const btnSoft = "flex min-h-11 items-center justify-center rounded-xl px-3 text-sm font-bold disabled:opacity-50";
