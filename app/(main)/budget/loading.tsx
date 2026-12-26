import PageLoading from "@/components/ui/PageLoading";

// 予算管理（重い画面）の読み込み中
export default function Loading() {
  return <PageLoading cards={4} />;
}
