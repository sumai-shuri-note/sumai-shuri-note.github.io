#!/usr/bin/env node
// 住まいの修理ノート — ビルド。src/content の Markdown を dist/ の HTML にする。
// 使う物は npm の marked と gray-matter だけ。ネットワークは使わない。
//
//   SITE_URL=https://example.org/ node build.mjs
//
// 原則（リポジトリの憲法に合わせる）:
//   - fail-closed: 必須の項目が無い原稿・知らないリンク札・禁止語は、警告ではなく失敗にする。
//   - 冪等: 同じ原稿から同じ dist/ が出る（ビルド時刻を埋め込まない）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';
import { marked } from 'marked';
import { findForbidden } from './lib/forbidden.mjs';
import { renderDiscovery } from './lib/article-discovery.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const PATHS = {
  root: ROOT,
  config: path.join(ROOT, 'site.config.json'),
  links: path.join(ROOT, 'links.json'),
  assets: path.join(ROOT, 'src', 'assets'),
  articles: path.join(ROOT, 'src', 'content', 'articles'),
  pages: path.join(ROOT, 'src', 'content', 'pages'),
  cases: path.join(ROOT, 'src', 'content', 'cases'),
  dist: path.join(ROOT, 'dist'),
  // 公開を決める前の素材（施工事例の写真など）。リポジトリには入れない（.gitignore）。
  // 下書きを見る組み立て（PREVIEW=1）の時だけ読む。公開を決めたら src/assets/ へ移す。
  draftAssets: path.join(ROOT, 'drafts', 'assets'),
};

// 施工事例で使ってよい工事の種類（確認表に合わせる）。
export const CASE_WORK_TYPES = ['外壁', '屋根', '水回り', '内装', 'フルリノベ', '外構', '防水', '窓'];

// 置き場の URL の最後の受け皿。ふだんは site.config.json の siteUrl（1か所）で決める。
export const DEFAULT_SITE_URL = 'https://sumai-shuri-note.pages.dev/';

// 下書きを見るための組み立て（PREVIEW=1）。本番の組み立てでは使わない。
export const PREVIEW_DIST = 'dist-preview';

// 記事の型（二択）。この見出しが、この順で必ず要る。
export const REQUIRED_HEADINGS = ['自分でやるなら、この道具', '頼むなら、ここ', '現場の一言'];
const SECTION_CLASS = {
  '自分でやるなら、この道具': { cls: 'choice choice-diy', id: 'sec-diy' },
  '頼むなら、ここ': { cls: 'choice choice-hire', id: 'sec-hire' },
  '現場の一言': { cls: 'hitokoto', id: 'sec-hitokoto' },
};

marked.use({ gfm: true, breaks: false });

// ---------- 小さな道具 ----------

export function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeXml(s) {
  return escapeHtml(s);
}

export function normalizeSiteUrl(raw) {
  const v = (raw && String(raw).trim()) || DEFAULT_SITE_URL;
  if (!/^https?:\/\/[^\s]+$/.test(v)) {
    throw new Error(`SITE_URL が URL になっていません: ${v}`);
  }
  return v.endsWith('/') ? v : v + '/';
}

// 正規の URL を決める順：環境変数 SITE_URL → site.config.json の siteUrl → 既定。
// 独自の置き場へ移す時は、site.config.json の siteUrl の1行だけを書き換える。
export function resolveSiteUrl(config, raw) {
  const fromEnv = raw && String(raw).trim();
  return normalizeSiteUrl(fromEnv || (config && config.siteUrl) || DEFAULT_SITE_URL);
}

// 配備の組み立て（GitHub Actions の CI か Cloudflare Pages の CF_PAGES がある時）で、
// 環境変数 SITE_URL が site.config.json の siteUrl と違うなら止める。
// 古い SITE_URL が配備の設定に残ったまま、設定ファイルを書き換えても URL が変わらない事を防ぐ（fail-closed）。
export function assertSiteUrlSource(config, envValue, env = process.env) {
  const fromEnv = envValue && String(envValue).trim();
  if (!fromEnv || !(env.CI || env.CF_PAGES)) return;
  const want = normalizeSiteUrl((config && config.siteUrl) || DEFAULT_SITE_URL);
  if (normalizeSiteUrl(fromEnv) !== want) {
    throw new Error(`配備の環境変数 SITE_URL（${fromEnv}）が site.config.json の siteUrl（${want}）と違います。正規の URL は site.config.json の1か所で決めます。配備の設定から SITE_URL を消すか、同じ値にしてください`);
  }
}

export function isIsoDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
}

// front matter の日付は、YAML が Date に変えてしまう事がある（`date: 2026-11-01` は Date になる）。
// どちらで書かれても YYYY-MM-DD の文字列にそろえる。
export function toIsoDate(v) {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  return v == null ? '' : String(v).trim();
}

export function formatDateJa(iso) {
  const [y, m, d] = iso.split('-').map((n) => parseInt(n, 10));
  return `${y}年${m}月${d}日`;
}

export function toRfc822(iso) {
  // 日本時間の 0 時として扱う（記事の公開日は日付だけを持つ）。
  return new Date(`${iso}T00:00:00+09:00`).toUTCString();
}

export function jsonLd(obj) {
  // </script> を本文に書かれても壊れないように < を逃がす。
  return `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;
}

export function stripTags(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

// 文字数（空白を除く）。記事の長さの目安に使う。
export function countChars(text) {
  return Array.from(text.replace(/\s+/g, '')).length;
}

export function loadJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function loadConfig() {
  const c = loadJson(PATHS.config);
  for (const k of ['siteName', 'description', 'author', 'prBanner', 'priceNote', 'linkPendingText']) {
    if (c[k] == null || c[k] === '') throw new Error(`site.config.json に ${k} がありません`);
  }
  if (!c.author.line || !c.author.name || !c.author.path) {
    throw new Error('site.config.json の author は name / line / path の3つが要ります');
  }
  return c;
}

export function loadLinks(file = PATHS.links) {
  const links = loadJson(file);
  for (const [slug, v] of Object.entries(links)) {
    if (!/^[a-z0-9-]+$/.test(slug)) throw new Error(`links.json の札「${slug}」は英小文字・数字・ハイフンだけにしてください`);
    if (!v || typeof v !== 'object' || !v.label) throw new Error(`links.json の札「${slug}」に label がありません`);
    if (!['物販', '業者紹介'].includes(v.kind)) throw new Error(`links.json の札「${slug}」の kind は 物販 か 業者紹介 です`);
    if (v.url && !/^https?:\/\//.test(v.url)) throw new Error(`links.json の札「${slug}」の url が http(s) で始まっていません`);
  }
  return links;
}

// ---------- 札（placeholder）の置き換え ----------

const PREFECTURES = '北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県'.split(' ');
const PEST_ARTICLES = ['gaiju-kujo-hiyou-souba', 'nezumi-tenjoura-oto', 'yaneura-ashioto-hakubishin', 'daidokoro-nezumi-kujo-soudan', 'gaiju-shinnyuguchi-fuyu-tenken'];
const HEATER_ARTICLES = ['kyutouki-koukan-hiyou', 'kyutouki-oyu-denai', 'kyutouki-error-111-121-soudan', 'kyutouki-fuyu-soudan-checklist'];
const TERMITE_CLUSTER = 'シロアリ';
const TERMITE_PROGRAMS = ['shiroari-110', 'az-support-shiroari', 'cats-shiroari'];
const NO_COMPARISON_ARTICLES = ['unitbath-dodai-tashikameru', 'ketsuro-taisaku-no-dougu'];

const CITY_AFFILIATE_SLOTS = {
  'city-water': {
    programs: ['water-emergency-center'], placementIds: ['city-water-cta'], heading: '宅内の水漏れを民間業者に相談する場合',
    intro: '水道局・自治体の対応範囲や指定工事店が必要かを先に確認してください。',
  },
  'city-heater': {
    programs: ['kyutouki-koukan'], placementIds: ['city-heater-cta'], heading: '給湯器の修理・交換を相談する場合',
  },
  'city-pest': {
    programs: ['gaiju-kujo-gyosha', 'nezumi-kujo-gyosha'],
    placementIds: ['city-pest-primary-cta', 'city-pest-comparison-cta'], heading: '屋内の被害を民間業者に相談する場合',
    intro: '屋根裏からの追い出しや侵入口の封鎖など、自治体の事業の対象外となる作業の相談先です。',
  },
};
const ARTICLE_AFFILIATE_SLOTS = {
  reform: {
    programs: ['reform-hikaku-pro'], heading: '改修の施工範囲と見積もりを比べたい場合',
  },
  glass: {
    programs: ['glass-110'], heading: 'ガラスの修理・交換を相談する場合',
    intro: 'ガラスのひび割れや、ガラス自体の交換を検討している場合の相談先です。',
  },
  toilet: {
    programs: ['water-emergency-center'], heading: '自力で解消しないトイレの詰まりの相談先',
    material: 'toiletAdHtml', placementIds: ['toilet-clog-cta'],
  },
};

function affiliateAttributes(entry, slug, articleId, placementId) {
  return `href="${escapeHtml(entry.url)}" rel="sponsored nofollow noopener" target="_blank" data-ev="affiliate_click" data-article-id="${escapeHtml(articleId)}" data-program-id="${escapeHtml(entry.programId || slug)}" data-placement-id="${escapeHtml(placementId)}"`;
}

function affiliatePixel(entry) {
  return entry.pixel ? `<img src="${escapeHtml(entry.pixel)}" width="1" height="1" alt="" class="ad-px">` : '';
}

function renderRegionalAd(slug, entry, articleId) {
  const areas = entry.eligiblePrefectures;
  // A8が提供する通常広告用のテキスト素材を、HTMLのまま出す。
  const tags = entry.adHtml.match(/^\s*<a\b([^<>]*)>[^<>]+<\/a>\s*<img\b([^<>]*)>\s*$/i);
  const readAttribute = (attrs, name) => attrs.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])((?:(?!\\1).)*)\\1`, 'i'))?.[2]?.replaceAll('&amp;', '&');
  const landing = tags && URL.parse(readAttribute(tags[1], 'href') ?? '');
  const pixel = tags && URL.parse(readAttribute(tags[2], 'src') ?? '');
  if (!landing || !pixel || /\s(?:on[\w-]+|srcset|ping|style)\s*=/i.test(tags[1] + ' ' + tags[2])
    || landing.origin !== 'https://px.a8.net' || landing.pathname !== '/svt/ejp'
    || !/^www[0-9]*\.a8\.net$/.test(pixel.hostname) || pixel.protocol !== 'https:'
    || pixel.port || pixel.pathname !== '/0.gif' || !landing.searchParams.get('a8mat')
    || landing.searchParams.get('a8mat') !== pixel.searchParams.get('a8mat')) {
    throw new Error(`links.json: ${slug} のA8通常広告用HTMLを確認してください`);
  }
  if (new Set(areas).size !== areas.length || !areas.every((area) => PREFECTURES.includes(area))) {
    throw new Error(`links.json: ${slug} の対象都道府県を確認してください`);
  }
  const areaNote = entry.areaNote || (entry.excludeIslands ? `※対象エリア：${areas.join('・')}（離島を除く）` : '');
  const placementId = entry.placementId || (slug === 'nezumi-kujo-gyosha' ? 'regional-comparison-cta' : 'regional-cta');
  return `<template data-affiliate-prefectures="${areas.join(' ')}"${entry.excludeIslands ? ' data-affiliate-exclude-islands' : ''}>`
    + `<section data-affiliate-link data-ev="affiliate_click" data-article-id="${escapeHtml(articleId)}" data-program-id="${escapeHtml(entry.programId)}" data-placement-id="${escapeHtml(placementId)}">`
    + (entry.description ? `<p>${escapeHtml(entry.description)}</p>` : '')
    + (areaNote ? `<p>${escapeHtml(areaNote)}</p>` : '')
    + `<p><small class="ad-mark">［広告］</small>${entry.adHtml}</p></section></template><div data-affiliate-slot></div>`;
}

