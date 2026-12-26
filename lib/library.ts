// ライブラリー：ブロックの形・ひな形・分量の計算・見せる人の文字・写真のリンク。
//  見られるかどうかの判定は DB（can_view_library_page）がする。ここは見た目と入力の形だけ。
import type { SupabaseClient } from "@supabase/supabase-js";

export type Template = "recipe" | "service" | "bible" | "blank";
export type Ingredient = { name: string; qty: number | null; unit: string };
export type Step = { text: string; path?: string | null; tip?: string; video?: string };
export type Block =
  | { id: string; type: "heading"; text: string }
  | { id: string; type: "text"; text: string }
  | { id: string; type: "photo"; path: string | null; caption: string }
  | { id: string; type: "ingredients"; servings: number; items: Ingredient[] }
  | { id: string; type: "steps"; items: Step[] }
  | { id: string; type: "caution"; level: "allergy" | "warn"; text: string }
  | { id: string; type: "check"; items: string[] }
  | { id: string; type: "point"; title: string; text: string }
  | { id: string; type: "pdf"; title: string }
  | { id: string; type: "video"; title: string };
export type BlockType = Block["type"];

export type Audience = { who: "all" | "staff" | "rank"; rank_id?: string | null; where: "all" | "brands" | "stores"; brand_ids?: string[]; store_ids?: string[] };

export type PageJson = {
  id: string; category_id: string; category_name: string; template: Template; status: "draft" | "published" | "archived";
  version: number; dirty: boolean; audience: Audience; require_read: boolean; require_approval: boolean;
  published_at: string | null; updated_at: string; read_at: string | null; can_edit: boolean;
  subcategories: { id: string; name: string }[]; created_by_name: string | null; updated_by_name: string | null;
  title: string; summary: string; blocks: Block[]; tags: string[]; cover_path: string | null; change_note?: string | null; is_draft: boolean;
};

export type CategoryRow = {
  id: string; parent_id: string | null; name: string; sort_order: number; archived: boolean;
  default_audience: Audience; default_notify: boolean; default_template: Template; page_count: number;
};
export type ListRow = {
  id: string; category_id: string; template: Template; title: string; summary: string; tags: string[]; sub_ids: string[]; sub_names: string[];
  version: number; status: string; dirty: boolean; published_at: string | null; cover_path: string | null; require_read: boolean; read_at: string | null; updated_at: string;
};

export const TEMPLATE_LABEL: Record<Template, string> = { recipe: "レシピ", service: "サービスの場面", bible: "バイブルの章", blank: "白紙" };
export const TEMPLATE_KIND: Record<Template, string> = { recipe: "レシピ", service: "場面", bible: "章", blank: "ページ" };
export const TEMPLATE_COLOR: Record<Template, string> = { recipe: "#F2C35C", service: "#7FB8E0", bible: "#DB6010", blank: "#E8CDB0" };
export const BLOCK_LABEL: Record<BlockType, string> = {
  heading: "見出し", text: "文章", photo: "写真", ingredients: "材料", steps: "手順", caution: "注意", check: "チェック", point: "ポイント", pdf: "PDF", video: "動画",
};
export const ADDABLE: BlockType[] = ["heading", "text", "photo", "ingredients", "steps", "caution", "check", "point", "pdf", "video"];

export const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `b${Date.now()}${Math.random().toString(36).slice(2, 8)}`);

export function emptyBlock(type: BlockType): Block {
  const id = newId();
  switch (type) {
    case "heading": return { id, type, text: "" };
    case "text": return { id, type, text: "" };
    case "photo": return { id, type, path: null, caption: "" };
    case "ingredients": return { id, type, servings: 1, items: [{ name: "", qty: null, unit: "" }] };
    case "steps": return { id, type, items: [{ text: "" }] };
    case "caution": return { id, type, level: "warn", text: "" };
    case "check": return { id, type, items: [""] };
    case "point": return { id, type, title: "ポイント", text: "" };
    case "pdf": return { id, type, title: "" };
    case "video": return { id, type, title: "" };
  }
}

// ひな形ごとの最初のブロック
export function templateBlocks(t: Template): Block[] {
  if (t === "recipe") return [
    { id: newId(), type: "caution", level: "allergy", text: "" },
    { id: newId(), type: "ingredients", servings: 1, items: [{ name: "", qty: null, unit: "" }] },
    { id: newId(), type: "steps", items: [{ text: "" }] },
    { id: newId(), type: "point", title: "盛り付けのポイント", text: "" },
  ];
  if (t === "service") return [
    { id: newId(), type: "point", title: "この場面のねらい", text: "" },
    { id: newId(), type: "steps", items: [{ text: "" }] },
    { id: newId(), type: "point", title: "ひとことの例", text: "" },
    { id: newId(), type: "check", items: [""] },
  ];
  if (t === "bible") return [
    { id: newId(), type: "heading", text: "" },
    { id: newId(), type: "text", text: "" },
    { id: newId(), type: "point", title: "大事なこと", text: "" },
  ];
  return [{ id: newId(), type: "text", text: "" }];
}

// 分量 ×n（数字でないもの＝qty が null は変えない）
export function scaledAmount(g: Ingredient, mult: number): string {
  if (g.qty == null || !Number.isFinite(g.qty)) return g.unit;
  const v = Math.round(g.qty * mult * 100) / 100;
  return `${v}${g.unit}`;
}

export function audienceLabel(a: Audience | null | undefined, names?: { rank?: string; stores?: string[]; brands?: string[] }): string {
  const who = !a || a.who === "all" ? "全員（アルバイトも）" : a.who === "staff" ? "社員だけ" : `ランク ${names?.rank ?? "○"} 以上`;
  const where = !a || a.where === "all" ? "" : a.where === "stores" ? `・店：${(names?.stores ?? []).join("、") || "えらんだ店"}` : `・業態：${(names?.brands ?? []).join("、") || "えらんだ業態"}`;
  return who + where;
}

export const mdOf = (iso: string | null | undefined) => {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 9 * 3600e3);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
};

// ブロックとページの中の写真のパスを集める
export function photoPaths(blocks: Block[], cover?: string | null): string[] {
  const out = new Set<string>();
  if (cover) out.add(cover);
  for (const b of blocks ?? []) {
    if (b.type === "photo" && b.path) out.add(b.path);
    if (b.type === "steps") for (const s of b.items) if (s.path) out.add(s.path);
  }
  return [...out];
}

// Storage（library・非公開）の期限つきリンク。見てよいかは Storage の RLS（can_view_library_page）が決める。
export async function signLibraryPaths(supabase: SupabaseClient, paths: string[]): Promise<Record<string, string>> {
  const list = [...new Set(paths.filter(Boolean))];
  if (list.length === 0) return {};
  const { data } = await supabase.storage.from("library").createSignedUrls(list, 60 * 60);
  const map: Record<string, string> = {};
  for (const r of data ?? []) if (r.path && r.signedUrl) map[r.path] = r.signedUrl;
  return map;
}
