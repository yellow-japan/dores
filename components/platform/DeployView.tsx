import FeatureAdminList from "@/components/platform/FeatureAdminList";
import type { FeatureRow, TenantRow, TenantFeatureRow, LayerRow } from "@/lib/platform";

// 「開発と反映」：機能の一覧（層ごと・段階で絞り込み）＋追加/編集＋会社ごとの反映。
export default function DeployView({
  layers,
  features,
  tenants,
  matrix,
}: {
  layers: LayerRow[];
  features: FeatureRow[];
  tenants: TenantRow[];
  matrix: TenantFeatureRow[];
}) {
  return <FeatureAdminList layers={layers} features={features} tenants={tenants} matrix={matrix} />;
}