function renderRegionalAffiliates(slugs, links, articleId, {
  prefecture, heading = '対応地域の依頼先', intro = '申込前に対応条件を確認してください。',
  headingLevel = 'h2', material = 'adHtml', placementIds = [],
} = {}) {
  const configured = slugs.map((slug) => [slug, links[slug]])
    .filter(([, entry]) => entry?.approved === true && entry[material] && entry.programId
      && entry.eligiblePrefectures?.length && (!prefecture || entry.eligiblePrefectures.includes(prefecture)));
  if (!configured.length) return '';
  const ads = configured.map(([slug, entry]) => renderRegionalAd(slug, {
    ...entry, adHtml: entry[material], placementId: placementIds[slugs.indexOf(slug)] || entry.placementId,
    eligiblePrefectures: prefecture ? [prefecture] : entry.eligiblePrefectures,
  }, articleId));
  const areas = prefecture ? [prefecture] : PREFECTURES.filter((area) =>
    configured.some(([, entry]) => entry.eligiblePrefectures.includes(area)));
  const islandCheck = configured.some(([, entry]) => entry.excludeIslands)
    ? '<div data-affiliate-island-check hidden><label><input type="checkbox" autocomplete="off" data-affiliate-mainland> 工事先は離島ではありません</label></div>' : '';
  return `<aside class="outside-compare" data-affiliate-region><${headingLevel}>${escapeHtml(heading)}</${headingLevel}><p>${escapeHtml(intro)}</p>`
    + `<label>工事先の都道府県 <select autocomplete="off" data-affiliate-prefecture><option value="">選択してください</option>`
    + areas.map((area) => `<option value="${area}">${area}</option>`).join('')
    + `<option value="">上記以外</option></select></label>${islandCheck}<div aria-live="polite">${ads.join('')}</div></aside>`;
}

// 地域条件のある案件は専用の枠からだけ出す。
export function renderLink(slug, links, config, articleId = '', placementId = 'body') {
  const entry = links[slug];
  if (!entry) throw new Error(`links.json に無い札です: [[link:${slug}]]`);
  if (entry.approved === false || entry.eligiblePrefectures) return '';
  const label = escapeHtml(entry.label);
  if (entry.url) {
    return `<a ${affiliateAttributes(entry, slug, articleId, placementId)}>${label}</a><small class="ad-mark">［広告］</small>${affiliatePixel(entry)}`;
  }
  return `<span class="link-pending" data-link="${escapeHtml(slug)}">${label}<small>${escapeHtml(config.linkPendingText)}</small></span>`;
}

// [[photo:説明]] → 写真の枠（準備中）。[[photo:説明|assets/img/x.jpg]] → 画像。
export function renderPhoto(spec) {
  const [captionRaw, srcRaw] = spec.split('|').map((s) => s.trim());
  const caption = escapeHtml(captionRaw || '');
  if (srcRaw) {
    if (!/^assets\/[A-Za-z0-9_./-]+$/.test(srcRaw)) {
      throw new Error(`写真の置き場は assets/ の下だけです: [[photo:${spec}]]`);
    }
    return `<figure><img src="${escapeHtml(srcRaw)}" alt="${caption}" loading="lazy"><figcaption>${caption}</figcaption></figure>`;
  }
  return `<figure class="photo-pending"><div class="photo-box">写真の枠（準備中）</div><figcaption>${caption}</figcaption></figure>`;
}

// [[site:articles/xxx/]] → サイトの URL + その道。サイト内リンクを置き場に依らず書くため。
export function renderSiteUrl(p, siteUrl) {
  const rel = (p || '').trim();
  if (/^[a-z]+:/i.test(rel) || rel.startsWith('/') || rel.includes('..')) {
    throw new Error(`[[site:...]] にはサイト内の相対の道だけを書きます: [[site:${p}]]`);
  }
  return siteUrl + rel;
}


// 名前を出してよい所の印。運営会社と相談先の名前は、この印の中と、運営者情報・個人情報のページにだけ書く。
export function nameOk(text) {
  return `<span class="name-ok">${escapeHtml(text)}</span>`;
}

