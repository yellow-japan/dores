// アルバイト採用「イエロータイプ診断」（設問・判定・説明）。公開OK（個人情報ではない）。サーバーと画面で同じ関数を使う。
//  v4（今）：24問。各問で「いちばん近いもの」を1つ。飛ばしてよい。答えた数で割った割合で判定（15問未満は判定できない）。
//  v3（前・保存上の版名は "v1"）：20問で1つ選ぶ。古い答えも読めるよう計算を残す。点数ではなくタイプ。良い悪いはない。
//  正本：Project「アルバイト採用_イエロータイプ診断_設問案v4.md」（代表 2026-12-21）。
//  ※ここは import なし（テストが node でそのまま読み込む）。

export type TypeKey = "sun" | "support" | "care" | "challenge" | "steady";
export const TYPE_CHECK_VERSION = "v4";
const V3_STORED = "v1"; // v3 の答えは version "v1" で保存されている
// 保存された版名 → 画面に出す版（v4 以外は v3）
export const versionLabel = (v: string | null | undefined): "v3" | "v4" => (v === "v4" ? "v4" : "v3");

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
// v3（20問・1つ選ぶ）。古い答えの計算用に残す。
export const QUESTIONS_V3: TCQuestion[] = [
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

// v4（24問・いちばん近いを1つ・飛ばせる）。
export const QUESTIONS: TCQuestion[] = [
  { id: "Q1", q: "初めての場所（新しいクラス・バイト先）で", options: O("自分から話しかけるほう", "困っている人がいると声をかけるほう", "まず周りの様子を見るほう", "すぐ輪に入っていくほう", "あいさつをきちんとして、少しずつなじむほう") },
  { id: "Q2", q: "友だちから言われそうなのは", options: O("「一緒にいると楽しい」", "「やさしいね」", "「よく気がつくね」", "「行動が早いね」", "「まじめだね」") },
  { id: "Q3", q: "グループ作業で、なりやすい役", options: O("雰囲気を明るくする役", "みんなを手伝う役", "足りないところに気づく役", "先頭に立って進める役", "決めたことを仕上げる役") },
  { id: "Q4", q: "注意されたとき、まず", options: O("「ありがとうございます！」と明るく返す", "迷惑をかけた人に謝る", "相手がどうしてほしかったか考える", "すぐやり直す", "言われたことをメモして覚える") },
  { id: "Q5", q: "自分の分が先に終わった", options: O("周りに声をかけて励ます", "「手伝うことある？」と聞く", "遅れていそうな所を見つけて手伝う", "次の作業を先に始める", "自分の分をもう一度見直す") },
  { id: "Q6", q: "掃除や片付けをするとき", options: O("しゃべりながら楽しくやる", "人がやりたがらない所をやる", "汚れやすい所に先に気づく", "とにかく早く終わらせる", "手順どおり、すみずみまでやる") },
  { id: "Q7", q: "新しく来た人がひとりでいたら", options: O("話しかけて、みんなに紹介する", "困っていることがないか聞く", "何に困っていそうか見て、そっと助ける", "「一緒にやろう」と誘う", "聞かれたことを、ていねいに教える") },
  { id: "Q8", q: "友だちの元気がないとき", options: O("笑わせて元気づける", "じっくり話を聞く", "何かあったか、さりげなく聞く", "気分転換に連れ出す", "いつもどおりに接する") },
  { id: "Q9", q: "手が空いたとき", options: O("周りに話しかける", "困っている人がいないか探す", "次に要りそうな準備をする", "自分で次の仕事を見つけてやる", "次にやることを聞きに行く") },
  { id: "Q10", q: "よく分からないまま何かを頼まれた", options: O("「了解です！」とまず引き受ける", "頼んだ人が助かるならやる", "何のためか考えながらやる", "とりあえずやってみる", "やり方を確かめてからやる") },
  { id: "Q11", q: "忙しくてバタバタのとき", options: O("声を出して乗り切る", "周りと声をかけ合う", "次に起きることを考えて先に動く", "スピードを上げる", "落ち着いて1つずつやる") },
  { id: "Q12", q: "なかなかできないことがあったら", options: O("楽しみながら続ける", "できる人に教わる", "できる人のやり方をよく見る", "できるまで何度もやる", "練習を毎日少しずつ続ける") },
  { id: "Q13", q: "うれしいのは", options: O("みんなで盛り上がったとき", "「ありがとう」と言われたとき", "気配りに気づいてもらえたとき", "目標を達成したとき", "きちんとやったことを認められたとき") },
  { id: "Q14", q: "ほめられることが多いのは", options: O("明るさ", "やさしさ", "気がきくところ", "やる気・行動力", "まじめさ・ていねいさ") },
  { id: "Q15", q: "苦手になりやすいのは", options: O("ひとりで黙々とやる作業", "人に頼ること", "思ったことをすぐ口に出すこと", "同じことのくり返し", "急な予定変更") },
  { id: "Q16", q: "約束の時間に遅れそうなとき", options: O("明るく「ごめん！」と連絡する", "待たせる相手のことが気になる", "相手が困らないよう早めに連絡する", "急いで何とか間に合わせる", "そもそも早めに出るようにしている") },
  { id: "Q17", q: "休みの日の過ごし方に近いのは", options: O("友だちと出かける", "誰かの用事を手伝う", "気になっていたことを片付ける", "新しいことをやってみる", "いつもの習慣を続ける") },
  { id: "Q18", q: "アルバイトでやってみたいのは", options: O("お客さんと楽しく話す", "仲間と助け合って働く", "お客さんに喜ばれる工夫をする", "いろいろな仕事をできるようになる", "1つ1つの仕事をきちんと覚える") },
  { id: "Q19", q: "先輩に仕事を教わるとき", options: O("明るくどんどん質問する", "先輩の手伝いもしながら覚える", "先輩のやり方をよく見て覚える", "自分でやりながら覚える", "メモを取って順番どおり覚える") },
  { id: "Q20", q: "友だちと旅行に行くなら", options: O("みんなでワイワイ楽しむ", "みんなの行きたい所に合わせる", "天気や持ち物を先に調べておく", "行き当たりばったりで楽しむ", "計画をきっちり立てる") },
  { id: "Q21", q: "チームでうまくいかなかったとき", options: O("「次がんばろう！」と明るく言う", "落ち込んでいる人を気づかう", "何がよくなかったか振り返る", "すぐ次の練習を始める", "練習の量を増やす") },
  { id: "Q22", q: "「ありがとう」の伝え方で近いのは", options: O("笑顔で大きな声で言う", "お返しに何かしてあげる", "相手が喜ぶ言葉を考えて伝える", "その場ですぐ伝える", "あとで改めてきちんと伝える") },
  { id: "Q23", q: "お客さんとしてお店に入ったとき、気になるのは", options: O("店員さんの元気さ", "店員さんどうしの仲のよさ", "細かい気づかい", "料理が出るまでの速さ", "お店のきれいさ") },
  { id: "Q24", q: "初めての仕事を任されたら", options: O("ワクワクする", "誰かの役に立てるならうれしい", "何に気をつければいいか考える", "まずやってみる", "やり方をしっかり聞いてから始める") },
];

// しきい値（スタッフで試した結果で v4.1 で直す）
export const V4_RULES = {
  MIN_ANSWERED: 15,    // これ未満は「判定できない（回答が少ない）」
  BALANCE_RATIO: 0.3,  // いちばん多いタイプの割合がこれ以下＝バランス
  SPEED_PER_Q: 3,      // 答えた1問あたりの秒数がこれ未満＝速すぎる
  PATTERN_SHARE: 0.8,  // 答えた問題のうち、画面上の同じ位置を選んだ割合がこれ以上＝同じ位置ばかり
};

export type V4Positions = Record<string, number>; // 画面での上からの位置（0〜4）

export type TypeResult = {
  version: string;
  counts: Record<TypeKey, number>;
  ratio?: Record<TypeKey, number>;   // v4：答えた数で割った割合
  answered?: number; total?: number; // v4：答えた数／問題の数
  insufficient?: boolean;            // v4：答えが少なくて判定できない（main は空・balance は false）
  main: TypeKey[]; sub: TypeKey | null; balance: boolean;
  speedFlag: boolean;
  patternFlag?: boolean;             // v4
};
const KEYS: TypeKey[] = ["sun", "support", "care", "challenge", "steady"];
const isKey = (k: unknown): k is TypeKey => typeof k === "string" && (KEYS as string[]).includes(k);

// カードを押したとき（画面とテストで同じ）。同じカードをもう一度押すと外れる。
export function togglePick(picks: Record<string, TypeKey>, qid: string, key: TypeKey): Record<string, TypeKey> {
  const next = { ...picks };
  if (next[qid] === key) delete next[qid]; else next[qid] = key;
  return next;
}
export const answeredCount = (picks: Record<string, unknown>) => QUESTIONS.filter((q) => isKey(picks?.[q.id])).length;

function scoreV3(picks: Record<string, string>, durationSec: number): TypeResult {
  const counts: Record<TypeKey, number> = { sun: 0, support: 0, care: 0, challenge: 0, steady: 0 };
  for (const q of QUESTIONS_V3) { const k = picks[q.id] as TypeKey; if (k && k in counts) counts[k]++; }
  const maxCount = Math.max(...KEYS.map((k) => counts[k]));
  const main = KEYS.filter((k) => counts[k] === maxCount);
  // サブ＝メインの次に多い（1個以上。無ければ null）
  const subCount = Math.max(0, ...KEYS.filter((k) => counts[k] < maxCount).map((k) => counts[k]));
  const sub = subCount > 0 ? (KEYS.find((k) => counts[k] === subCount) ?? null) : null;
  const balance = maxCount <= 5; // いちばん多いタイプが5個以下＝バランス
  return { version: V3_STORED, counts, main, sub, balance, speedFlag: durationSec < 60 };
}

function scoreV4(picks: Record<string, string>, durationSec: number, positions?: V4Positions): TypeResult {
  const counts: Record<TypeKey, number> = { sun: 0, support: 0, care: 0, challenge: 0, steady: 0 };
  let answered = 0;
  for (const q of QUESTIONS) { const k = picks?.[q.id]; if (isKey(k)) { counts[k]++; answered++; } }
  const ratio = Object.fromEntries(KEYS.map((k) => [k, answered ? counts[k] / answered : 0])) as Record<TypeKey, number>;
  // 同じ位置ばかり：答えた問題のうち、いちばん多い位置の割合
  const posCount = new Map<number, number>();
  for (const q of QUESTIONS) {
    const pos = positions?.[q.id];
    if (isKey(picks?.[q.id]) && typeof pos === "number") posCount.set(pos, (posCount.get(pos) ?? 0) + 1);
  }
  const base = { version: TYPE_CHECK_VERSION, counts, ratio, answered, total: QUESTIONS.length,
    speedFlag: answered > 0 && durationSec / answered < V4_RULES.SPEED_PER_Q,
    patternFlag: answered > 0 && Math.max(0, ...posCount.values()) / answered >= V4_RULES.PATTERN_SHARE };
  if (answered < V4_RULES.MIN_ANSWERED) return { ...base, insufficient: true, main: [], sub: null, balance: false };
  const max = Math.max(...KEYS.map((k) => counts[k]));
  const main = KEYS.filter((k) => counts[k] === max);
  const rest = KEYS.filter((k) => counts[k] < max);
  const second = rest.length ? Math.max(...rest.map((k) => counts[k])) : 0;
  const sub = second > 0 ? (rest.find((k) => counts[k] === second) ?? null) : null;
  return { ...base, insufficient: false, main, sub, balance: max / answered <= V4_RULES.BALANCE_RATIO };
}

// 判定：版を見て v4／v3 の計算を使い分ける。durationSec＝答えた秒数。
export function scoreTypeCheck(input: { version?: string; picks: unknown; durationSec: number; positions?: V4Positions }): TypeResult {
  if (input.version === "v4") return scoreV4((input.picks ?? {}) as Record<string, string>, input.durationSec, input.positions);
  return scoreV3((input.picks ?? {}) as Record<string, string>, input.durationSec);
}

// 分析・名簿用の1語（balance優先、次にメイン先頭）
export function typeMainKey(r: { balance: boolean; main: string[]; insufficient?: boolean }): string {
  if (r.insufficient) return "insufficient";
  return r.balance ? "balance" : (r.main?.[0] ?? "balance");
}
export const INSUFFICIENT = { emoji: "…", name: "判定できない（回答が少ない）" };
// 表示名（例「☀️ 太陽タイプ（サブ：👀 気配り）」）
export function typeLabel(main: string[], sub: string | null, balance: boolean): string {
  if (balance) return `${BALANCE.emoji} ${BALANCE.name}`;
  const mains = main.map((k) => `${TYPES[k as TypeKey]?.emoji ?? ""} ${TYPES[k as TypeKey]?.name ?? k}`).join(" × ");
  const subLabel = sub ? `（サブ：${TYPES[sub as TypeKey]?.emoji ?? ""} ${TYPES[sub as TypeKey]?.name ?? sub}）` : "";
  return mains + subLabel;
}

// ---- 診断のたしかめ（本部だけ・名前なし）。DB の type_check_validation_data() の元データから割合を出す ----
export const VALIDATION_RULES = {
  SKEW_SHARE: 0.7, // 1つの答えにこれ以上集まる問題に印（効いていない）
  SKIP_SHARE: 0.2, // 飛ばされた割合がこれ以上の問題に印
  LOW_HIT: 0.3,    // その問題で選んだ答えのタイプが最終メインと同じ割合がこれ未満の問題に印（入れ替え候補）
  BALANCE_TRY: [0.24, 0.27, 0.3, 0.33, 0.36, 0.4], // バランスのしきい値を変えたときの試算
};
export type ValidationData = {
  responses: { who: number | null; source: string; version: string; picks: Record<string, string> | null; result: TypeResult | null }[];
  pairs: { rating: string; main: string[] | null; version: string }[];
};
const rate = (a: number, b: number) => (b > 0 ? a / b : null);

export function computeValidation(d: ValidationData) {
  // 1) 見立てと診断が合った割合（見立てのタイプが診断のメインに入っていれば「合った」。判定できない人は数えない。タイプ別＝診断のメイン先頭ごと）
  const byType = Object.fromEntries(KEYS.map((k) => [k, { total: 0, match: 0 }])) as Record<TypeKey, { total: number; match: number }>;
  let total = 0, match = 0;
  for (const p of d.pairs) {
    const main = p.main ?? [];
    if (main.length === 0) continue;
    const hit = main.includes(p.rating);
    total++; if (hit) match++;
    const k = main[0];
    if (isKey(k)) { byType[k].total++; if (hit) byType[k].match++; }
  }

  // 2)3) 問題ごと（v4 の答えだけ。飛ばした割合は v4 の全員が分母・それ以外は答えた人が分母）
  const v4 = d.responses.filter((r) => r.version === "v4" && r.result);
  const judged = v4.filter((r) => !r.result!.insufficient);
  const questions = QUESTIONS.map((q) => {
    const picked = Object.fromEntries(KEYS.map((k) => [k, 0])) as Record<TypeKey, number>;
    let n = 0, hit = 0, hitBase = 0;
    for (const r of v4) {
      const k = r.picks?.[q.id];
      if (!isKey(k)) continue;
      n++; picked[k]++;
      if (!r.result!.insufficient) { hitBase++; if (r.result!.main.includes(k)) hit++; }
    }
    const top = Math.max(...KEYS.map((k) => picked[k]));
    const topShare = rate(top, n), skipShare = rate(v4.length - n, v4.length), hitRate = rate(hit, hitBase);
    return { id: q.id, q: q.q, n, picked, topShare, skipShare, hitRate,
      skewed: topShare != null && topShare >= VALIDATION_RULES.SKEW_SHARE,
      manySkips: skipShare != null && skipShare >= VALIDATION_RULES.SKIP_SHARE,
      lowHit: hitRate != null && hitRate < VALIDATION_RULES.LOW_HIT };
  });

  // 4) 2回答えた人：最後の2回でメインが同じか（メインが重なれば同じ。判定できない回は除く）
  const byWho = new Map<number, string[][]>();
  for (const r of judged) {
    if (r.who == null) continue;
    byWho.set(r.who, [...(byWho.get(r.who) ?? []), r.result!.main]);
  }
  let retestPeople = 0, retestSame = 0;
  for (const mains of byWho.values()) {
    if (mains.length < 2) continue;
    retestPeople++;
    const [a, b] = mains.slice(-2);
    if (a.some((k) => b.includes(k))) retestSame++;
  }

  // 5) バランスのしきい値の試算（いちばん多いタイプの割合がしきい値以下の人数。判定できない人は除く）
  const tops = judged.map((r) => Math.max(...KEYS.map((k) => r.result!.ratio?.[k] ?? 0)));
  const balanceSim = VALIDATION_RULES.BALANCE_TRY.map((t) => ({ threshold: t, count: tops.filter((m) => m <= t + 1e-9).length, current: t === V4_RULES.BALANCE_RATIO }));

  return {
    agreement: { total, match, rate: rate(match, total), byType },
    questions, v4Count: v4.length, judgedCount: judged.length,
    retest: { people: retestPeople, same: retestSame, rate: rate(retestSame, retestPeople) },
    balanceSim,
  };
}
