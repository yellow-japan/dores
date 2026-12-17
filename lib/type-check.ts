// アルバイト採用「イエロータイプ診断」v3（設問・判定・説明）。公開OK（個人情報ではない）。サーバーと画面で同じ関数を使う。
//  正本：Project「アルバイト採用_イエロータイプ診断_設問案v3.md」。点数ではなくタイプ。良い悪いはない。

export type TypeKey = "sun" | "support" | "care" | "challenge" | "steady";
export const TYPE_CHECK_VERSION = "v1";

export type TypeInfo = { key: TypeKey; emoji: string; name: string; feature: string; good: string; grow: string; ask: string };
export const TYPES: Record<TypeKey, TypeInfo> = {
  sun: { key: "sun", emoji: "☀️", name: "太陽タイプ", feature: "明るく元気で、いるだけで場がパッと明るくなる。笑顔が自然に出る。", good: "お出迎え・お見送り、お客様との会話、忙しい時間の声出し。", grow: "「その笑顔でお店が明るくなってる」と明るさをほめる。ていねいさ（確認・片付け）は一緒にやりながら覚えてもらう。", ask: "最近、人を笑顔にしたことはありますか？" },
  support: { key: "support", emoji: "🤝", name: "サポータータイプ", feature: "やさしく、困っている人を放っておけない。チームを下から支える。", good: "新人のフォロー、ホールとキッチンの間のつなぎ、助け合いが多いシフト。", grow: "「ありがとう、助かった」をしっかり伝える。抱え込みすぎていないか、ときどき声をかける。", ask: "誰かのために動いて、喜ばれたことはありますか？" },
  care: { key: "care", emoji: "👀", name: "気配りタイプ", feature: "よく周りを見ていて、言われる前に気づく。人の気持ちを考えられる。", good: "お客様の様子に合わせた声かけ、空いたお皿やグラスへの気づき、先回りの準備。", grow: "気づいたことを「言葉にして動く」練習をする。気配りに気づいたらすぐほめる。", ask: "人に言われる前に、自分から動けたことはありますか？" },
  challenge: { key: "challenge", emoji: "🔥", name: "チャレンジタイプ", feature: "行動が早く、まずやってみる。目標があると燃える。", good: "ピークタイムの動き、新しい仕事を覚えること、目標のあるイベントや売上づくり。", grow: "小さな目標を一緒に決めて、達成したら一緒に喜ぶ。急ぎすぎたときはていねいさも大事と伝える。", ask: "あきらめずに、やり切ったことを教えてください。" },
  steady: { key: "steady", emoji: "🌱", name: "コツコツタイプ", feature: "まじめで素直。言われたことをきちんと守り、ていねいに積み上げる。", good: "仕込み・準備、清掃や整理整頓、決まった手順の仕事、長く続けて頼れる存在に。", grow: "手順をはっきり伝える。できたことを具体的にほめる。慣れたら少しずつ人前に出る役も任せる。", ask: "ずっと続けていることはありますか？" },
};
export const BALANCE = { emoji: "🌈", name: "バランスタイプ", feature: "いろいろな良さを少しずつ持っていて、場面に合わせて動ける。", good: "どのポジションでも。いろいろ試して得意を一緒に見つける。", grow: "", ask: "自分でいちばん得意だと思うことは何ですか？" };

export type TCOption = { key: TypeKey; label: string };
export type TCQuestion = { id: string; q: string; options: TCOption[] };