// 相談フォームの URL。HP製作チームのフォームが決まるまでは site.config.json の localDesk.formUrl を空にしておく
// （空の間は LINE だけを出す）。決まったら、その1行を書き換えるだけで全ページが切り替わる。
// 流入元の印（src など）と、どのページから来たか（page）を付ける。個人の情報は付けない。
export function buildFormUrl(d, pagePath) {
  if (!d || !d.formUrl) return '';
  if (!/^https:\/\//.test(d.formUrl)) throw new Error('localDesk.formUrl は https で始めてください');
  const u = new URL(d.formUrl);
  for (const [k, v] of Object.entries(d.formParams || {})) u.searchParams.set(k, String(v));
  u.searchParams.set('page', '/' + String(pagePath || '').replace(/^\/+/, ''));
  return u.toString();
}

// [[desk:general]] / [[desk:pest]] → 自社の相談の案内（地域の選択つき）。
// 地域を選ぶと、自社の対象なら相談の入口（LINE・フォーム）を、対象の外なら比較表への案内だけを出す。
// 選ぶ前は、どちらも出さない（2026-11-28 代表：公式LINEへの直行と、対象の外からの流入を防ぐ）。
let siteUrlForDesk = '';
let deskCtx = { pagePath: '', hasCompare: false, count: 0 };
export function renderDesk(kind, config) {
  const d = config.localDesk;
  if (kind !== 'general' && kind !== 'pest') throw new Error(`未知の相談枠: ${kind}`);
  if (kind === 'pest' || d?.enabled !== true) return '';
  if (!d.url) throw new Error('site.config.json に localDesk.url がありません');
  const k = d[kind];
  if (!k) throw new Error(`[[desk:${kind}]] は general か pest です`);
  if (!/^https:\/\//.test(d.url)) throw new Error('localDesk.url は https で始めてください');
  const regions = (d.regions && d.regions[kind]) || [];
  if (!regions.length) throw new Error(`site.config.json の localDesk.regions.${kind} がありません`);
  if (!d.regionWait) throw new Error('site.config.json に localDesk.regionWait がありません');
  deskCtx.count += 1;
  const idAttr = deskCtx.count === 1 ? ' id="consult"' : '';
  const formUrl = buildFormUrl(d, deskCtx.pagePath);
  const cta = formUrl
    ? `<a class="local-desk-button is-form" href="${escapeHtml(formUrl)}" rel="noopener" target="_blank" data-ev="consult_form">${escapeHtml(d.formButton)}</a>`
      + `<a class="desk-line" href="${escapeHtml(d.url)}" rel="noopener" target="_blank" data-ev="consult_line">${escapeHtml(d.lineButtonSub)}</a>`
    : `<a class="local-desk-button" href="${escapeHtml(d.url)}" rel="noopener" target="_blank" data-ev="consult_line">${escapeHtml(d.button)}</a>`;
  const brand = d.brand ? `<p class="desk-brand">相談先：${nameOk(d.brand)}。${escapeHtml(d.who)}です。</p>` : `<p>${escapeHtml(d.who)}がお答えします。</p>`;
  // 地域の選択は radio と label。JavaScript が無くても、選んだ地域に合わせて案内が切り替わる（CSS の :checked）。
  // 自社の対象の地域を選んだ時だけ、LINE・フォームの入口（desk-own）が出る。選ぶ前は入口を出さない。
  const group = `rg-${kind}-${deskCtx.count}`;
  for (const r of regions) {
    if (!/^[a-z0-9-]+$/.test(String(r.key))) throw new Error(`localDesk.regions.${kind} の key は英小文字・数字・ハイフンだけにしてください`);
  }
  const buttons = regions.map((r) => `<input type="radio" class="rg-in" name="${group}" id="${group}-${escapeHtml(r.key)}" value="${escapeHtml(r.key)}" data-own="${r.own ? '1' : '0'}"><label for="${group}-${escapeHtml(r.key)}">${escapeHtml(r.label)}</label>`).join('');
  const outLink = deskCtx.hasCompare
    ? `<a href="#compare" data-ev="to_compare">${escapeHtml(d.toCompare)}</a>`
    : `<a href="${escapeHtml(siteUrlForDesk)}#sec-articles">${escapeHtml(d.toArticles)}</a>`;
  return `<aside class="local-desk"${idAttr} data-desk="${escapeHtml(kind)}"><p class="local-desk-title"><strong>${escapeHtml(d.offerTitle)}</strong></p>`
    + `<div class="rg"><p class="rg-q">${escapeHtml(d.regionQuestion)}</p><p class="rg-btns">${buttons}</p></div>`
    + `<p class="desk-wait">${escapeHtml(d.regionWait)}</p>`
    + `<div class="desk-own"><p class="local-desk-area">${escapeHtml(k.area)}の方（${escapeHtml(k.areaNote)}）</p>`
    + `<p>${escapeHtml(d.offer)}</p>${brand}`
    + `<p class="desk-cta">${cta}</p>`
    + (d.reply ? `<p class="local-desk-reply">${escapeHtml(d.reply)}</p>` : '')
    + (d.nearArea ? `<p class="local-desk-near"><strong>${escapeHtml(d.nearArea)}</strong>：${escapeHtml(d.nearLine)}</p>` : '')
    + renderDeskExtras(d, siteUrlForDesk)
    + `<p class="local-desk-monitor">${escapeHtml(d.monitor)}</p></div>`
    + `<p class="local-desk-outside desk-out">${escapeHtml(k.outside || d.outside)} ${outLink}</p></aside>`;
}

function renderDeskExtras(d, siteUrl) {
  let out = '';
  if (d.showUnverifiedExamples === true && d.chat?.length) {
    out += `<details class="desk-more"><summary>${escapeHtml(d.chatTitle)}</summary><div class="chat">`
      + d.chat.map((m) => `<p class="bubble ${m.who === 'you' ? 'you' : 'pro'}"><span class="who">${m.who === 'you' ? 'あなた' : '施工チーム'}</span>${escapeHtml(m.text)}</p>`).join('')
      + `</div><p class="small">${escapeHtml(d.chatNote)}</p></details>`;
  }
  if (d.showUnverifiedExamples === true && d.prices?.length) {
    out += `<details class="desk-more"><summary>${escapeHtml(d.priceTitle)}</summary><table class="price-table"><thead><tr><th>困りごと</th><th>費用の目安</th></tr></thead><tbody>`
      + d.prices.map((p) => `<tr><td><a href="${escapeHtml(siteUrl + p.path)}">${escapeHtml(p.trouble)}</a></td><td>${escapeHtml(p.range)}</td></tr>`).join('')
      + `</tbody></table><p class="small">${escapeHtml(d.priceNote)}</p></details>`;
  }
  if (d.cases && d.cases.length) {
    out += `<div class="cases"><p><strong>${escapeHtml(d.casesTitle)}</strong></p><ul>`
      + d.cases.map((k) => `<li><strong>${escapeHtml(k.area || '')}</strong> ${escapeHtml(k.trouble)} → ${escapeHtml(k.work)}（${escapeHtml(k.days)}）</li>`).join('')
      + `</ul></div>`;
  }
  return out;
}

// 地域外の方への比較枠（ASP の業者紹介。URL は links.json の1行で差し替わる）。
export function renderOutside(cluster, links, config, articleId = '') {
  if (cluster === TERMITE_CLUSTER) {
    const approved = TERMITE_PROGRAMS.filter((slug) => links[slug]?.approved === true);
    return renderRegionalAffiliates(approved, links, articleId);
  }
  if (NO_COMPARISON_ARTICLES.includes(articleId)) return '';
  if (PEST_ARTICLES.includes(articleId)) return renderRegionalAffiliates(['gaiju-kujo-gyosha', 'nezumi-kujo-gyosha'], links, articleId);
  if (HEATER_ARTICLES.includes(articleId)) return renderRegionalAffiliates(['kyutouki-koukan', 'sol-life'], links, articleId);
  if (articleId === 'gaiheki-tosou-hiyou-30tsubo') return renderRegionalAffiliates(['gaiheki-tosou-hikaku'], links, articleId);
  const o = config.outsideCompare;
  if (!o) return '';
  const key = Object.keys(o.byCluster).find((k) => String(cluster).includes(k));
  if (!key) return '';
  const slugs = o.byCluster[key].filter((slug) => {
    const entry = links[slug];
    return entry?.url && entry.approved !== false && !entry.eligiblePrefectures;
  });
  const cmp = slugs.filter((s) => links[s].compare).sort((a, b) => links[a].compare.rank - links[b].compare.rank);
  const rest = slugs.filter((s) => !cmp.includes(s));
  const nudge = o.nudge && o.nudge[key] ? `<p class="oc-nudge">${escapeHtml(o.nudge[key])}</p>` : '';
  let table = '';
  if (cmp.length) {
    const rows = cmp.map((s, i) => {
      const e = links[s]; const c = e.compare;
      const px = affiliatePixel(e);
      return `<tr${i === 0 ? ' class="oc-top"' : ''}><th scope="row">${escapeHtml(c.name)}<small class="ad-mark">［広告］</small></th><td data-l="受付">${escapeHtml(c.speed)}</td><td data-l="無料の範囲">${escapeHtml(c.free)}</td><td data-l="保証">${escapeHtml(c.warranty)}</td><td><a class="oc-btn" ${affiliateAttributes(e, s, articleId, 'comparison-table')}>${escapeHtml(c.cta)}</a>${px}</td></tr>`;
    }).join('');
    table = `<table class="oc-table"><thead><tr><th>サービス</th><th>受付</th><th>無料の範囲</th><th>保証</th><th></th></tr></thead><tbody>${rows}</tbody></table><p class="small">${escapeHtml(o.tableNote || '')}</p>`;
  }
  const items = rest.map((slug) => `<li>${renderLink(slug, links, config, articleId, 'comparison-list')}</li>`).join('');
  if (!table && !items) return '';
  const multiple = cmp.length > 1;
  const title = multiple ? o.title : '依頼先の情報';
  const lead = multiple ? o.lead : (cmp.length ? '掲載先は1サービスです。対応条件をご確認ください。' : '');
  return `<aside class="outside-compare" id="compare"><h2>${escapeHtml(title)}</h2>${lead ? `<p>${escapeHtml(lead)}</p>` : ''}${multiple ? nudge : ''}${table}${items ? `<ul>${items}</ul>` : ''}</aside>`;
}

const ICON_DIR = path.join(ROOT, 'node_modules', 'lucide-static', 'icons');
function icon(name) { const f = path.join(ICON_DIR, `${name}.svg`); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').replace('<svg', '<svg class="ui-ic" aria-hidden="true"') : ''; }
// [[steps]] 相談の流れ（3段）・[[pricecards]] 費用の目安カード
export function renderSteps(config) {
  if (config.localDesk?.enabled !== true) return '';
  // フォームが決まるまでは LINE だけの案内にする（無い入口を案内しない）。
  const hasForm = Boolean(config && config.localDesk && config.localDesk.formUrl);
  const send = hasForm ? ['message-circle', 'フォームかLINEで送る', '地域と困りごとを一言そえて。電話の折り返しも選べます'] : ['message-circle', 'LINEで送る', '地域と困りごとを一言そえて'];
  const st = [['camera', '写真を撮る', '困っている所を、スマホで2〜3枚'], send, ['clipboard-check', '目安と応急処置が届く', '費用の幅と、今すぐできる事を無料で']];
  return `<ol class="ui-steps">${st.map(([ic, h, p], i) => `<li><span class="ui-num">${i + 1}</span>${icon(ic)}<strong>${h}</strong><span>${p}</span></li>`).join('')}</ol>`;
}
export function renderPriceCards(config, siteUrl) {
  if (config.localDesk?.showUnverifiedExamples !== true) return '';
  const ps = (config.localDesk && config.localDesk.prices) || [];
  return `<div class="ui-prices">${ps.map((p) => `<a class="ui-price" href="${escapeHtml(siteUrl + p.path)}"><span class="ui-price-t">${escapeHtml(p.trouble)}</span><span class="ui-price-v">${escapeHtml(p.range)}</span></a>`).join('')}</div><p class="small">${escapeHtml(config.localDesk.priceNote)}</p>`;
}

// 全記事とトップの下に置く信頼の枠（会社名は出さない）。
export function renderTrust(config) {
  const t = config.trust;
  if (!t) return '';
  return `<aside class="trust-box"><h2>${escapeHtml(t.title)}</h2><ul>${t.items.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul></aside>`;
}

export function renderPlaceholders(html, links, config, siteUrl, ctx = {}) {
  siteUrlForDesk = siteUrl;
  deskCtx = { pagePath: ctx.pagePath || '', hasCompare: Boolean(ctx.hasCompare), count: ctx.deskCount || 0 };
  let out = html;
  // 段落に写真の札だけがある時は、段落ごと差し替える。
  out = out.replace(/<p>\s*\[\[photo:([^\]]*)\]\]\s*<\/p>/g, (_, spec) => renderPhoto(spec));
  out = out.replace(/\[\[photo:([^\]]*)\]\]/g, (_, spec) => renderPhoto(spec));
  out = out.replace(/<p>\s*\[\[steps\]\]\s*<\/p>/g, () => renderSteps(config));
  out = out.replace(/<p>\s*\[\[pricecards\]\]\s*<\/p>/g, () => renderPriceCards(config, siteUrl));
  out = out.replace(/<p>\s*\[\[desk:([a-z]+)\]\]\s*<\/p>/g, (_, k) => ctx.isPest ? '' : renderDesk(k, config));
  out = out.replace(/\[\[desk:([a-z]+)\]\]/g, (_, k) => ctx.isPest ? '' : renderDesk(k, config));
  out = out.replace(/<p>\s*\[\[affiliate:([a-z-]+)\]\]\s*<\/p>/g, (_, slot) => {
    const city = ctx.affiliatePrefecture;
    const slots = city ? CITY_AFFILIATE_SLOTS : ARTICLE_AFFILIATE_SLOTS;
    if (!ctx.articleId || !Object.hasOwn(slots, slot)) throw new Error(`未設定の広告枠です: ${slot}`);
    const { programs, ...options } = slots[slot];
    return renderRegionalAffiliates(programs, links, ctx.articleId, { ...options, prefecture: city, headingLevel: 'h3' });
  });
  let linkIndex = 0;
  out = out.replace(/\[\[link:([a-z0-9-]+)\]\]/g, (_, slug) =>
    renderLink(slug, links, config, ctx.articleId || ctx.pagePath || 'home', `body-${++linkIndex}`));
  out = out.replace(/\[\[site:([^\]]*)\]\]/g, (_, p) => escapeHtml(renderSiteUrl(p, siteUrl)));
  // Markdown のリンク先 `[文](  [[site:xxx]]  )` に書くと marked が [ ] を %5B %5D にするので、その形も受ける。
  out = out.replace(/%5B%5Bsite:([^%"]*)%5D%5D/g, (_, p) => escapeHtml(renderSiteUrl(decodeURIComponent(p), siteUrl)));
  // 画像の相対パスをサイトの URL にそろえる。
  out = out.replace(/src="assets\//g, `src="${siteUrl}assets/`);
  const left = out.match(/\[\[[^\]]*\]\]/);
  if (left) throw new Error(`知らない札が残っています: ${left[0]}`);
  return out;
}

// ---------- 原稿の読み込み ----------

export function validateFaq(faq, where) {
  if (!Array.isArray(faq) || faq.length !== 3) {
    throw new Error(`${where}: faq は3問ちょうど必要です（今 ${Array.isArray(faq) ? faq.length : 0} 問）`);
  }
  faq.forEach((item, i) => {
    if (!item || typeof item.q !== 'string' || typeof item.a !== 'string' || !item.q.trim() || !item.a.trim()) {
      throw new Error(`${where}: faq の ${i + 1} 問目に q と a が要ります`);
    }
  });
}

function readMarkdown(file) {
  const raw = fs.readFileSync(file, 'utf8');
  // 「名前を書いてよい印」はビルドだけが付ける。原稿に手で書いた印は通さない。
  if (raw.includes('name-ok')) {
    throw new Error(`${path.relative(PATHS.root, file)}: 原稿に name-ok の印は書けません（印はビルドが付けます）`);
  }
  const { data, content } = matter(raw);
  return { data, content, file };
}

export function loadArticles(dir = PATHS.articles, { includeDrafts = false } = {}) {
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
  const articles = [];
  const seen = new Set();
  for (const f of files) {
    const { data, content, file } = readMarkdown(path.join(dir, f));
    const where = path.relative(PATHS.root, file);
    const isDraft = data.draft === true;
    if (isDraft && !includeDrafts) continue;
    for (const k of ['title', 'description', 'date', 'cluster']) {
      if (!data[k]) throw new Error(`${where}: front matter に ${k} がありません`);
    }
    const slug = data.slug || f.replace(/\.md$/, '');
    if (!/^[a-z0-9-]+$/.test(slug)) throw new Error(`${where}: slug は英小文字・数字・ハイフンだけにしてください`);
    if (seen.has(slug)) throw new Error(`${where}: slug「${slug}」が重なっています`);
    seen.add(slug);
    const date = toIsoDate(data.date);
    const updated = toIsoDate(data.updated || data.date);
    if (!isIsoDate(date) || !isIsoDate(updated)) throw new Error(`${where}: date / updated は YYYY-MM-DD で書いてください`);
    validateFaq(data.faq, where);
    articles.push({
      kind: 'article',
      slug,
      title: String(data.title),
      description: String(data.description),
      date,
      updated,
      cluster: String(data.cluster),
      keywords: Array.isArray(data.keywords) ? data.keywords.map(String) : [],
      faq: data.faq,
      body: content,
      sourceFile: where,
      urlPath: `articles/${slug}/`,
      draft: isDraft,
      // 対になる施工事例（cases/ の slug）。両方が公開されている時だけ、互いにリンクする。
      pairCase: data.pairCase ? String(data.pairCase) : '',
    });
  }
  // 新しい順（更新日 → 公開日 → slug）
  articles.sort((a, b) => (b.updated.localeCompare(a.updated) || b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug)));
  return articles;
}

export function loadPage(name, dir = PATHS.pages) {
  const file = path.join(dir, `${name}.md`);
  if (!fs.existsSync(file)) throw new Error(`固定ページがありません: ${path.relative(PATHS.root, file)}`);
  const { data, content } = readMarkdown(file);
  const where = path.relative(PATHS.root, file);
  for (const k of ['title', 'description']) {
    if (!data[k]) throw new Error(`${where}: front matter に ${k} がありません`);
  }
  validateFaq(data.faq, where);
  const updated = data.updated ? toIsoDate(data.updated) : null;
  if (updated && !isIsoDate(updated)) throw new Error(`${where}: updated は YYYY-MM-DD で書いてください`);
  const affiliatePrefecture = data.affiliatePrefecture;
  if (affiliatePrefecture && !PREFECTURES.includes(affiliatePrefecture)) {
    throw new Error(`${where}: affiliatePrefecture に正式な都道府県名を書いてください`);
  }
  return { name, title: String(data.title), description: String(data.description), updated, faq: data.faq, body: content, draft: data.draft === true, affiliatePrefecture };
}

// 本文に本物の写真（[[photo:…|assets/…]]）が1枚でもあるか。準備中の枠だけなら false。
export function hasRealPhoto(markdown) {
  return /\[\[photo:[^\]]*\|\s*assets\//.test(String(markdown));
}

// 本文の写真の置き場（assets/…）を全部取り出す。
export function photoRefs(markdown) {
  return [...String(markdown).matchAll(/\[\[photo:[^\]|]*\|\s*(assets\/[A-Za-z0-9_./-]+)\s*\]\]/g)].map((m) => m[1]);
}

// 施工事例の読み込み。
// 原則（文字だけの紙芝居は出さない）: ready:true かつ本物の写真が1枚以上ある物だけを公開する。
// どちらか欠ける物は「準備中」として外す（サイト全体のビルドは止めない＝fail-closed で非公開側に倒す）。
export function loadCases(dir = PATHS.cases, { log = () => {}, includeDrafts = false } = {}) {
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
  const cases = [];
  const seen = new Set();
  for (const f of files) {
    const { data, content, file } = readMarkdown(path.join(dir, f));
    const where = path.relative(PATHS.root, file);
    for (const k of ['title', 'description', 'area', 'workType', 'days', 'updated']) {
      if (data[k] == null || data[k] === '') throw new Error(`${where}: front matter に ${k} がありません`);
    }
    const workType = String(data.workType);
    if (!CASE_WORK_TYPES.includes(workType)) {
      throw new Error(`${where}: workType は ${CASE_WORK_TYPES.join('・')} のどれかにしてください（今「${workType}」）`);
    }
    const slug = data.slug || f.replace(/\.md$/, '');
    if (!/^[a-z0-9-]+$/.test(slug)) throw new Error(`${where}: slug は英小文字・数字・ハイフンだけにしてください`);
    if (seen.has(slug)) throw new Error(`${where}: slug「${slug}」が重なっています`);
    seen.add(slug);
    const updated = toIsoDate(data.updated);
    if (!isIsoDate(updated)) throw new Error(`${where}: updated は YYYY-MM-DD で書いてください`);
    if (data.faq != null) validateFaq(data.faq, where);
    // 確認待ちの項目（施工した人に確かめる事）。残っている間は公開できない。
    const checks = data.checks == null ? [] : data.checks;
    if (!Array.isArray(checks) || checks.some((c) => typeof c !== 'string' || !c.trim())) {
      throw new Error(`${where}: checks は文の並び（確認待ちの項目）で書いてください`);
    }
    // 掲載ゲート: ready と本物の写真の両方がそろって初めて公開する。
    const ready = data.ready === true;
    if (ready && checks.length) {
      throw new Error(`${where}: 確認待ちの項目が ${checks.length} 件残っています。答えを原稿に反映し、checks を消してから ready: true にしてください`);
    }
    const real = hasRealPhoto(content);
    if (!ready || !real) {
      const why = !ready ? 'ready:true がまだ' : '本物の写真がまだ';
      // 下書きを見る組み立て（PREVIEW=1）では、本物の写真がある下書きだけを「下書き」の印つきで出す。
      if (!(includeDrafts && real)) {
        log(`施工事例 ${slug}: 準備中のため非公開（${why}）`);
        continue;
      }
    }
    cases.push({
      kind: 'case',
      slug,
      title: String(data.title),
      description: String(data.description),
      area: String(data.area),
      workType,
      days: String(data.days),
      hitokoto: data.hitokoto ? String(data.hitokoto) : '',
      updated,
      faq: data.faq || null,
      body: content,
      sourceFile: where,
      urlPath: `cases/${slug}/`,
      draft: !(ready && real),
      checks: checks.map(String),
      photos: photoRefs(content),
      // 対になる解説記事（articles/ の slug）。
      pair: data.pair ? String(data.pair) : '',
    });
  }
  cases.sort((a, b) => (b.updated.localeCompare(a.updated) || a.slug.localeCompare(b.slug)));
  return cases;
}

// ---------- 記事本文（二択の型）の組み立て ----------

export function splitSections(markdown) {
  const tokens = marked.lexer(markdown);
  const lead = [];
  const sections = [];
  let current = null;
  for (const t of tokens) {
    if (t.type === 'heading' && t.depth === 1) {
      throw new Error('本文に「#」の見出しは書かないでください（H1 は front matter の title から作ります）');
    }
    if (t.type === 'heading' && t.depth === 2) {
      current = { heading: t.text.trim(), tokens: [] };
      sections.push(current);
      continue;
    }
    (current ? current.tokens : lead).push(t);
  }
  return { lead, sections };
}

export function renderArticleBody(article, links, config, siteUrl, extra = {}) {
  const { lead, sections } = splitSections(article.body);
  const names = sections.map((s) => s.heading);
  let lastIdx = -1;
  for (const h of REQUIRED_HEADINGS) {
    const idx = names.indexOf(h);
    if (idx === -1) throw new Error(`${article.sourceFile}: 見出し「## ${h}」がありません`);
    if (idx < lastIdx) throw new Error(`${article.sourceFile}: 見出しの順は ${REQUIRED_HEADINGS.join(' → ')} です`);
    lastIdx = idx;
  }
  const leadHtml = lead.length ? `<div class="lead">${marked.parser(lead)}</div>` : '';
  const outside = renderOutside(article.cluster, links, config, article.slug);
  let out = leadHtml + (extra.pairHtml || '');
  for (const s of sections) {
    const meta = SECTION_CLASS[s.heading];
    const inner = marked.parser(s.tokens);
    if (meta) {
      out += `<section class="${meta.cls}" id="${meta.id}"><h2>${escapeHtml(s.heading)}</h2>${inner}</section>`;
    } else {
      out += `<section><h2>${escapeHtml(s.heading)}</h2>${inner}</section>`;
    }
  }
  if (article.cluster !== TERMITE_CLUSTER) out += `<p class="price-note">${escapeHtml(config.priceNote)}</p>`;
  out += renderFaq(article.faq);
  const hasRegionalCallsToAction = [
    'kyutouki-oyu-denai', 'gaiju-kujo-hiyou-souba',
    'kyutouki-error-111-121-soudan', 'gaiju-shinnyuguchi-fuyu-tenken',
    'kyutouki-fuyu-soudan-checklist', 'daidokoro-nezumi-kujo-soudan',
  ].includes(article.slug);
  out += hasRegionalCallsToAction
    ? `<div id="regional-requests">${outside || '<p>掲載中の相談先はありません。メーカーや施工業者、または地域の窓口へご相談ください。</p>'}</div>`
    : outside;
  if (article.cluster !== TERMITE_CLUSTER) out += renderTrust(config);
  return renderPlaceholders(out, links, config, siteUrl, { pagePath: article.urlPath, articleId: article.slug, hasCompare: outside.includes('id="compare"'), isPest: String(article.cluster).includes('害獣') });
}

// 解説記事と施工事例を、対で結ぶ一行。相手が公開されている時だけ出す。
export function renderPairLink(label, title, href) {
  return `<p class="pair-link">${escapeHtml(label)}：<a href="${escapeHtml(href)}">${escapeHtml(title)}</a></p>`;
}

export function renderFaq(faq) {
  const items = faq
    .map((f) => `<h3>${escapeHtml(f.q)}</h3><p>${escapeHtml(f.a)}</p>`)
    .join('');
  return `<section class="faq" id="sec-faq"><h2>よくある質問</h2>${items}</section>`;
}

export function faqJsonLd(faq) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  };
}

// ---------- ページの外側 ----------

export function renderLayout({ config, siteUrl, page }) {
  const canonical = siteUrl + (page.urlPath || '');
  const aboutUrl = siteUrl + config.author.path;
  const title = page.isHome ? `${config.siteName}｜${config.tagline}` : `${escapeHtml(page.title)}｜${config.siteName}`;
  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${title}</title>`,
    `<meta name="description" content="${escapeHtml(page.description)}">`,
    page.noindex || page.draft ? '<meta name="robots" content="noindex">' : '',
    `<link rel="canonical" href="${escapeHtml(canonical)}">`,
    `<link rel="alternate" type="application/rss+xml" title="${escapeHtml(config.siteName)}" href="${siteUrl}feed.xml">`,
    `<link rel="stylesheet" href="${siteUrl}assets/style.css">`,
    page.isHome ? `<link rel="stylesheet" href="${siteUrl}assets/article-discovery.css">` : '',
    page.isHome ? `<script type="module" src="${siteUrl}assets/article-discovery.js"></script>` : '',
    `<meta property="og:site_name" content="${escapeHtml(config.siteName)}">`,
    `<meta property="og:title" content="${escapeHtml(page.title)}">`,
    `<meta property="og:description" content="${escapeHtml(page.description)}">`,
    `<meta property="og:url" content="${escapeHtml(canonical)}">`,
    `<meta property="og:type" content="${page.kind === 'article' ? 'article' : 'website'}">`,
    '<meta name="twitter:card" content="summary">',
    config.searchConsoleVerification
      ? `<meta name="google-site-verification" content="${escapeHtml(config.searchConsoleVerification)}">`
      : '',
    config.bingSiteAuth ? `<meta name="msvalidate.01" content="${escapeHtml(config.bingSiteAuth)}">` : '',
    config.ga4MeasurementId ? ga4Snippet(config.ga4MeasurementId) : '',
    ...page.jsonLd.map(jsonLd),
  ]
    .filter(Boolean)
    .join('\n');

  const dateLine = page.kind === 'article'
    ? `<span>公開日：<time datetime="${page.date}">${formatDateJa(page.date)}</time></span><span>最終更新日：<time datetime="${page.updated}">${formatDateJa(page.updated)}</time></span>`
    : `<span>最終更新日：<time datetime="${page.updated}">${formatDateJa(page.updated)}</time></span>`;

  const showAdDisclosure = page.bodyHtml.includes('data-ev="affiliate_click"');
  const h1 = page.isHome ? `<h1>${escapeHtml(config.tagline)}</h1>` : `<h1>${escapeHtml(page.title)}</h1>`;

  return `<!doctype html>
<html lang="${config.language || 'ja'}">
<head>
${head}
</head>
<body>
${showAdDisclosure ? `<p class="pr-banner">${escapeHtml(config.prBanner)}</p>` : ''}
${page.draft ? `<div class="draft-banner"><p>下書き（未公開・要確認）：このページはまだ公開していません。</p>${(page.checks || []).length ? `<p>確認待ち ${page.checks.length} 件：</p><ul>${page.checks.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ul>` : ''}</div>` : ''}
<header class="site-header">
<a class="brand" href="${siteUrl}">${escapeHtml(config.siteName)}</a>
<nav><a href="${siteUrl}#sec-articles">記事一覧</a>${config.showCasesNav ? `<a href="${siteUrl}cases/">施工事例</a>` : ''}<a href="${aboutUrl}">編集部について</a><a href="${siteUrl}feed.xml">RSS</a></nav>
</header>
<main>
<article>
${h1}
<p class="meta"><span>著者：<a href="${aboutUrl}">${escapeHtml(config.author.line)}</a></span>${dateLine}</p>
${page.bodyHtml}
</article>
</main>
${renderSticky(config, siteUrl, page)}
<footer class="site-footer">
<div class="author-box">著者：<a href="${aboutUrl}">${escapeHtml(config.author.line)}</a>。配管・内装・外壁・害獣駆除の現場で働く施工チームが書いています。</div>
${showAdDisclosure ? `<p>${escapeHtml(config.prBanner)}。${escapeHtml(config.priceNote)}</p>` : ''}
${renderOperatorLine(config, siteUrl)}
${(config.sameAs||[]).length ? `<p>${config.sameAs.map((u) => `<a href="${escapeHtml(u)}" rel="me noopener" target="_blank">${u.includes("tiktok") ? "TikTok" : "YouTube"}</a>`).join(' ')}</p>` : ''}
<p>© ${escapeHtml(config.siteName)}</p>
</footer>
${PAGE_SCRIPT}
</body>
</html>
`;
}

// 追従ボタン：そのページの相談の枠へ飛ぶ。枠が無いページ（編集部・404 など）はトップの枠へ。
export function renderSticky(config, siteUrl, page) {
  const d = config.localDesk;
  if (d?.enabled !== true || !d.url || page.isPest || page.suppressSticky) return '';
  const href = page.bodyHtml && page.bodyHtml.includes('id="consult"') ? '#consult' : `${siteUrl}#consult`;
  return `<a class="sticky-line" href="${escapeHtml(href)}" data-ev="sticky_cta">${escapeHtml(d.stickyLabel || d.button)}</a>`;
}

// 脚の運営者の一行（運営者情報）。名前は name-ok の印の中にだけ書く。
export function renderOperatorLine(config, siteUrl) {
  const op = config.operator;
  if (!op || !op.name) return '';
  const desk = config.localDesk?.enabled === true && config.localDesk.brand ? `（相談の窓口：${nameOk(config.localDesk.brandShort || config.localDesk.brand)}）` : '';
  const privacy = config.showPrivacy ? `／<a href="${siteUrl}privacy/">個人情報と外部送信について</a>` : '';
  return `<p class="operator-line">運営：<a href="${siteUrl}${config.author.path}#operator">${nameOk(op.name)}</a>${desk}${privacy}</p>`;
}

// 地域の選択と、クリックの計測（GA4 の番号がある時だけ送る）。保存は読む人の端末の中だけ。
// 保存できない端末や JavaScript が無い時も、地域の選択は CSS（:checked）で動く。覚えないだけ。
export const PAGE_SCRIPT = `<script>(function(){var d=document,h=d.documentElement,K='sn-region-';if(h.hasAttribute('data-sn-script'))return;h.setAttribute('data-sn-script','');h.className+=' js';
function ev(n,p){try{if(typeof gtag==='function')gtag('event',n,p)}catch(e){}}
function get(k){try{return localStorage.getItem(K+k)}catch(e){return null}}
function put(k,v){try{localStorage.setItem(K+k,v)}catch(e){}}
function apply(desk,inp){var own=inp.getAttribute('data-own')==='1';desk.setAttribute('data-sel',own?'own':'out');if(desk.id==='consult')h.setAttribute('data-region',own?'own':'out')}
[].forEach.call(d.querySelectorAll('.local-desk[data-desk]'),function(desk){var v=get(desk.getAttribute('data-desk'));if(!v||!/^[a-z0-9-]+$/.test(v))return;var inp=desk.querySelector('.rg-in[value="'+v+'"]');if(inp){inp.checked=true;apply(desk,inp)}});
d.addEventListener('change',function(e){var t=e.target;if(!t||!t.classList||!t.classList.contains('rg-in'))return;var desk=t.closest('.local-desk');if(!desk)return;put(desk.getAttribute('data-desk'),t.value);apply(desk,t);ev('region_select',{region:t.value})});
d.addEventListener('change',function(e){
  var input=e.target;
  if(!input||!input.matches||!input.matches('[data-affiliate-prefecture],[data-affiliate-mainland]'))return;
  var region=input.closest('[data-affiliate-region]');
  var select=region.querySelector('[data-affiliate-prefecture]'),check=region.querySelector('[data-affiliate-mainland]');
  var templates=Array.from(region.querySelectorAll('template[data-affiliate-prefectures]'));
  function eligible(template){return Boolean(select.value)&&template.dataset.affiliatePrefectures.split(' ').includes(select.value)}
  if(check&&input===select){
    check.checked=false;
    check.closest('[data-affiliate-island-check]').hidden=!templates.some(function(template){return eligible(template)&&template.hasAttribute('data-affiliate-exclude-islands')});
  }
  templates.forEach(function(template){
    var slot=template.nextElementSibling;
    var show=eligible(template)&&(!template.hasAttribute('data-affiliate-exclude-islands')||Boolean(check&&check.checked));
    if(show&&!slot.firstElementChild)slot.append(template.content.cloneNode(true));
    if(!show&&slot.firstElementChild)slot.replaceChildren();
  });
});
function handleClick(e){var middle=e.type==='auxclick'&&e.button===1;if(e.defaultPrevented||(!middle&&e.button!==0))return;var link=e.target&&e.target.closest?e.target.closest('a'):null;if(!link)return;var t=link.closest('[data-ev]');if(!t)return;
var name=t.getAttribute('data-ev');if(name==='affiliate_click'){var p={article_id:t.dataset.articleId,program_id:t.dataset.programId,placement_id:t.dataset.placementId};if(p.article_id&&p.program_id&&p.placement_id)ev(name,p)}else if(!middle){ev(name,{page_path:location.pathname})}}
d.addEventListener('click',handleClick);d.addEventListener('auxclick',function(e){if(e.button===1)handleClick(e)});
var s=d.querySelector('.sticky-line'),c=d.getElementById('consult');if(s&&c&&'IntersectionObserver' in window)new IntersectionObserver(function(es){es.forEach(function(e){s.classList.toggle('is-hidden',e.isIntersecting)})}).observe(c);})();</script>`;

function ga4Snippet(id) {
  if (typeof id !== 'string' || !/^G-[A-Z0-9]+$/.test(id)) throw new Error('GA4 の測定IDは G- で始まる英大文字・数字です');
  const safe = id;
  return `<script async src="https://www.googletagmanager.com/gtag/js?id=${safe}"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${safe}');</script>`;
}

// ---------- ページごとの組み立て ----------

function orgAuthor(config, siteUrl) {
  return { '@type': 'Organization', name: config.author.name, url: siteUrl + config.author.path };
}

function publisher(config, siteUrl) {
  return { '@type': 'Organization', name: config.siteName, url: siteUrl, ...(config.sameAs && config.sameAs.length ? { sameAs: config.sameAs } : {}) };
}

export function buildArticlePage(article, { config, links, siteUrl, cases = [] }) {
  const canonical = siteUrl + article.urlPath;
  const pc = article.pairCase ? cases.find((c) => c.slug === article.pairCase) : null;
  const pairHtml = pc ? renderPairLink('この解説と対になる施工事例', pc.title, siteUrl + pc.urlPath) : '';
  const bodyHtml = renderArticleBody(article, links, config, siteUrl, { pairHtml });
  const isTermite = article.cluster === TERMITE_CLUSTER;
  const articleLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: article.title,
    description: article.description,
    datePublished: article.date,
    dateModified: article.updated,
    inLanguage: 'ja',
    articleSection: article.cluster,
    keywords: article.keywords.join(','),
    author: orgAuthor(config, siteUrl),
    publisher: publisher(config, siteUrl),
    mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
  };
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: config.siteName, item: siteUrl },
      { '@type': 'ListItem', position: 2, name: article.title, item: canonical },
    ],
  };
  const page = {
    kind: 'article',
    isPest: String(article.cluster).includes('害獣'),
    suppressSticky: isTermite || NO_COMPARISON_ARTICLES.includes(article.slug),
    title: article.title,
    description: article.description,
    date: article.date,
    updated: article.updated,
    urlPath: article.urlPath,
    bodyHtml,
    draft: article.draft,
    jsonLd: [articleLd, faqJsonLd(article.faq), breadcrumb],
  };
  const html = renderLayout({ config, siteUrl, page });
  if (page.isPest && /720lnuik|(?:line\.me|lin\.ee)\/|line:\/\/|class="sticky-line"/i.test(html)) {
    throw new Error(`${article.sourceFile}: 害獣記事に自社相談への導線があります`);
  }
  return { html, outFile: path.join('articles', article.slug, 'index.html'), charCount: countChars(stripTags(bodyHtml.replace(/<aside[\s\S]*?<\/aside>/g, "")) + article.title) };
}

