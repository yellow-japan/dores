import { IconHome, IconBuildings, IconRocket, IconHistory, IconGear, IconTarget, IconStore, IconBell } from "@/components/icons";

export type PNav = {
  key: string;
  label: string;
  href: string;
  Icon: (p: { className?: string }) => React.ReactElement;
};

// DO'reS運営のドック（白い線のアイコン）
export const PLATFORM_NAV: PNav[] = [
  { key: "home", label: "ホーム", href: "/platform", Icon: IconHome },
  { key: "companies", label: "会社", href: "/platform/companies", Icon: IconBuildings },
  { key: "deploy", label: "開発と反映", href: "/platform/deploy", Icon: IconRocket },
  { key: "access", label: "見られる人", href: "/platform/access", Icon: IconTarget },
  { key: "homewidgets", label: "ホーム並び", href: "/platform/home", Icon: IconStore },
  { key: "notifications", label: "通知", href: "/platform/notifications", Icon: IconBell },
  { key: "records", label: "記録", href: "/platform/records", Icon: IconHistory },
  { key: "settings", label: "設定", href: "/platform/settings", Icon: IconGear },
];