// 画面には出さないタイプ記号の順で option を定義（画面ではシャッフルする）
const O = (sun: string, support: string, care: string, challenge: string, steady: string): TCOption[] => [
  { key: "sun", label: sun }, { key: "support", label: support }, { key: "care", label: care }, { key: "challenge", label: challenge }, { key: "steady", label: steady },
];
export const QUESTIONS: TCQuestion[] = [
  { id: "Q1", q: "新しいクラスやバイト先で、初めて会う人がいたら？", options: O("自分から明るく話しかける", "困っていそうな人がいたら、声をかける", "相手の様子を見て、話しやすいタイミングで話す", "早くなじめるよう、どんどん輪に入っていく", "まずは、あいさつをきちんとする") },
  { id: "Q2", q: "友だちからよく言われるのは？", options: O("「一緒にいると元気になる」", "「やさしいね」", "「よく気がつくね」", "「行動が早いね」", "「まじめで、しっかりしてるね」") },
  { id: "Q3", q: "グループ作業で、なりやすい役は？", options: O("場を盛り上げる役", "みんなを手伝う役", "足りないところに気づいて、補う役", "先頭に立って進める役", "決まったことを、きちんと仕上げる役") },
  { id: "Q4", q: "人から注意されたら？", options: O("「ありがとう！」と明るく受け止める", "迷惑をかけた人に、まず謝る", "相手がどうしてほしかったのか考える", "すぐにやり直して、取り返す", "言われたことを覚えて、次は必ず守る") },
  { id: "Q5", q: "少し疲れている日に、友だちと会う約束がある。", options: O("会えば元気が出るので、楽しむ", "相手が楽しみにしているなら、行く", "相手の都合も考えて、早めに相談する", "「行こう！」とすぐ気持ちを切りかえる", "約束は約束なので、きちんと守る") },
  { id: "Q6", q: "グループ作業で、自分の分が先に終わった。", options: O("みんなに声をかけて、励ます", "手伝えることがないか、聞く", "遅れていそうなところを見つけて、手伝う", "次の作業を、先に始める", "自分の分を、もう一度見直す") },
  { id: "Q7", q: "掃除や片付けの係になったら？", options: O("楽しくなるよう、声をかけながらやる", "人がやりたがらない所を、引き受ける", "汚れやすい所に気づいて、先にきれいにする", "早く終わらせようと、テキパキやる", "決められた手順どおり、ていねいにやる") },
  { id: "Q8", q: "新しく来た人が、ひとりでいたら？", options: O("明るく話しかけて、輪に入れる", "困っていることがないか、聞く", "何に困っていそうか見て、そっとフォローする", "「一緒にやろう！」と誘う", "聞かれたら、ていねいに教える") },
  { id: "Q9", q: "その場にいない人の悪口が始まったら？", options: O("明るい話題に変える", "その人のいいところを話す", "空気を読んで、さりげなく話をそらす", "「本人に直接言おうよ」と言う", "話にはのらない") },
  { id: "Q10", q: "友だちの元気がないことに気づいたら？", options: O("笑わせて、元気づける", "じっくり話を聞く", "何かあったか、さりげなく聞いてみる", "気分転換に、外に連れ出す", "いつもどおり、変わらずに接する") },
  { id: "Q11", q: "頼まれたことが終わって、手が空いた。", options: O("周りに声をかけて、雰囲気を明るくする", "誰か困っていないか、聞く", "次に必要になりそうな準備をする", "自分から次の仕事を見つけて、やる", "次にやることを、確認しに行く") },
  { id: "Q12", q: "友だちの誕生日には？", options: O("みんなで盛り上がる企画をする", "手紙やプレゼントを用意する", "相手が本当に喜びそうなことを考える", "サプライズを計画して、実行する", "忘れずに「おめでとう」を伝える") },
  { id: "Q13", q: "友だちや家族とごはんに行ったとき、あなたは？", options: O("会話を盛り上げる", "料理を取り分ける", "飲み物や取り皿がないことに気づく", "お店選びや予約をする", "注文やお会計をまとめる") },
  { id: "Q14", q: "理由がよく分からないまま、何かを頼まれた。", options: O("「了解！」と明るく引き受ける", "頼んだ人が助かるなら、とやる", "何のためか考えながら、やる", "まず、すぐにやってみる", "やり方を確認してから、きちんとやる") },
  { id: "Q15", q: "忙しくて、余裕がないとき。", options: O("声を出して、明るく乗り切る", "周りと声をかけ合って、助け合う", "次に何が起きそうか考えて、先に動く", "スピードを上げて、どんどん片付ける", "落ち着いて、1つずつ確実にやる") },
  { id: "Q16", q: "夢や目標に近いのは？", options: O("楽しいことを、たくさんしたい", "誰かの役に立ちたい", "人の気持ちが分かる大人になりたい", "大きなことに挑戦したい", "決めた目標を、コツコツかなえたい") },
  { id: "Q17", q: "なかなかうまくできないことがあったら？", options: O("楽しみながら続けて、そのうちできるようになる", "できる人に教えてもらう", "できる人のやり方をよく見て、まねする", "できるまで、何度もやる", "練習の計画を立てて、毎日続ける") },
  { id: "Q18", q: "いちばんうれしいのは？", options: O("みんなで盛り上がったとき", "「ありがとう」と言われたとき", "自分の気配りに、気づいてもらえたとき", "目標を達成したとき", "きちんとやったことを、認めてもらえたとき") },
  { id: "Q19", q: "学校・部活・前のバイトなどで、ほめられたことが多いのは？", options: O("明るさ・元気なところ", "やさしさ・面倒見のよさ", "気がきくところ", "行動力・やる気", "まじめさ・ていねいさ") },
  { id: "Q20", q: "アルバイトで、やってみたいことは？", options: O("お客さんと楽しく話したい", "仲間と助け合って働きたい", "お客さんに喜ばれる工夫をしたい", "いろいろな仕事ができるようになりたい", "1つ1つの仕事を、きちんと覚えたい") },
];

