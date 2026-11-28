// 名前を書いてよい所を限る語（運営会社の名前・相談の窓口の名前）。
// 2026-11-28 代表：運営者情報と個人情報のページには運営会社の名前を、相談の案内には窓口の名前を出す。
// それ以外の所（記事の本文など）には出さない。書いてよい所の判定は build.mjs の assertClean と stripNameOk。
// 語は伏せ字（base64）で持つ。中身：運営会社の名前（英字1つ・カタカナ1つ）と、窓口の名前（英字1つ・カタカナ1つ）。
// 追加する時は `node -e 'console.log(Buffer.from("語").toString("base64"))'` で作る。
const ENCODED = [
  'QVFVQUxPVA==',
  'TEEtTFVDQVRP',
  '44Ki44Kv44Ki44Ot44OD44OI',
  '44Op44Or44Kr44O844OI',
];

export const FORBIDDEN_WORDS = ENCODED.map((s) => Buffer.from(s, 'base64').toString('utf8'));

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 比べる前にそろえる：全角→半角（NFKC）、ひらがな→カタカナ、区切り（空白・中点・点・ハイフン・下線）を取る。
// 「ー」（長音）は語の一部なので残す。全角の英字・中点の入った書き方・ひらがな書きも見つけるため。
export function normalizeForMatch(text) {
  return String(text)
    .normalize('NFKC')
    .replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60))
    .replace(/[\s・･·.\-‐‑‒–—―_]/g, '');
}

// 英字の語は大文字小文字を区別しない。どの語も、そろえた後の文字列で探す。
export const FORBIDDEN_PATTERNS = FORBIDDEN_WORDS.map((w) => new RegExp(escapeRegExp(normalizeForMatch(w)), 'i'));

// 文字列の中に禁止語があれば、見つかった語（伏せ字）を返す。無ければ空配列。
export function findForbidden(text) {
  const norm = normalizeForMatch(text);
  const hits = [];
  FORBIDDEN_PATTERNS.forEach((re, i) => {
    const m = re.exec(norm);
    if (m) hits.push({ index: i, sample: maskWord(m[0]) });
  });
  return hits;
}

// 報告用。先頭1文字だけ残して伏せる（ログにも平文を残さない）。
export function maskWord(w) {
  return w.length <= 1 ? '*' : w[0] + '*'.repeat(w.length - 1);
}