export function buildHomePage(pageSrc, articles, { config, links, siteUrl, siteUpdated, cases = [], areaPages = [] }) {
  const intro = renderPlaceholders(marked.parse(pageSrc.body), links, config, siteUrl, { pagePath: '' });
  const casesSection = cases.length
    ? `<section id="sec-cases"><h2>施工事例</h2>${renderCaseList(cases, siteUrl)}<p class="more-link"><a href="${siteUrl}cases/">施工事例の一覧を見る →</a></p></section>`
    : '';
  const discovery = renderDiscovery([...articles, ...areaPages], siteUrl, escapeHtml,
    (item) => splitSections(item.body).sections.map((section) => section.heading));
  const bodyHtml = `${discovery}${intro}${casesSection}${renderFaq(pageSrc.faq)}${renderTrust(config)}`;
  const websiteLd = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: config.siteName,
    description: config.description,
    url: siteUrl,
    inLanguage: 'ja',
    publisher: publisher(config, siteUrl),
  };
  const page = { kind: 'home', isHome: true, title: pageSrc.title, description: pageSrc.description, updated: pageSrc.updated || siteUpdated, urlPath: '', bodyHtml, jsonLd: [websiteLd, faqJsonLd(pageSrc.faq)] };
  return { html: renderLayout({ config, siteUrl, page }), outFile: 'index.html' };
}