export type TypeResult = { version: string; counts: Record<TypeKey, number>; main: TypeKey[]; sub: TypeKey | null; balance: boolean; speedFlag: boolean };
const KEYS: TypeKey[] = ["sun", "support", "care", "challenge", "steady"];

// 判定：picks＝{Q1:'sun',...}（20問）。durationSec＝答えた秒数。
export function scoreTypeCheck(picks: Record<string, string>, durationSec: number): TypeResult {
  const counts: Record<TypeKey, number> = { sun: 0, support: 0, care: 0, challenge: 0, steady: 0 };
  for (const q of QUESTIONS) { const k = picks[q.id] as TypeKey; if (k && k in counts) counts[k]++; }
  const maxCount = Math.max(...KEYS.map((k) => counts[k]));
  const main = KEYS.filter((k) => counts[k] === maxCount);
  // サブ＝メインの次に多い（1個以上。無ければ null）
  const subCount = Math.max(0, ...KEYS.filter((k) => counts[k] < maxCount).map((k) => counts[k]));
  const sub = subCount > 0 ? (KEYS.find((k) => counts[k] === subCount) ?? null) : null;
  const balance = maxCount <= 5; // いちばん多いタイプが5個以下＝バランス
  return { version: TYPE_CHECK_VERSION, counts, main, sub, balance, speedFlag: durationSec < 60 };
}

// 分析・名簿用の1語（balance優先、次にメイン先頭）
export function typeMainKey(r: { balance: boolean; main: string[] }): string {
  return r.balance ? "balance" : (r.main?.[0] ?? "balance");
}
// 表示名（例「☀️ 太陽タイプ（サブ：👀 気配り）」）
export function typeLabel(main: string[], sub: string | null, balance: boolean): string {
  if (balance) return `${BALANCE.emoji} ${BALANCE.name}`;
  const mains = main.map((k) => `${TYPES[k as TypeKey]?.emoji ?? ""} ${TYPES[k as TypeKey]?.name ?? k}`).join(" × ");
  const subLabel = sub ? `（サブ：${TYPES[sub as TypeKey]?.emoji ?? ""} ${TYPES[sub as TypeKey]?.name ?? sub}）` : "";
  return mains + subLabel;
}
