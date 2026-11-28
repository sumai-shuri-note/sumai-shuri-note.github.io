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

// 見た目が英字と同じキリル文字・ギリシャ文字（混ぜ書きを見つけるため）。
const LOOKALIKE = {
  А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', У: 'Y',
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', ѕ: 's', і: 'i', ј: 'j', ԛ: 'q', ԁ: 'd', ӏ: 'l',
  Α: 'A', Β: 'B', Ε: 'E', Ζ: 'Z', Η: 'H', Ι: 'I', Κ: 'K', Μ: 'M', Ν: 'N', Ο: 'O', Ρ: 'P', Τ: 'T', Υ: 'Y', Χ: 'X', ο: 'o', ι: 'i',
};
const HYPHENS = '\\-‐‑‒–—―~〜';

// 文字参照（&#45; &#x2d; &shy; など）を文字に戻す。
function decodeRefs(s) {
  const cp = (n) => (Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
  return s
    .replace(/&#x([0-9a-f]{1,6});?/gi, (_, h) => cp(parseInt(h, 16)))
    .replace(/&#([0-9]{1,7});?/g, (_, d) => cp(parseInt(d, 10)))
    .replace(/&(shy|zwj|zwnj|lrm|rlm);/gi, '')
    .replace(/&nbsp;/gi, ' ');
}

// 比べる前にそろえる：文字参照を戻す、見えない文字（ゼロ幅・ソフトハイフン）を消す、全角→半角（NFKC）、
// キリル・ギリシャの似た文字→英字、ひらがな→カタカナ。
function baseNormalize(text) {
  return decodeRefs(String(text))
    .replace(/[­​-‏⁠﻿]/g, '')
    .normalize('NFKC')
    .replace(/[Ͱ-ϿЀ-ӿԀ-ԯ]/g, (ch) => LOOKALIKE[ch] || ch)
    .replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
}

// 区切り（空白・中点・点・ハイフン・下線）を取る。「ー」（長音）は語の一部なので残す。
// 長音をハイフンで書いた形（カタカナの後のハイフン）は、長音に直した形でも探す。
function separatorsOut(s, hyphenAsLongVowel) {
  const t = hyphenAsLongVowel ? s.replace(new RegExp(`([\\u30a1-\\u30fa\\u30fc])[${HYPHENS}]`, 'g'), '$1ー') : s;
  return t.replace(new RegExp(`[\\s・･·.${HYPHENS}_]`, 'g'), '');
}

export function normalizeForMatch(text) {
  return separatorsOut(baseNormalize(text), false);
}

// 調べる形の一覧：そのまま／タグを外した形（語の途中にタグを挟んだ書き方のため）× ハイフンの2通り。
function variantsForMatch(text) {
  const base = baseNormalize(text);
  const noTags = baseNormalize(String(text).replace(/<[^>]*>/g, ''));
  return [separatorsOut(base, false), separatorsOut(base, true), separatorsOut(noTags, false), separatorsOut(noTags, true)];
}

// 英字の語は大文字小文字を区別しない。どの語も、そろえた後の文字列で探す。
export const FORBIDDEN_PATTERNS = FORBIDDEN_WORDS.map((w) => new RegExp(escapeRegExp(normalizeForMatch(w)), 'i'));

// 文字列の中に禁止語があれば、見つかった語（伏せ字）を返す。無ければ空配列。
export function findForbidden(text) {
  const variants = variantsForMatch(text);
  const hits = [];
  FORBIDDEN_PATTERNS.forEach((re, i) => {
    for (const v of variants) {
      const m = re.exec(v);
      if (m) { hits.push({ index: i, sample: maskWord(m[0]) }); break; }
    }
  });
  return hits;
}

// 報告用。先頭1文字だけ残して伏せる（ログにも平文を残さない）。
export function maskWord(w) {
  return w.length <= 1 ? '*' : w[0] + '*'.repeat(w.length - 1);
}