export function buildAreaPage(pageSrc, slug, { config, links, siteUrl, siteUpdated }) {
  const urlPath = `area/${slug}/`;
  const body = renderPlaceholders(marked.parse(pageSrc.body), links, config, siteUrl, {
    pagePath: urlPath, articleId: slug, affiliatePrefecture: pageSrc.affiliatePrefecture,
  });
  const bodyHtml = `${body}${renderFaq(pageSrc.faq)}${renderTrust(config)}`;
  const ld = { '@context': 'https://schema.org', '@type': 'WebPage', name: pageSrc.title, description: pageSrc.description, url: siteUrl + urlPath, inLanguage: 'ja', publisher: publisher(config, siteUrl) };
  const page = { kind: 'area', title: pageSrc.title, description: pageSrc.description, updated: pageSrc.updated || siteUpdated, urlPath, bodyHtml, draft: pageSrc.draft, jsonLd: [ld, faqJsonLd(pageSrc.faq)] };
  return { html: renderLayout({ config, siteUrl, page }), outFile: path.join('area', slug, 'index.html'), urlPath, updated: page.updated };
}

export function buildAboutPage(pageSrc, { config, links, siteUrl, siteUpdated }) {
  const bodyHtml = `${renderPlaceholders(marked.parse(pageSrc.body), links, config, siteUrl, { pagePath: config.author.path })}${renderFaq(pageSrc.faq)}`;
  const aboutLd = {
    '@context': 'https://schema.org',
    '@type': 'AboutPage',
    name: pageSrc.title,
    description: pageSrc.description,
    url: siteUrl + config.author.path,
    inLanguage: 'ja',
    mainEntity: orgAuthor(config, siteUrl),
  };
  const page = { kind: 'about', title: pageSrc.title, description: pageSrc.description, updated: pageSrc.updated || siteUpdated, urlPath: config.author.path, bodyHtml, jsonLd: [aboutLd, faqJsonLd(pageSrc.faq)] };
  return { html: renderLayout({ config, siteUrl, page }), outFile: path.join(config.author.path, 'index.html') };
}

