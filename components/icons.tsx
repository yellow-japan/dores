// 白い線だけのシンプルなアイコン（絵文字は使わない / design-guidelines 4）
// stroke=currentColor・fillなし。size は親の font-size に追従。
type P = { className?: string };
const base = {
  width: 24,
  height: 24,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

export const IconHome = (p: P) => (
  <svg {...base} className={p.className}><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V21h14V9.5" /><path d="M9.5 21v-6h5v6" /></svg>
);
export const IconBell = (p: P) => (
  <svg {...base} className={p.className}><path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z" /><path d="M10 20a2 2 0 0 0 4 0" /></svg>
);
export const IconStore = (p: P) => (
  <svg {...base} className={p.className}><path d="M4 9.5 5.5 4h13L20 9.5" /><path d="M4 9.5a2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0" /><path d="M5 11v9h14v-9" /><path d="M9.5 20v-5h5v5" /></svg>
);
export const IconPeople = (p: P) => (
  <svg {...base} className={p.className}><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><path d="M16 6.2a3 3 0 0 1 0 5.6" /><path d="M16.5 14.2A5.5 5.5 0 0 1 20.5 19" /></svg>
);
export const IconReport = (p: P) => (
  <svg {...base} className={p.className}><path d="M6 3h9l4 4v14H6Z" /><path d="M15 3v4h4" /><path d="M9 12h7M9 15.5h7M9 8.5h3" /></svg>
);
export const IconChart = (p: P) => (
  <svg {...base} className={p.className}><path d="M4 4v16h16" /><path d="M8 16v-4M12 16v-7M16 16v-3" /></svg>
);
export const IconYen = (p: P) => (
  <svg {...base} className={p.className}><circle cx="12" cy="12" r="9" /><path d="M8.5 8 12 12l3.5-4M12 12v5M9.5 13.5h5M9.5 15.5h5" /></svg>
);
export const IconRecruit = (p: P) => (
  <svg {...base} className={p.className}><circle cx="10" cy="8" r="3" /><path d="M4.5 19a5.5 5.5 0 0 1 11 0" /><path d="M18 8v6M15 11h6" /></svg>
);
export const IconGear = (p: P) => (
  <svg {...base} className={p.className}><circle cx="12" cy="12" r="3" /><path d="M12 2.5v2.2M12 19.3v2.2M4.6 7l1.9 1.1M17.5 15.9l1.9 1.1M4.6 17l1.9-1.1M17.5 8.1l1.9-1.1" /></svg>
);
export const IconLogout = (p: P) => (
  <svg {...base} className={p.className}><path d="M15 4h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-3" /><path d="M10 12H3M6 8l-3 4 3 4" /></svg>
);
export const IconBuildings = (p: P) => (
  <svg {...base} className={p.className}><path d="M3 21h18" /><path d="M5 21V7l6-3v17" /><path d="M11 21V9l8 3v9" /><path d="M8 9v0M8 13v0M8 17v0M15 14v0M15 18v0" /></svg>
);
export const IconRocket = (p: P) => (
  <svg {...base} className={p.className}><path d="M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2" /><path d="M9 11a9 9 0 0 1 9-9c.5 2.5-.5 6-4 9-2 1.7-4 2.5-5 3l-2-2c.5-1 1.3-3 2-4Z" /><circle cx="15" cy="8" r="1.3" /></svg>
);
export const IconHistory = (p: P) => (
  <svg {...base} className={p.className}><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" /><path d="M5 3v4h4" /><path d="M12 8v4l3 2" /></svg>
);
export const IconDoor = (p: P) => (
  <svg {...base} className={p.className}><path d="M14 3H6v18h8" /><path d="M14 3l4 2v14l-4 2V3Z" /><path d="M11 12v0" /></svg>
);
export const IconGrid = (p: P) => (
  <svg {...base} className={p.className}><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></svg>
);
export const IconUser = (p: P) => (
  <svg {...base} className={p.className}><circle cx="12" cy="8" r="3.4" /><path d="M5 20a7 7 0 0 1 14 0" /></svg>
);
export const IconSearch = (p: P) => (
  <svg {...base} className={p.className}><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4-4" /></svg>
);
export const IconStar = (p: P) => (
  <svg {...base} className={p.className}><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 17.9 6.8 19.6l1-5.8-4.3-4.1 5.9-.9Z" /></svg>
);
export const IconChat = (p: P) => (
  <svg {...base} className={p.className}><path d="M4 5h16v11H9l-4 3v-3H4Z" /><path d="M8 9.5h8M8 12.5h5" /></svg>
);
export const IconClock = (p: P) => (
  <svg {...base} className={p.className}><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.2 2" /></svg>
);
export const IconTask = (p: P) => (
  <svg {...base} className={p.className}><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8.5 12.2l2.3 2.3 4.7-5" /></svg>
);
export const IconCalendar = (p: P) => (
  <svg {...base} className={p.className}><rect x="3.5" y="5" width="17" height="16" rx="2.5" /><path d="M3.5 9.5h17M8 3v4M16 3v4" /></svg>
);
export const IconTarget = (p: P) => (
  <svg {...base} className={p.className}><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="1" /></svg>
);
export const IconBook = (p: P) => (
  <svg {...base} className={p.className}><path d="M5 4h9a2 2 0 0 1 2 2v14H7a2 2 0 0 0-2 2V4Z" /><path d="M16 6h3v14h-3" /></svg>
);

// --- 機能の一覧（/apps）で、機能ごとにちがうアイコンにするための追加（2026-12-26 デザインをクリーム色に） ---
export const IconPhone = (p: P) => (
  <svg {...base} className={p.className}><rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18.5h2" /></svg>
);
export const IconCoins = (p: P) => (
  <svg {...base} className={p.className}><ellipse cx="9" cy="7" rx="5" ry="2.5" /><path d="M4 7v4c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5V7" /><path d="M10 15.4c.6.1 1.3.1 2 .1 2.8 0 5-1.1 5-2.5V9.6" /><path d="M14 11.2c1.8.3 3 1 3 1.8" /><path d="M4 11v4c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5" /></svg>
);
export const IconCalc = (p: P) => (
  <svg {...base} className={p.className}><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 7h8" /><path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01M8.5 15h.01M12 15h.01M15.5 15h.01M8.5 18h.01M12 18h.01M15.5 18h.01" /></svg>
);
export const IconClipboard = (p: P) => (
  <svg {...base} className={p.className}><path d="M9 4H6.5A1.5 1.5 0 0 0 5 5.5v14A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-14A1.5 1.5 0 0 0 17.5 4H15" /><rect x="9" y="2.5" width="6" height="3" rx="1" /><path d="M8.5 11h7M8.5 14.5h7M8.5 18h4" /></svg>
);
export const IconSparkle = (p: P) => (
  <svg {...base} className={p.className}><path d="M12 3v4M12 17v4M3 12h4M17 12h4" /><path d="m6 6 2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" /></svg>
);
export const IconFlag = (p: P) => (
  <svg {...base} className={p.className}><path d="M5 21V4" /><path d="M5 4h11l-2 4 2 4H5" /></svg>
);
export const IconTrend = (p: P) => (
  <svg {...base} className={p.className}><path d="M3 17 9 11l4 4 8-8" /><path d="M15 7h6v6" /></svg>
);
export const IconBars = (p: P) => (
  <svg {...base} className={p.className}><path d="M4 20h16" /><path d="M7 17v-5M12 17V7M17 17v-8" /></svg>
);
export const IconCalGrid = (p: P) => (
  <svg {...base} className={p.className}><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 9.5h17M8 3v4M16 3v4" /><path d="M7.5 13h2M11 13h2M14.5 13h2M7.5 16.5h2M11 16.5h2" /></svg>
);
export const IconIdCard = (p: P) => (
  <svg {...base} className={p.className}><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="8.5" cy="11" r="2" /><path d="M5.5 16a3 3 0 0 1 6 0" /><path d="M14 10h4M14 13.5h4" /></svg>
);
export const IconListCheck = (p: P) => (
  <svg {...base} className={p.className}><path d="m4 6.5 1.5 1.5L8 5.5M4 12.5 5.5 14 8 11.5M4 18.5 5.5 20 8 17.5" /><path d="M11 7h9M11 13h9M11 19h9" /></svg>
);
export const IconStamp = (p: P) => (
  <svg {...base} className={p.className}><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.5 2" /><path d="M5 4.5 3 6.5M19 4.5l2 2" /></svg>
);
export const IconUpload = (p: P) => (
  <svg {...base} className={p.className}><path d="M12 16V4" /><path d="m7 9 5-5 5 5" /><path d="M4 16v3.5A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5V16" /></svg>
);
export const IconPie = (p: P) => (
  <svg {...base} className={p.className}><path d="M12 3a9 9 0 1 0 9 9h-9Z" /><path d="M15 3.5A9 9 0 0 1 20.5 9H15Z" /></svg>
);
export const IconBookOpen = (p: P) => (
  <svg {...base} className={p.className}><path d="M3 5.5c3-1 6-1 9 1 3-2 6-2 9-1V19c-3-1-6-1-9 1-3-2-6-2-9-1Z" /><path d="M12 6.5V20" /></svg>
);
