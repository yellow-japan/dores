// Supabase(PostgREST) は1回で最大1000行までしか返さない（それ以上は黙って切れる）。
// 全店×1か月の日ごとの行のように1000行をこえうる読み込みは、これで1000行ずつ全部読む。
//   page(from, to) … .range(from, to) を付けた問い合わせを返す関数。並びが決まっていること（order を付ける）。
export const PAGE_ROWS = 1000;

export async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  pageRows: number = PAGE_ROWS,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += pageRows) {
    const { data, error } = await page(from, from + pageRows - 1);
    if (error) throw error;
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < pageRows) return out;
  }
}