export function buildNotFoundPage(pageSrc, { config, links, siteUrl, siteUpdated }) {
  const bodyHtml = `${renderPlaceholders(marked.parse(pageSrc.body), links, config, siteUrl, { pagePath: '404.html' })}${renderFaq(pageSrc.faq)}`;
  const ld = { '@context': 'https://schema.org', '@type': 'WebPage', name: pageSrc.title, url: siteUrl + '404.html', inLanguage: 'ja' };
  const page = { kind: '404', noindex: true, title: pageSrc.title, description: pageSrc.description, updated: pageSrc.updated || siteUpdated, urlPath: '404.html', bodyHtml, jsonLd: [ld, faqJsonLd(pageSrc.faq)] };
  return { html: renderLayout({ config, siteUrl, page }), outFile: '404.html' };
}

// 固定の説明ページ（個人情報と外部送信など）。相談の枠は付けない。
export function buildPlainPage(pageSrc, slug, { config, links, siteUrl, siteUpdated }) {
  const urlPath = `${slug}/`;
  const bodyHtml = `${renderPlaceholders(marked.parse(pageSrc.body), links, config, siteUrl, { pagePath: urlPath })}${renderFaq(pageSrc.faq)}`;
  const ld = { '@context': 'https://schema.org', '@type': 'WebPage', name: pageSrc.title, description: pageSrc.description, url: siteUrl + urlPath, inLanguage: 'ja', publisher: publisher(config, siteUrl) };
  const page = { kind: 'page', title: pageSrc.title, description: pageSrc.description, updated: pageSrc.updated || siteUpdated, urlPath, bodyHtml, draft: pageSrc.draft, jsonLd: [ld, faqJsonLd(pageSrc.faq)] };
  return { html: renderLayout({ config, siteUrl, page }), outFile: path.join(slug, 'index.html'), urlPath, updated: page.updated };
}

