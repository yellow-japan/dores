import PageLoading from "@/components/ui/PageLoading";

// 画面を移るあいだの枠（すべての画面に効く）
export default function Loading() {
  return <PageLoading cards={3} />;
}