// 本文の最初の本物の写真の src（assets/…）を取り出す。一覧カードのサムネイルに使う。
export function firstPhotoSrc(markdown) {
  const m = String(markdown).match(/\[\[photo:[^\]|]*\|\s*(assets\/[A-Za-z0-9_./-]+)\s*\]\]/);
  return m ? m[1] : '';
}

export function buildCasePage(caseItem, { config, links, siteUrl, siteUpdated, articles = [] }) {
  const urlPath = caseItem.urlPath;
  const canonical = siteUrl + urlPath;
  const meta = `<p class="case-meta"><span class="cluster-tag">${escapeHtml(caseItem.workType)}</span>`
    + `<span class="case-area">${escapeHtml(caseItem.area)}</span>`
    + `<span class="case-days">工期の目安：${escapeHtml(caseItem.days)}</span></p>`;
  // 事例の下に、自社の相談の案内を置く（読んだ人が、そのまま相談できるように）。
  const bodyInner = renderPlaceholders(marked.parse(caseItem.body + '\n\n[[desk:general]]\n'), links, config, siteUrl, { pagePath: urlPath });
  const pa = caseItem.pair ? articles.find((a) => a.slug === caseItem.pair) : null;
  const pairHtml = pa ? renderPairLink('この事例の費用と判断の解説', pa.title, siteUrl + pa.urlPath) : '';
  const faqHtml = caseItem.faq ? renderFaq(caseItem.faq) : '';
  const backLink = `<p class="case-back"><a href="${siteUrl}cases/">← 施工事例の一覧へ</a></p>`;
  const outside = caseItem.slug === 'yane-tosou'
    ? renderRegionalAffiliates(['gaiheki-tosou-hikaku'], links, caseItem.slug) : '';
  const bodyHtml = `${meta}${pairHtml}${bodyInner}${faqHtml}${outside}${renderTrust(config)}${backLink}`;
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: caseItem.title,
    description: caseItem.description,
    dateModified: caseItem.updated,
    inLanguage: 'ja',
    articleSection: caseItem.workType,
    author: orgAuthor(config, siteUrl),
    publisher: publisher(config, siteUrl),
    mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
  };
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: config.siteName, item: siteUrl },
      { '@type': 'ListItem', position: 2, name: '施工事例', item: siteUrl + 'cases/' },
      { '@type': 'ListItem', position: 3, name: caseItem.title, item: canonical },
    ],
  };
  const jsonLd = [ld, breadcrumb];
  if (caseItem.faq) jsonLd.push(faqJsonLd(caseItem.faq));
  const page = { kind: 'case', title: caseItem.title, description: caseItem.description, updated: caseItem.updated, urlPath, bodyHtml, draft: caseItem.draft, checks: caseItem.checks || [], jsonLd };
  return { html: renderLayout({ config, siteUrl, page }), outFile: path.join('cases', caseItem.slug, 'index.html'), urlPath, updated: caseItem.updated };
}

export function renderCaseList(cases, siteUrl) {
  if (!cases.length) return '<p>施工事例は準備中です。写真がそろい次第、順番に載せていきます。</p>';
  const items = cases.map((c) => {
    const src = firstPhotoSrc(c.body);
    const thumb = src
      ? `<img class="case-card-img" src="${siteUrl}${escapeHtml(src)}" alt="${escapeHtml(c.title)}" loading="lazy">`
      : '';
    const hitokoto = c.hitokoto ? `<span class="case-card-hitokoto">${escapeHtml(c.hitokoto)}</span>` : `<span class="case-card-hitokoto">${escapeHtml(c.description)}</span>`;
    return `<li class="case-card"><a href="${siteUrl}${c.urlPath}">${thumb}<span class="case-card-body">`
      + `<span class="case-card-tags"><span class="cluster-tag">${escapeHtml(c.workType)}</span><span class="case-area">${escapeHtml(c.area)}</span></span>`
      + `<span class="case-card-title">${escapeHtml(c.title)}</span>${hitokoto}`
      + `<span class="case-days">工期の目安：${escapeHtml(c.days)}</span></span></a></li>`;
  }).join('');
  return `<ul class="case-list">${items}</ul>`;
}

export function buildCaseListPage(cases, { config, links, siteUrl, siteUpdated }) {
  const title = '施工事例';
  const description = '実際に行った住まいの修理・リフォームの事例です。施工前と施工後の写真つきで、工事の内容と工期の目安を紹介します。';
  const lead = `<div class="lead"><p>実際に行った工事を、施工前と施工後の写真つきで紹介します。見た目だけでなく、工期の目安や、現場でこだわった点もあわせて載せています。</p></div>`;
  const desk = renderPlaceholders('<p>[[desk:general]]</p>', links, config, siteUrl, { pagePath: 'cases/' });
  const bodyHtml = `${lead}<section id="sec-cases">${renderCaseList(cases, siteUrl)}</section>${desk}${renderTrust(config)}`;
  const updated = cases[0] ? cases[0].updated : siteUpdated;
  const ld = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: title, description, url: siteUrl + 'cases/', inLanguage: 'ja', publisher: publisher(config, siteUrl) };
  const page = { kind: 'cases', title, description, updated, urlPath: 'cases/', bodyHtml, jsonLd: [ld] };
  return { html: renderLayout({ config, siteUrl, page }), outFile: path.join('cases', 'index.html'), urlPath: 'cases/', updated };
}

export function buildSitemap(articles, { config, siteUrl, siteUpdated, areaUrls = [], caseUrls = [] }) {
  const urls = [
    { loc: siteUrl, lastmod: siteUpdated },
    { loc: siteUrl + config.author.path, lastmod: siteUpdated },
    ...articles.map((a) => ({ loc: siteUrl + a.urlPath, lastmod: a.updated })),
    ...areaUrls,
    ...caseUrls,
  ];
  const body = urls.map((u) => `  <url><loc>${escapeXml(u.loc)}</loc><lastmod>${u.lastmod}</lastmod></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export function buildRobots(siteUrl) {
  return `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}sitemap.xml\n`;
}

export function buildFeed(articles, { config, siteUrl, siteUpdated }) {
  const items = articles
    .map(
      (a) => `    <item>
      <title>${escapeXml(a.title)}</title>
      <link>${escapeXml(siteUrl + a.urlPath)}</link>
      <guid isPermaLink="true">${escapeXml(siteUrl + a.urlPath)}</guid>
      <pubDate>${toRfc822(a.date)}</pubDate>
      <description>${escapeXml(a.description)}</description>
      <category>${escapeXml(a.cluster)}</category>
    </item>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(config.siteName)}</title>
    <link>${escapeXml(siteUrl)}</link>
    <description>${escapeXml(config.description)}</description>
    <language>ja</language>
    <lastBuildDate>${toRfc822(siteUpdated)}</lastBuildDate>
    <atom:link href="${escapeXml(siteUrl)}feed.xml" rel="self" type="application/rss+xml"/>
${items}
  </channel>
</rss>
`;
}

// ---------- 全体 ----------

function writeOut(distDir, rel, content) {
  const file = path.join(distDir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  return file;
}

// 代表判断 2026-11-28（11/03 の「会社名を伏せる」を撤廃）：
//   運営会社の名前は、運営者情報（編集部ページ・脚の運営者の一行）と個人情報のページに書く。
//   相談先（施工の窓口）の名前は、相談の案内に書く。
//   記事の本文など、それ以外の所には書かない（記事を会社の宣伝にしないため）。
// 名前を書いてよい所＝ページ丸ごと（NAME_OK_PAGES）か、<span class="name-ok"> の印の中だけ。
export const NAME_OK_PAGES = new Set(['about/index.html', 'privacy/index.html']);
export const NAME_OK_SOURCES = new Set(['src/content/pages/about.md', 'src/content/pages/privacy.md']);

// 印の中で書いてよい名前（設定の名前の欄だけ）。印の中でも、これ以外の文は検査に残す。
export function allowedNames(config) {
  const d = (config && config.localDesk) || {};
  return [config && config.operator && config.operator.name, d.brand, d.brandShort].filter(Boolean).map(String);
}

// 自分の置き場・相談フォーム・LINE の URL のホスト名（運営会社や窓口の名前を含んでよい所）。
export function allowedHosts(config, siteUrl) {
  const d = (config && config.localDesk) || {};
  const out = new Set();
  for (const u of [siteUrl, d.formUrl, d.url]) {
    if (!u) continue;
    try { out.add(new URL(u).host.toLowerCase()); } catch { /* URL でない値は buildFormUrl などで止まる */ }
  }
  return [...out];
}

export function stripNameOk(html, names = []) {
  const ok = new Set(names.map((n) => escapeHtml(n)));
  return String(html).replace(/<span class="name-ok">([^<]*)<\/span>/g, (m, inner) => (ok.has(inner) ? '' : inner));
}

function stripHosts(text, hosts = []) {
  let out = String(text);
  for (const h of hosts) out = out.replace(new RegExp(h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '');
  return out;
}

export function assertClean(rel, content, { names = [], hosts = [] } = {}) {
  if (NAME_OK_PAGES.has(rel)) return;
  const hits = findForbidden(stripHosts(stripNameOk(content, names), hosts));
  if (hits.length) {
    throw new Error(`${rel}: 名前を書いてよい所の外に、名前があります（${hits.map((h) => h.sample).join(', ')}）。原稿を直してください`);
  }
}

// 出す施工事例の写真の置き場を決める。公開する事例の写真は src/assets/ に無ければ止める（fail-closed）。
// 下書きを見る組み立ての時だけ、下書きの事例の写真を drafts/assets/ からも探す。
export function planCaseAssets(cases, { preview = false } = {}) {
  const plan = new Map();
  for (const c of cases) {
    for (const p of c.photos || []) {
      const rel = p.replace(/^assets\//, '');
      const inRepo = path.join(PATHS.assets, rel);
      if (fs.existsSync(inRepo)) { plan.set(p, inRepo); continue; }
      const inDrafts = path.join(PATHS.draftAssets, rel);
      if (preview && c.draft && fs.existsSync(inDrafts)) { plan.set(p, inDrafts); continue; }
      throw new Error(c.draft
        ? `${c.sourceFile}: 下書きの写真 ${p} が drafts/${p} にも src/${p} にもありません`
        : `${c.sourceFile}: 公開する事例の写真 ${p} が src/${p} にありません（公開を決めた写真だけを drafts/ から src/assets/ へ移します）`);
    }
  }
  return plan;
}

// 下書きを見る組み立てで、写真が手元に無い下書きの事例は外す（drafts/ はリポジトリに無いため、CI などでは外れる）。
export function selectPreviewCases(cases, { preview = false, log = () => {} } = {}) {
  if (!preview) return cases;
  return cases.filter((c) => {
    if (!c.draft) return true;
    const missing = (c.photos || []).filter((p) => {
      const rel = p.replace(/^assets\//, '');
      return !fs.existsSync(path.join(PATHS.assets, rel)) && !fs.existsSync(path.join(PATHS.draftAssets, rel));
    });
    if (missing.length) log(`施工事例 ${c.slug}: 下書きの写真が手元に無いため、下書きの組み立てから外す（${missing.join(', ')}）`);
    return !missing.length;
  });
}

// 素材を複製する。施工事例の写真（assets/cases/）だけは、planCaseAssets が決めた物に限る。
function copyAssets(distDir, plan) {
  for (const f of walk(PATHS.assets)) {
    const rel = path.relative(PATHS.assets, f).split(path.sep).join('/');
    if (rel.startsWith('cases/')) continue;
    const to = path.join(distDir, 'assets', rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(f, to);
  }
  for (const [p, from] of plan) {
    const to = path.join(distDir, p);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
}

export function build({ siteUrl: rawSiteUrl, distDir, log = () => {}, preview = process.env.PREVIEW === '1', config: configOverride } = {}) {
  // config を渡した時は、その値で組み立てる（検査で設定ファイルを書き換えずに確かめるため）。
  const config = configOverride ? JSON.parse(JSON.stringify(configOverride)) : loadConfig();
  if (rawSiteUrl === undefined) {
    rawSiteUrl = process.env.SITE_URL;
    assertSiteUrlSource(config, rawSiteUrl);
  }
  const siteUrl = resolveSiteUrl(config, rawSiteUrl);
  if (!distDir) distDir = preview ? path.join(ROOT, PREVIEW_DIST) : PATHS.dist;
  const links = loadLinks();
  const articles = loadArticles(PATHS.articles, { includeDrafts: preview });
  const home = loadPage('index');
  const about = loadPage('about');
  const notFound = loadPage('404');
  const privacyFile = path.join(PATHS.pages, 'privacy.md');
  const privacy = fs.existsSync(privacyFile) ? loadPage('privacy') : null;
  const privacyOn = Boolean(privacy && (!privacy.draft || preview));
  const cases = selectPreviewCases(loadCases(PATHS.cases, { log, includeDrafts: preview }), { preview, log });
  // 公開できる施工事例が1本以上ある時だけ、ナビに「施工事例」を出す。
  config.showCasesNav = cases.length > 0;
  config.showPrivacy = privacyOn;
  const dates = [...articles.filter((a) => !a.draft).map((a) => a.updated), ...cases.filter((c) => !c.draft).map((c) => c.updated), home.updated, about.updated].filter(Boolean).sort();
  const siteUpdated = dates[dates.length - 1] || '1970-01-01';
  const areaPages = fs.readdirSync(PATHS.pages).filter((name) => /^area-[a-z0-9-]+\.md$/.test(name)).sort()
    .map((name) => {
      const slug = name.slice(5, -3);
      return { ...loadPage(name.slice(0, -3)), kind: 'area', slug, urlPath: `area/${slug}/` };
    }).filter((page) => !page.draft || preview);
  const ctx = { config, links, siteUrl, siteUpdated, cases, articles, areaPages };

  const outputs = [];
  for (const a of articles) {
    const r = buildArticlePage(a, ctx);
    outputs.push({ rel: r.outFile, content: r.html, charCount: r.charCount, slug: a.slug });
  }
  const h = buildHomePage(home, articles, ctx);
  outputs.push({ rel: h.outFile, content: h.html });
  const ab = buildAboutPage(about, ctx);
  outputs.push({ rel: ab.outFile, content: ab.html });
  const plainUrls = [];
  if (privacyOn) {
    const pv = buildPlainPage(privacy, 'privacy', ctx);
    outputs.push({ rel: pv.outFile, content: pv.html });
    if (!privacy.draft) plainUrls.push({ loc: siteUrl + pv.urlPath, lastmod: pv.updated });
  }
  const nf = buildNotFoundPage(notFound, ctx);
  outputs.push({ rel: nf.outFile, content: nf.html });
  const areaUrls = [];
  for (const src of areaPages) {
    const { slug } = src;
    const r = buildAreaPage(src, slug, ctx);
    outputs.push({ rel: r.outFile, content: r.html });
    if (!src.draft) areaUrls.push({ loc: siteUrl + r.urlPath, lastmod: r.updated });
  }
  const caseUrls = [];
  if (cases.length) {
    for (const c of cases) {
      const r = buildCasePage(c, ctx);
      outputs.push({ rel: r.outFile, content: r.html });
      if (!c.draft) caseUrls.push({ loc: siteUrl + r.urlPath, lastmod: r.updated });
    }
    const cl = buildCaseListPage(cases, ctx);
    outputs.push({ rel: cl.outFile, content: cl.html });
    caseUrls.push({ loc: siteUrl + cl.urlPath, lastmod: cl.updated });
  }
  const published = articles.filter((a) => !a.draft);
  outputs.push({ rel: 'sitemap.xml', content: buildSitemap(published, { ...ctx, areaUrls, caseUrls: [...caseUrls, ...plainUrls] }) });
  outputs.push({ rel: 'robots.txt', content: buildRobots(siteUrl) });
  outputs.push({ rel: 'feed.xml', content: buildFeed(published, ctx) });
  outputs.push({ rel: '.nojekyll', content: '' });
  // Search Console の所有確認ファイル（中身は Google が決めた 1 行。秘密ではない）。
  for (const name of config.googleVerificationFiles || []) {
    if (!/^google[0-9a-f]+\.html$/.test(name)) throw new Error(`googleVerificationFiles の名前が変です: ${name}`);
    outputs.push({ rel: name, content: `google-site-verification: ${name}` });
  }
  // IndexNow（Bing など）の鍵ファイル。鍵は公開して使う物で、秘密ではない。
  if (config.indexNowKey) {
    if (!/^[0-9a-f]{32}$/.test(config.indexNowKey)) throw new Error('indexNowKey は 32 桁の 16 進数にする');
    outputs.push({ rel: `${config.indexNowKey}.txt`, content: config.indexNowKey });
  }

  // 全部そろってから書く（途中で失敗した時に半端な dist/ を残さない）。
  const guard = { names: allowedNames(config), hosts: allowedHosts(config, siteUrl) };
  for (const o of outputs) assertClean(o.rel, o.content, guard);

  // 施工事例の写真は、出す事例が使う物だけを複製する（下書きの写真を本番に出さない）。
  const assetPlan = planCaseAssets(cases, { preview });

  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });
  for (const o of outputs) writeOut(distDir, o.rel, o.content);
  copyAssets(distDir, assetPlan);
  // 複製した素材にも禁止語が無いか見る（SVG やテキストの素材のため）。
  for (const f of walk(path.join(distDir, 'assets'))) {
    if (/\.(css|svg|txt|json|js|html|xml)$/i.test(f)) assertClean(path.relative(distDir, f), fs.readFileSync(f, 'utf8'), guard);
  }

  for (const o of outputs) {
    if (o.charCount != null) log(`記事 ${o.slug}: ${o.charCount} 文字`);
  }
  log(`siteUrl=${siteUrl} 記事 ${published.length} 本${preview ? `（下書き ${articles.length - published.length} 本を含めて組み立て）` : ''}、ファイル ${outputs.length} 個 → ${path.relative(process.cwd(), distDir) || '.'}`);
  return { siteUrl, articles, outputs, siteUpdated, preview };
}

export function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    build({ log: (m) => console.log(m) });
  } catch (e) {
    console.error(`ビルド失敗: ${e.message}`);
    process.exit(1);
  }
}
