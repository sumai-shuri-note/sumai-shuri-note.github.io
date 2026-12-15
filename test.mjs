#!/usr/bin/env node
// 住まいの修理ノート — 検査。`npm test` で動く。Node の node:test だけを使う（追加の依存なし）。
//
// 見る事:
//   1. ビルドが通る（`node build.mjs`）。
//   2. dist/ の全 HTML に、広告表記・著者欄・最終更新日・canonical・FAQPage の構造化データ（3問）がある。
//   3. 記事の HTML に Article の構造化データ・二択の見出し・価格の注意書き・FAQ がある。
//   4. 出してはならない語が dist/ にも原稿にも無い。
//   5. links.json の札が、URL あり→計測つきリンク、URL なし→「（リンク準備中）」になる。
//   6. CSS が 10KB 以下。sitemap / robots / feed / 404 がある。
//   7. 記事の長さが 1,200〜2,000 文字。2回ビルドしても同じ物が出る。SITE_URL を変えると canonical が変わる。
//   8. 原稿の不備（見出し不足・知らない札・FAQ が3問でない）でビルドが止まる。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import {
  NAME_OK_PAGES, NAME_OK_SOURCES, stripNameOk,
  allowedNames, allowedHosts, assertClean, assertSiteUrlSource, loadCases, photoRefs,
  buildFormUrl, buildArticlePage, renderDesk, renderOutside, renderLayout, resolveSiteUrl, PREVIEW_DIST, PAGE_SCRIPT,
  PATHS,
  REQUIRED_HEADINGS,
  build,
  loadConfig,
  loadLinks,
  loadArticles,
  renderLink,
  renderArticleBody,
  renderPlaceholders,
  validateFaq,
  stripTags,
  countChars,
  walk,
} from './build.mjs';
import { findForbidden } from './lib/forbidden.mjs';

const ROOT = PATHS.root;
const DIST = PATHS.dist;
const config = loadConfig();
const links = loadLinks();
const articles = loadArticles();
const TERMITE_ARTICLES = [
  'shiroari-kujo-hiyou-mitsumori',
  'shiroari-yukashita-tenken',
  'ie-haneari-shiroari-tenken',
];

const TOKYO_AREA_PAGES = ['higashimurayama', 'higashiyamato', 'kiyose', 'mizuho', 'musashimurayama', 'ome'];
const SAITAMA_AREA_PAGES = ['iruma', 'kawagoe', 'sayama', 'tokorozawa'];
const REFORM_ARTICLES = ['unitbath-dodai-tashikameru', 'toilet-koukan-yuka-kabe', 'kitchen-koukan-heya-matomete',
  'washitsu-yoshitsu-reform', 'uchimado-jibun-de-vs-gyosha', 'uchimado-mansion-tetsuzuki'];
const GLASS_ARTICLES = ['fuyu-no-madomawari-tenken', 'ketsuro-taisaku-no-dougu', 'dannetsu-sheet-to-sukima-tape'];

const CHAR_MIN = 1200;
const CHAR_MAX = 2000;
// CSS は1枚で読み込みを速く保つための上限（工学ガードレール）。
// 2026-11-10: 施工事例（一覧カード・事例ページ）の追加で 10KB では収まらなくなったため 12KB に引き上げ。
const CSS_MAX_BYTES = 12 * 1024;

function htmlFiles(dir) {
  // Search Console の確認ファイル（google*.html）は記事ではないので外す。
  return walk(dir).filter((f) => f.endsWith('.html') && !/^google[0-9a-f]+\.html$/.test(path.basename(f)));
}

function read(f) {
  return fs.readFileSync(f, 'utf8');
}

function jsonLdBlocks(html) {
  const out = [];
  const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) out.push(JSON.parse(m[1]));
  return out;
}

function sha(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function snapshot(dir) {
  const map = {};
  for (const f of walk(dir)) map[path.relative(dir, f)] = sha(fs.readFileSync(f));
  return map;
}

// ---------- 1. ビルド ----------

test('ビルドが通る（node build.mjs）', () => {
  const out = execFileSync(process.execPath, ['build.mjs'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, SITE_URL: '' } });
  assert.match(out, /記事 \d+ 本/);
  assert.ok(fs.existsSync(path.join(DIST, 'index.html')), 'dist/index.html がある');
});

test('記事が5本以上ある', () => {
  assert.ok(articles.length >= 5, `記事 ${articles.length} 本`);
  for (const a of articles) {
    assert.ok(fs.existsSync(path.join(DIST, 'articles', a.slug, 'index.html')), `${a.slug} の HTML がある`);
  }
});

test('トップの記事検索は指定順に並び、全記事と公開中の地域案内を静的にリンクする', () => {
  const home = read(path.join(DIST, 'index.html'));
  const sections = ['find-keyword', 'find-topic', 'find-purpose', 'sec-articles'];
  const offsets = sections.map((id) => home.indexOf(`<section id="${id}"`));
  assert.ok(offsets.every((offset, index) => offset > (offsets[index - 1] ?? -1)));
  for (const slug of articles.map((article) => article.slug)) {
    assert.ok(home.includes(`href="${config.siteUrl}articles/${slug}/"`));
  }
  const regionCount = [...read(path.join(DIST, 'sitemap.xml')).matchAll(/<loc>[^<]+\/area\//g)].length;
  assert.equal(articles.length, 26);
  assert.equal(regionCount, 12);
  assert.equal((home.match(/<li class="discovery-card"/g) || []).length, 38);
  assert.match(home, /<noscript>.*href="#sec-articles"/);
  assert.doesNotMatch(home, /class="pr-banner"|data-ev="affiliate_click"/);
  assert.ok(fs.statSync(path.join(DIST, 'assets/article-discovery.css')).size < 4096);
  assert.ok(fs.statSync(path.join(DIST, 'assets/article-discovery.js')).size < 5120);
});

test('記事検索は全角数字・カナ・表記ゆれとキーワードのAND絞り込みに対応する', async () => {
  const { normalizeSearch, matchesResult } = await import('./src/assets/article-discovery.js');
  const result = {
    topics: ['heater'], purposes: ['urgent', 'area'],
    text: normalizeSearch('給湯器 エラー 111・121 お湯が出ない 賃貸 連絡先'),
  };
  assert.ok(matchesResult(result, { topic: 'heater', purpose: 'area', query: 'エラー　１１１' }));
  assert.ok(matchesResult(result, { query: 'お湯出ない' }));
  assert.ok(!matchesResult(result, { query: '111 999' }));
  assert.ok(!matchesResult(result, { topic: 'window', query: '111' }));
  assert.ok(!matchesResult(result, { purpose: 'cost', query: '111' }));
  assert.equal(normalizeSearch('ネズミ・ヒビ割れ、詰まり、費用相場'), 'ねずみ ひび つまり 費用');
});

test('冬の新規3記事が固有のカードと症状・目的・表記ゆれで検索できる', async () => {
  const { normalizeSearch, matchesResult } = await import('./src/assets/article-discovery.js');
  const home = read(path.join(DIST, 'index.html'));
  const cards = [...home.matchAll(/<li class="discovery-card" data-result data-topic="([^"]+)" data-purpose="([^"]+)" data-search="([^"]+)">([\s\S]*?)<\/ul><\/li>/g)];
  const checks = [
    ['gaiju-shinnyuguchi-fuyu-tenken', 'pest', 'cost', '換気口　ねずみ 封鎖', '費用・相場', '侵入口点検'],
    ['mado-hibi-renraku-memo', 'window', 'urgent', 'ヒビ割れ 管理会社 写真', '初動・分け方', '連絡用メモ'],
    ['kyutouki-fuyu-soudan-checklist', 'heater', 'urgent', '給湯器 チェックリスト 型番', '初動・分け方', '相談前チェック'],
  ];
  for (const [slug, topic, purpose, query, badge, tag] of checks) {
    const card = cards.find(([, , , , body]) => body.includes(`articles/${slug}/"`));
    assert.ok(card, slug);
    const [, topics, purposes, terms, body] = card;
    assert.ok(matchesResult({
      topics: topics.split(' '), purposes: purposes.split(' '), text: normalizeSearch(terms),
    }, { topic, purpose, query }), slug);
    assert.ok(body.includes(`class="discovery-badge">${badge}<`), slug);
    assert.ok(body.includes(`<li>${tag}</li>`), slug);
    const summary = body.match(/<p>([^<]+)<\/p>/)[1];
    assert.ok([...summary].length >= 25 && [...summary].length <= 40, slug);
  }
});

// ---------- 2. 全ページ共通 ----------

test('広告掲載時のみページ冒頭に広告表記があり、全HTMLに著者欄・最終更新日・canonical・viewport がある', () => {
  const files = htmlFiles(DIST);
  assert.ok(files.length >= 8, `HTML ${files.length} 個`);
  for (const f of files) {
    const html = read(f);
    const rel = path.relative(DIST, f);
    if (!html.includes('data-ev="affiliate_click"')) {
      assert.doesNotMatch(html, /class="pr-banner"|広告（アフィリエイト広告を利用しています）/, `${rel}: 広告非掲載時の表示`);
    } else {
      assert.match(html, /<body>\s*<p class="pr-banner">広告（アフィリエイト広告を利用しています）<\/p>/, `${rel}: ページの先頭に広告表記`);
    }
    assert.doesNotMatch(html, /東証|上場企業|上場会社|株式上場|顧客満足度\s*(?:[NＮ][oＯｏ][.．]?\s*)?[1１]|地域最安|最安値/i, `${rel}: 禁止訴求`);
    assert.ok(!html.includes(links['kyutouki-koukan'].reserveAdHtml), `${rel}: 予備素材は非掲載`);
    assert.ok(html.includes(config.author.line), `${rel}: 著者欄`);
    assert.ok(html.includes('最終更新日：'), `${rel}: 最終更新日`);
    assert.match(html, /<link rel="canonical" href="https?:\/\/[^"]+">/, `${rel}: canonical`);
    assert.ok(html.includes('<meta name="viewport"'), `${rel}: viewport`);
    assert.ok(html.includes('<html lang="ja">'), `${rel}: lang=ja`);
    assert.ok(html.includes('assets/style.css'), `${rel}: CSS を読む`);
  }
});

test('全 HTML に FAQPage の構造化データ（3問）と、見える FAQ がある', () => {
  for (const f of htmlFiles(DIST)) {
    const html = read(f);
    const rel = path.relative(DIST, f);
    // 施工事例（一覧・各事例）は施工前後の写真が主役で、無理にFAQを作文しない。FAQ必須の対象外。
    if (rel === 'cases/index.html' || rel.startsWith('cases/')) continue;
    const blocks = jsonLdBlocks(html);
    const faq = blocks.find((b) => b['@type'] === 'FAQPage');
    assert.ok(faq, `${rel}: FAQPage がある`);
    assert.equal(faq.mainEntity.length, 3, `${rel}: FAQ は3問`);
    for (const q of faq.mainEntity) {
      assert.equal(q['@type'], 'Question');
      assert.ok(q.name && q.acceptedAnswer && q.acceptedAnswer.text, `${rel}: 質問と答えがある`);
      assert.ok(html.includes(`<h3>${q.name.replace(/&/g, '&amp;')}</h3>`), `${rel}: 質問が本文にも見える`);
    }
    assert.ok(html.includes('<section class="faq"'), `${rel}: FAQ の枠`);
  }
});

// ---------- 3. 記事 ----------

test('記事の HTML に Article の構造化データと二択の型がある', () => {
  for (const a of articles) {
    const f = path.join(DIST, 'articles', a.slug, 'index.html');
    const html = read(f);
    const blocks = jsonLdBlocks(html);
    const art = blocks.find((b) => b['@type'] === 'Article');
    assert.ok(art, `${a.slug}: Article がある`);
    assert.equal(art.headline, a.title);
    assert.equal(art.datePublished, a.date);
    assert.equal(art.dateModified, a.updated);
    assert.equal(art.author['@type'], 'Organization');
    assert.equal(art.author.name, config.author.name);
    assert.ok(blocks.find((b) => b['@type'] === 'BreadcrumbList'), `${a.slug}: パンくず`);

    assert.ok(html.includes(`<h1>${a.title}</h1>`), `${a.slug}: H1`);
    let last = -1;
    for (const h of REQUIRED_HEADINGS) {
      const i = html.indexOf(`<h2>${h}</h2>`);
      assert.ok(i > last, `${a.slug}: 見出し「${h}」がこの順にある`);
      last = i;
    }
    assert.ok(html.includes('class="choice choice-diy"'), `${a.slug}: 自分でやる枠`);
    assert.ok(html.includes('class="choice choice-hire"'), `${a.slug}: 頼む枠`);
    assert.ok(html.includes('class="hitokoto"'), `${a.slug}: 現場の一言`);
    if (!TERMITE_ARTICLES.includes(a.slug)) {
      assert.ok(html.includes('価格は記事作成時点のものです'), `${a.slug}: 価格の注意書き`);
    }
    assert.ok(html.includes('<div class="lead">'), `${a.slug}: リード`);
    assert.ok(!/\[\[[^\]]*\]\]/.test(html), `${a.slug}: 札が残っていない`);
    assert.ok(html.includes('<meta property="og:type" content="article">'), `${a.slug}: og:type`);
  }
});

test(`記事の本文は ${CHAR_MIN}〜${CHAR_MAX} 文字`, () => {
  for (const a of articles) {
    const html = read(path.join(DIST, 'articles', a.slug, 'index.html'));
    const m = html.match(/<article>([\s\S]*?)<\/article>/);
    assert.ok(m, `${a.slug}: article 要素`);
    // 著者・日付の行は本文に数えない。
    const body = m[1].replace(/<p class="meta">[\s\S]*?<\/p>/, '').replace(/<aside[\s\S]*?<\/aside>/g, ''); // 共通の枠（相談・信頼）は数えない
    const n = countChars(stripTags(body));
    assert.ok(n >= CHAR_MIN && n <= CHAR_MAX, `${a.slug}: ${n} 文字（${CHAR_MIN}〜${CHAR_MAX} の範囲）`);
  }
});

// ---------- 4. 禁止語 ----------

test('dist/ の名前は、運営者情報・個人情報のページと「書いてよい印」の中だけ', () => {
  const files = walk(DIST).filter((f) => !/\.(png|jpe?g|gif|webp|ico|woff2?)$/i.test(f));
  assert.ok(files.length > 0);
  const guard = { names: allowedNames(config), hosts: allowedHosts(config, resolveSiteUrl(config, '')) };
  for (const f of files) {
    const rel0 = path.relative(DIST, f).split(path.sep).join('/');
    if (NAME_OK_PAGES.has(rel0)) continue;
    assert.doesNotThrow(() => assertClean(rel0, read(f), guard), `${rel0}: 書いてよい所の外に名前`);
  }
  // 運営者情報（編集部ページ）には運営会社の名前がある。記事の本文（印の外）には無い。
  const about = read(path.join(DIST, 'about', 'index.html'));
  assert.ok(findForbidden(about).length > 0, '編集部ページに運営者の名前がある');
  assert.ok(about.includes('id="operator"'), '運営者の見出しに飛べる');
});

// 設定ファイルで名前を書いてよい欄（運営会社の名前・相談の窓口の名前・自分の置き場と相談先の URL）。
function configWithoutNameFields(text) {
  const c = JSON.parse(text);
  delete c.siteUrl;
  if (c.operator) delete c.operator.name;
  if (c.localDesk) { delete c.localDesk.brand; delete c.localDesk.brandShort; delete c.localDesk.formUrl; delete c.localDesk.url; }
  return JSON.stringify(c);
}

// 本当に使う URL（運営会社のサブドメイン・窓口の本体サイト）の形を、伏せ字の語から組み立てる（原稿に平文を置かない）。
async function realLikeUrls() {
  const { FORBIDDEN_WORDS } = await import('./lib/forbidden.mjs');
  const op = FORBIDDEN_WORDS[0].toLowerCase();
  const desk = FORBIDDEN_WORDS[1].replace(/-/g, '').toLowerCase();
  return { siteUrl: `https://note.${op}.co.jp/`, formUrl: `https://${desk}.jp/contact/`, words: FORBIDDEN_WORDS };
}

test('本当の URL（運営会社のサブドメイン・窓口の本体サイトのフォーム）にしてもビルドが通り、本文の名前は止まる', async () => {
  const { siteUrl, formUrl, words } = await realLikeUrls();
  const cfg = { ...config, siteUrl, localDesk: { ...config.localDesk, enabled: true, formUrl } };
  const guard = { names: allowedNames(cfg), hosts: allowedHosts(cfg, siteUrl) };
  // URL の中のホスト名は通る。
  assert.doesNotThrow(() => assertClean('a.html', `<link rel="canonical" href="${siteUrl}a/"><a href="${formUrl}?src=sumai-note">相談</a>`, guard));
  // 本文に書いた名前は止まる（ホスト名を外しても、語そのものは残る）。
  for (const w of words) {
    assert.throws(() => assertClean('a.html', `<p>${w}</p>`, guard), /名前を書いてよい所の外/);
  }
  // 印の中でも、決まった名前以外の文は止まる。手で書いた印は原稿で止まる（下の検査）。
  assert.throws(() => assertClean('a.html', `<span class="name-ok">宣伝 ${words[0]}</span>`, guard), /名前を書いてよい所の外/);
  assert.doesNotThrow(() => assertClean('a.html', stripNameOk(`<span class="name-ok">${cfg.operator.name}</span>`, guard.names), guard));
  // 実際に組み立てる（設定ファイルは書き換えず、組み立ての関数に渡す値で確かめる）。
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gdn-real-'));
  try {
    const r = build({ siteUrl: '', distDir: tmp, config: cfg });
    assert.equal(r.siteUrl, siteUrl);
    const a = articles.find((x) => x.body.includes('[[desk:general]]'));
    const html = read(path.join(tmp, 'articles', a.slug, 'index.html'));
    assert.ok(html.includes(`<link rel="canonical" href="${siteUrl}articles/${a.slug}/">`), 'canonical が新しい置き場');
    assert.ok(html.includes('data-ev="consult_form"') && html.includes(`href="${formUrl}?src=sumai-note&amp;page=%2Farticles%2F${a.slug}%2F"`), 'フォームへ src と page つきで送る');
    assert.ok(read(path.join(tmp, 'sitemap.xml')).includes(`<loc>${siteUrl}</loc>`), 'sitemap も新しい置き場');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('名前の検出は、全角・中点・ひらがな・空白入りの書き方も見つける', async () => {
  const { words } = await realLikeUrls();
  const toFull = (s) => s.replace(/[A-Za-z-]/g, (ch) => (ch === '-' ? '－' : String.fromCharCode(ch.charCodeAt(0) + 0xfee0)));
  assert.equal(findForbidden(`前 ${toFull(words[0])} 後`).length, 1, '全角の英字');
  assert.equal(findForbidden(`前 ${toFull(words[1])} 後`).length, 1, '全角のハイフン入り');
  assert.equal(findForbidden(`前 ${words[1].replace('-', ' ')} 後`).length, 1, '空白入り');
  const kana = words[3];
  assert.equal(findForbidden(`前 ${kana[0]}・${kana.slice(1)} 後`).length, 1, '中点入り');
  const hira = words[2].replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
  assert.equal(findForbidden(`前 ${hira} 後`).length, 1, 'ひらがな書き');
  assert.equal(findForbidden(`前 ${kana.replace('ー', '－')} 後`).length, 1, '長音を全角ハイフンで書いた形');
  assert.equal(findForbidden(`前 ${kana.slice(0, 2)}<b>${kana.slice(2)}</b> 後`).length, 1, '語の途中にタグ');
  assert.equal(findForbidden(`前 ${words[1].replace('-', '&#45;')} 後`).length, 1, '文字参照');
  assert.equal(findForbidden(`前 ${words[0].slice(0, 4)}&shy;${words[0].slice(4)} 後`).length, 1, 'ソフトハイフン');
  assert.equal(findForbidden(`前 ${words[0].slice(0, 3)}​${words[0].slice(3)} 後`).length, 1, 'ゼロ幅の文字');
  assert.equal(findForbidden(`前 ${words[0].replace(/A/g, 'А').replace('O', 'О').replace('T', 'Т')} 後`).length, 1, 'キリル文字の混ぜ書き');
  assert.equal(findForbidden('費用は30〜50万円。カーテンの丈、ロットの番号、ラベルの「インプラス」。').length, 0, 'ふつうの文は止めない');
});

test('原稿に手で書いた name-ok の印はビルドで止まる', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gdn-nameok-'));
  try {
    const src = fs.readFileSync(path.join(PATHS.articles, `${articles[0].slug}.md`), 'utf8');
    fs.writeFileSync(path.join(dir, 'x.md'), src.replace(/\n## /, '\n<span class="name-ok">何でも</span>\n\n## '));
    assert.throws(() => loadArticles(dir), /name-ok/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('配備の組み立てで、環境変数 SITE_URL が設定ファイルと違えば止まる', () => {
  const want = resolveSiteUrl(config, '');
  assert.throws(() => assertSiteUrlSource(config, 'https://old.example.test/', { CI: 'true' }), /site\.config\.json/);
  assert.throws(() => assertSiteUrlSource(config, 'https://old.example.test/', { CF_PAGES: '1' }), /site\.config\.json/);
  assert.doesNotThrow(() => assertSiteUrlSource(config, want, { CI: 'true' }), '同じ値なら通る');
  assert.doesNotThrow(() => assertSiteUrlSource(config, '', { CI: 'true' }), '無ければ設定ファイルの値');
  assert.doesNotThrow(() => assertSiteUrlSource(config, 'http://localhost:8787/', {}), '手元の確かめは上書きしてよい');
  const wf = read(path.join(ROOT, '.github', 'workflows', 'pages.yml'));
  assert.ok(!/^\s*SITE_URL\s*:/m.test(wf), 'GitHub の配備は SITE_URL を渡さない（設定ファイルの1か所で決める）');
});

test('施工事例の写真：本番には公開する事例の写真だけが出て、下書きの写真はリポジトリに置かない', () => {
  const published = loadCases(PATHS.cases);
  const used = new Set(published.flatMap((c) => photoRefs(c.body)));
  const distCases = walk(path.join(DIST, 'assets', 'cases')).map((f) => 'assets/cases/' + path.basename(f));
  for (const p of distCases) assert.ok(used.has(p), `${p}: 公開する事例が使っていない写真は出さない`);
  for (const p of used) assert.ok(fs.existsSync(path.join(DIST, p)), `${p}: 公開する事例の写真は出る`);
  for (const f of walk(path.join(PATHS.assets, 'cases'))) {
    const p = 'assets/cases/' + path.basename(f);
    assert.ok(used.has(p), `${p}: 公開していない事例の写真が src/assets/ にある（drafts/ に置く）`);
  }
  const ignore = read(path.join(ROOT, '.gitignore'));
  assert.ok(/^drafts\/$/m.test(ignore), 'drafts/ はリポジトリに入れない');
});

test('確認待ちの項目が残った事例は、ready: true にするとビルドが止まる', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gdn-checks-'));
  try {
    const head = 'title: t\ndescription: d\narea: 蕨市\nworkType: 内装\ndays: 約1週間\nupdated: 2026-11-28\n';
    fs.writeFileSync(path.join(dir, 'a.md'), `---\n${head}ready: true\nchecks:\n  - 工期を確かめる\n---\n\n[[photo:x|assets/cases/x.jpg]]\n`);
    assert.throws(() => loadCases(dir), /確認待ち/);
    fs.writeFileSync(path.join(dir, 'a.md'), `---\n${head}ready: false\nchecks:\n  - 工期を確かめる\n---\n\n[[photo:x|assets/cases/x.jpg]]\n`);
    assert.equal(loadCases(dir).length, 0, '下書きは本番に出ない');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('dist/ の HTML が読む画像は、全部 dist/ の中にある', () => {
  const siteUrl = resolveSiteUrl(config, '');
  for (const f of htmlFiles(DIST)) {
    const html = read(f);
    for (const m of html.matchAll(/<img[^>]+src="([^"]+)"/g)) {
      const src = m[1];
      if (!src.startsWith(siteUrl)) continue; // 広告の計測画像など、外の物は見ない
      assert.ok(fs.existsSync(path.join(DIST, src.slice(siteUrl.length))), `${path.relative(DIST, f)}: ${src} が無い`);
    }
  }
});

test('原稿・設定・README の名前は、決まった所（運営者情報・個人情報・設定の名前の欄）だけ', () => {
  const skip = new Set(['node_modules', 'dist', PREVIEW_DIST, '.git']);
  const files = walk(ROOT).filter((f) => {
    const rel = path.relative(ROOT, f);
    return !rel.split(path.sep).some((seg) => skip.has(seg)) && !/\.(png|jpe?g|gif|webp|ico|woff2?)$/i.test(f);
  });
  assert.ok(files.length > 10, `見た数 ${files.length}`);
  for (const f of files) {
    const rel1 = path.relative(ROOT, f).split(path.sep).join('/');
    if (NAME_OK_SOURCES.has(rel1)) continue;
    const body1 = rel1 === 'site.config.json' ? configWithoutNameFields(read(f)) : read(f);
    const hits = findForbidden(body1);
    assert.equal(hits.length, 0, `${rel1}: 決まった所の外に名前 ${hits.map((h) => h.sample).join(', ')}`);
  }
});

test('禁止語の検出が働く（伏せ字を復号した語を見つける）', async () => {
  const { FORBIDDEN_WORDS } = await import('./lib/forbidden.mjs');
  assert.equal(FORBIDDEN_WORDS.length, 4);
  for (const w of FORBIDDEN_WORDS) {
    assert.equal(findForbidden(`前 ${w} 後`).length, 1, '語そのものを見つける');
    assert.equal(findForbidden(`前 ${w.toLowerCase()} 後`).length, 1, '小文字でも見つける');
  }
  assert.equal(findForbidden('普通の文です。').length, 0);
});

// ---------- 5. links.json の札 ----------

test('links.json の札: URL が空なら「（リンク準備中）」、URL があれば計測つきリンク', () => {
  const fake = {
    'empty-one': { label: '道具A', kind: '物販', url: '' },
    'with-url': { label: '道具B', kind: '物販', url: 'https://example.test/item' },
  };
  const pending = renderLink('empty-one', fake, config);
  assert.ok(pending.includes(config.linkPendingText), '準備中の文字');
  assert.ok(pending.includes('道具A'));
  assert.ok(!pending.includes('<a '), '準備中はリンクにしない');

  const live = renderLink('with-url', fake, config);
  assert.ok(live.includes('<a href="https://example.test/item"'));
  assert.ok(live.includes('rel="sponsored nofollow noopener"'), '広告リンクの rel');
  assert.ok(live.includes('target="_blank"'));
  assert.ok(!live.includes(config.linkPendingText));

  assert.throws(() => renderLink('nothing', fake, config), /links\.json に無い札/);
});

test('原稿で使う札は全部 links.json にあり、dist/ ではリンクか準備中の文字になっている', () => {
  const used = new Set();
  for (const a of articles) {
    for (const m of a.body.matchAll(/\[\[link:([a-z0-9-]+)\]\]/g)) used.add(m[1]);
  }
  assert.ok(used.size >= 4, `使っている札 ${used.size} 個`);
  for (const slug of used) {
    assert.ok(links[slug], `links.json に ${slug} がある`);
  }
  for (const a of articles) {
    const html = read(path.join(DIST, 'articles', a.slug, 'index.html'));
    for (const m of a.body.matchAll(/\[\[link:([a-z0-9-]+)\]\]/g)) {
      const slug = m[1];
      const entry = links[slug];
      if (entry.url) {
        assert.ok(html.includes(`<a href="${entry.url}" rel="sponsored nofollow noopener"`), `${a.slug}: ${slug} がリンク`);
      } else {
        assert.ok(html.includes(`data-link="${slug}"`) && html.includes(config.linkPendingText), `${a.slug}: ${slug} が準備中`);
      }
    }
  }
});

test('写真の札: 置き場なしは枠、置き場ありは画像', () => {
  const siteUrl = 'https://example.test/';
  const a = renderPlaceholders('<p>[[photo:内窓の枠]]</p>', links, config, siteUrl);
  assert.ok(a.includes('写真の枠（準備中）') && a.includes('<figcaption>内窓の枠</figcaption>') && !a.includes('<p>'));
  const b = renderPlaceholders('<p>[[photo:内窓の枠|assets/img/a.jpg]]</p>', links, config, siteUrl);
  assert.ok(b.includes(`<img src="${siteUrl}assets/img/a.jpg" alt="内窓の枠"`));
  assert.throws(() => renderPlaceholders('[[photo:x|../etc/passwd]]', links, config, siteUrl), /assets\//);
  assert.throws(() => renderPlaceholders('[[unknown:x]]', links, config, siteUrl), /知らない札/);
});

// ---------- 6. 付属物 ----------

test(`CSS は ${CSS_MAX_BYTES} バイト以下`, () => {
  const size = fs.statSync(path.join(DIST, 'assets', 'style.css')).size;
  assert.ok(size <= CSS_MAX_BYTES, `${size} バイト`);
});

test('sitemap.xml / robots.txt / feed.xml / 404.html / .nojekyll がある', () => {
  const sitemap = read(path.join(DIST, 'sitemap.xml'));
  const robots = read(path.join(DIST, 'robots.txt'));
  const feed = read(path.join(DIST, 'feed.xml'));
  const nf = read(path.join(DIST, '404.html'));
  assert.ok(fs.existsSync(path.join(DIST, '.nojekyll')));

  assert.ok(sitemap.startsWith('<?xml'));
  assert.ok(sitemap.includes('<loc>https://sumai-shuri-note.pages.dev/</loc>'));
  assert.ok(sitemap.includes('<loc>https://sumai-shuri-note.pages.dev/about/</loc>'));
  for (const a of articles) {
    assert.ok(sitemap.includes(`<loc>https://sumai-shuri-note.pages.dev/articles/${a.slug}/</loc>`), `sitemap: ${a.slug}`);
    assert.ok(feed.includes(`<link>https://sumai-shuri-note.pages.dev/articles/${a.slug}/</link>`), `feed: ${a.slug}`);
  }
  assert.ok(robots.includes('Sitemap: https://sumai-shuri-note.pages.dev/sitemap.xml'));
  assert.ok(feed.includes('<rss version="2.0"'));
  assert.equal((feed.match(/<item>/g) || []).length, articles.length);
  assert.ok(nf.includes('<meta name="robots" content="noindex">'));
  assert.ok(nf.includes('<h1>ページが見つかりません</h1>'));
});

test('編集部ページがあり、著者の構造化データが編集部ページを指す', () => {
  const about = read(path.join(DIST, config.author.path, 'index.html'));
  assert.ok(about.includes('<h1>編集部について</h1>'));
  assert.ok(jsonLdBlocks(about).find((b) => b['@type'] === 'AboutPage'));
  for (const a of articles) {
    const html = read(path.join(DIST, 'articles', a.slug, 'index.html'));
    const art = jsonLdBlocks(html).find((b) => b['@type'] === 'Article');
    assert.equal(art.author.url, 'https://sumai-shuri-note.pages.dev/' + config.author.path);
  }
});

// ---------- 7. 冪等・SITE_URL ----------

test('2回ビルドしても同じ dist/ になる', () => {
  const before = snapshot(DIST);
  build();
  const after = snapshot(DIST);
  assert.deepEqual(after, before);
});

test('SITE_URL を変えると canonical と CSS の道が変わる', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gdn-'));
  try {
    const siteUrl = 'https://example.test/sub';
    const r = build({ siteUrl, distDir: tmp });
    assert.equal(r.siteUrl, 'https://example.test/sub/', '末尾に / を足す');
    const html = read(path.join(tmp, 'articles', articles[0].slug, 'index.html'));
    assert.ok(html.includes(`<link rel="canonical" href="https://example.test/sub/articles/${articles[0].slug}/">`));
    assert.ok(html.includes('href="https://example.test/sub/assets/style.css"'));
    assert.ok(read(path.join(tmp, 'robots.txt')).includes('Sitemap: https://example.test/sub/sitemap.xml'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  assert.throws(() => build({ siteUrl: 'not a url', distDir: path.join(os.tmpdir(), 'gdn-never') }), /SITE_URL/);
});

// ---------- 8. fail-closed ----------

test('二択の見出しが無い原稿はビルドで止まる', () => {
  const base = { ...articles[0], sourceFile: 'test.md' };
  const siteUrl = 'https://example.test/';
  const missing = { ...base, body: '本文\n\n## 自分でやるなら、この道具\n\n- a\n\n## 現場の一言\n\nb' };
  assert.throws(() => renderArticleBody(missing, links, config, siteUrl), /頼むなら、ここ/);
  const wrongOrder = { ...base, body: '## 頼むなら、ここ\n\na\n\n## 自分でやるなら、この道具\n\nb\n\n## 現場の一言\n\nc' };
  assert.throws(() => renderArticleBody(wrongOrder, links, config, siteUrl), /見出しの順/);
  const h1 = { ...base, body: '# 題\n\n## 自分でやるなら、この道具\n\na\n\n## 頼むなら、ここ\n\nb\n\n## 現場の一言\n\nc' };
  assert.throws(() => renderArticleBody(h1, links, config, siteUrl), /H1/);
  const unknownLink = { ...base, body: '## 自分でやるなら、この道具\n\n[[link:no-such-slug]]\n\n## 頼むなら、ここ\n\nb\n\n## 現場の一言\n\nc' };
  assert.throws(() => renderArticleBody(unknownLink, links, config, siteUrl), /links\.json に無い札/);
  const ok = { ...base, body: '## 自分でやるなら、この道具\n\n[[link:uchimado-kit]]\n\n## 頼むなら、ここ\n\nb\n\n## 現場の一言\n\nc' };
  assert.ok(renderArticleBody(ok, links, config, siteUrl).includes('sec-hitokoto'));
});

test('FAQ が3問でない原稿は止まる', () => {
  assert.throws(() => validateFaq([{ q: 'a', a: 'b' }, { q: 'c', a: 'd' }], 'x'), /3問/);
  assert.throws(() => validateFaq([{ q: 'a', a: 'b' }, { q: 'c', a: 'd' }, { q: 'e', a: '' }], 'x'), /q と a/);
  assert.doesNotThrow(() => validateFaq([{ q: 'a', a: 'b' }, { q: 'c', a: 'd' }, { q: 'e', a: 'f' }], 'x'));
});

// ---------- 9. 相談の入口（2026-11-28 再設計） ----------

test('相談の入口：フォームのURLが空ならLINEだけ、決まれば src=sumai-note と page が付く', () => {
  const d = { ...config.localDesk, enabled: true };
  assert.equal(buildFormUrl({ ...d, formUrl: '' }, 'articles/x/'), '', '空なら作らない');
  const u = new URL(buildFormUrl({ ...d, formUrl: 'https://form.example.test/contact' }, 'articles/kyutouki-koukan-hiyou/'));
  assert.equal(u.searchParams.get('src'), 'sumai-note');
  assert.equal(u.searchParams.get('page'), '/articles/kyutouki-koukan-hiyou/');
  assert.throws(() => buildFormUrl({ ...d, formUrl: 'http://insecure.test/' }, 'x/'), /https/);
  const withForm = renderDesk('general', { ...config, localDesk: { ...d, formUrl: 'https://form.example.test/contact' } });
  assert.ok(withForm.includes('data-ev="consult_form"') && withForm.includes('src=sumai-note'), 'フォームが主');
  assert.ok(withForm.includes('data-ev="consult_line"'), 'LINE は補助として残る');
  const lineOnly = renderDesk('general', { ...config, localDesk: d });
  if (!config.localDesk.formUrl) {
    assert.ok(!lineOnly.includes('consult_form'), 'フォームが決まるまではフォームを出さない');
    assert.ok(lineOnly.includes(`href="${config.localDesk.url}"`), 'LINE を出す');
  }
});

test('相談・追従ボタン、会話の見本、価格表は既定では出さない', () => {
  for (const file of htmlFiles(DIST)) {
    const html = read(file);
    assert.doesNotMatch(html, /id="consult"|class="sticky-line"|class="price-table"|class="ui-prices"|class="chat"/);
  }
  const optedIn = { ...config, localDesk: { ...config.localDesk, enabled: true } };
  assert.match(renderDesk('general', optedIn), /id="consult"|class="local-desk"/);
  assert.doesNotMatch(renderDesk('general', optedIn), /class="price-table"|class="chat"/);
  assert.equal(renderDesk('pest', optedIn), '');
});

// desk-own（地域を選んだ後に出る枠）の範囲を、div の入れ子を数えて取り出す。
function deskOwnRanges(html) {
  const out = [];
  const open = '<div class="desk-own">';
  let i = html.indexOf(open);
  while (i !== -1) {
    const re = /<\/?div\b/g;
    re.lastIndex = i;
    let depth = 0;
    let end = -1;
    let m;
    while ((m = re.exec(html))) {
      depth += m[0] === '<div' ? 1 : -1;
      if (depth === 0) { end = html.indexOf('>', m.index) + 1; break; }
    }
    assert.ok(end > i, 'desk-own の閉じタグがある');
    out.push([i, end]);
    i = html.indexOf(open, end);
  }
  return out;
}

// LINE・フォームへ飛ぶリンクのうち、desk-own の外にある物を返す。
function entryLinksOutsideDesk(html, prefixes) {
  const ranges = deskOwnRanges(html);
  const bad = [];
  for (const m of html.matchAll(/href="([^"]+)"/g)) {
    const url = m[1].replace(/&amp;/g, '&');
    if (!prefixes.some((p) => url.startsWith(p))) continue;
    if (!ranges.some(([a, b]) => m.index > a && m.index < b)) bad.push(url);
  }
  return bad;
}

test('LINE・フォームの入口は、地域を選んだ後に出る枠の中だけにある（直行するボタンが無い）', () => {
  const linePrefixes = ['https://line.me/', 'https://lin.ee/', 'line://', config.localDesk.url];
  let desks = 0;
  for (const f of htmlFiles(DIST)) {
    const html = read(f);
    const rel = path.relative(DIST, f);
    assert.deepEqual(entryLinksOutsideDesk(html, linePrefixes), [], `${rel}: 枠の外に LINE へのリンク`);
    desks += deskOwnRanges(html).length;
    const sticky = html.match(/<a class="sticky-line" href="([^"]+)"/);
    if (sticky) assert.ok(/#consult$/.test(sticky[1]), `${rel}: 追従ボタンは相談の枠へ移動するだけ`);
  }
  assert.equal(desks, 0, '既定では相談の枠を出さない');
  // フォームの URL が決まった時も同じ（フォームも LINE も枠の中だけ）。
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gdn-gate-'));
  try {
    const formUrl = 'https://form.example.test/contact';
    build({ siteUrl: '', distDir: tmp, config: { ...config, localDesk: { ...config.localDesk, enabled: true, formUrl } } });
    for (const f of htmlFiles(tmp)) {
      const html = read(f);
      assert.deepEqual(entryLinksOutsideDesk(html, [...linePrefixes, 'https://form.example.test/']), [], `${path.relative(tmp, f)}: 枠の外にフォームか LINE`);
      if (articles.some((article) => article.cluster.includes('害獣') && f === path.join(tmp, article.urlPath, 'index.html'))) {
        assert.doesNotMatch(html, /720lnuik|sticky-line" href|form\.example\.test/);
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  // 選ぶ前は枠を出さない作り（CSS）。JavaScript が無くても :checked で切り替わる。
  const css = read(path.join(DIST, 'assets', 'style.css'));
  assert.ok(css.includes('.desk-own,.desk-out{display:none}'), '選ぶ前は入口を出さない');
  assert.ok(css.includes('.local-desk:has(.rg-in[data-own="1"]:checked) .desk-own{display:block}'), '自社の対象を選ぶと入口が出る（JavaScript なし）');
  assert.ok(css.includes('.local-desk[data-sel=own] .desk-own'), '自社の対象を選ぶと入口が出る（JavaScript あり・古いブラウザ）');
});

test('広告枠は1案件を複数社と案内せず、地域条件のある広告は有効化されるまで出ない', () => {
  const comparison = { ...links, 'reform-ikkatsu': {
    label: '比較テスト', url: 'https://example.test/', compare: {
      rank: 1, name: '比較テスト', speed: 'Web', free: '要確認', warranty: '要確認', cta: '条件を見る',
    },
  } };
  assert.match(renderOutside('内装', comparison, config, 'sample'), /掲載先は1サービス/);
  assert.doesNotMatch(renderOutside('内装', comparison, config, 'sample'), /複数社/);
  assert.equal(renderOutside('内装', links, config, 'sample'), '');
  assert.equal(renderOutside('窓', links, config, 'sample'), '');
  assert.equal(renderLink('reform-ikkatsu', links, config), '');
  const targets = {
    'articles/mado-hibi-renraku-memo/': ['glass-110'],
    'articles/gaiju-shinnyuguchi-fuyu-tenken/': ['gaiju-kujo-gyosha', 'nezumi-kujo-gyosha'],
    'articles/kyutouki-fuyu-soudan-checklist/': ['kyutouki-koukan', 'sol-life'],
    'articles/mado-garasu-hibi-koukan/': ['glass-110'],
    'articles/daidokoro-nezumi-kujo-soudan/': ['gaiju-kujo-gyosha', 'nezumi-kujo-gyosha'],
    'articles/kyutouki-error-111-121-soudan/': ['kyutouki-koukan', 'sol-life'],
    'articles/gaiju-kujo-hiyou-souba/': ['gaiju-kujo-gyosha', 'nezumi-kujo-gyosha'],
    'articles/nezumi-tenjoura-oto/': ['gaiju-kujo-gyosha', 'nezumi-kujo-gyosha'],
    'articles/yaneura-ashioto-hakubishin/': ['gaiju-kujo-gyosha', 'nezumi-kujo-gyosha'],
    'articles/kyutouki-oyu-denai/': ['kyutouki-koukan', 'sol-life'],
    'articles/kyutouki-koukan-hiyou/': ['kyutouki-koukan', 'sol-life'],
    'articles/gaiheki-tosou-hiyou-30tsubo/': ['gaiheki-tosou-hikaku'],
    'cases/yane-tosou/': ['gaiheki-tosou-hikaku'],
    ...Object.fromEntries(TERMITE_ARTICLES.map((slug) => [`articles/${slug}/`, ['shiroari-110', 'az-support-shiroari']])),
    ...Object.fromEntries(REFORM_ARTICLES.map((slug) => [`articles/${slug}/`, ['reform-hikaku-pro']])),
    ...Object.fromEntries(GLASS_ARTICLES.map((slug) => [`articles/${slug}/`, ['glass-110']])),
    ...Object.fromEntries(TOKYO_AREA_PAGES.map((slug) => [`area/${slug}/`,
      ['water-emergency-center', 'kyutouki-koukan', 'gaiju-kujo-gyosha', 'nezumi-kujo-gyosha']])),
    ...Object.fromEntries(SAITAMA_AREA_PAGES.map((slug) => [`area/${slug}/`,
      ['water-emergency-center', 'gaiju-kujo-gyosha', 'nezumi-kujo-gyosha']])),
    'articles/toilet-tsumari-jibunde/': ['water-emergency-center'],
  };
  const approvedPrograms = {
    's00000015223006': '4BGCEZ+83QF76+39GM+ZQ80I',
    's00000022082001': '4BGCEZ+84BUSY+4QDW+5YRHE',
    's00000015892034': '4BGCEZ+71MOHE+3EMG+5MFT42',
    's00000027695001': '4BGCEZ+72TJOY+5XP2+5YRHE',
    's00000018795001': '4BGCEZ+75SPPU+410U+5YJRM',
    's00000015223003': '4BIPPZ+CR186Q+39GM+HV7V6',
    's00000015223039': '4BIPPZ+CRMNSI+39GM+6G7HCY',
    's00000019485001': '4BIQI9+BJKL0Y+46CI+60WN6',
    's00000015223017': '4BIQI9+9A075E+39GM+2T7WK2',
    's00000015306001': '4BIQI9+8BH22A+3A3O+60WN6',
  };
  const cityPlacements = {
    'water-emergency-center': 'city-water-cta', 'kyutouki-koukan': 'city-heater-cta',
    'gaiju-kujo-gyosha': 'city-pest-primary-cta', 'nezumi-kujo-gyosha': 'city-pest-comparison-cta',
  };
  const observedPrograms = new Set();
  const regional = Object.values(links).filter((entry) => entry.eligiblePrefectures?.length);
  const urls = [...read(path.join(DIST, 'sitemap.xml')).matchAll(/<loc>([^<]+)<\/loc>/g)];
  assert.equal(urls.length, 44);
  assert.equal(new Set(urls.map(([, url]) => url)).size, urls.length);
  for (const [, url] of urls) {
    const pathname = new URL(url).pathname.slice(1);
    const page = read(path.join(DIST, pathname, 'index.html'));
    const keys = targets[pathname] || [];
    const isToilet = pathname === 'articles/toilet-tsumari-jibunde/';
    const materialFor = (entry) => isToilet && entry.programId === 's00000015306001' ? entry.toiletAdHtml : entry.adHtml;
    const slug = pathname.split('/')[1];
    const city = pathname.startsWith('area/') && keys.length
      ? (TOKYO_AREA_PAGES.includes(slug) ? '東京都' : '埼玉県') : null;
    const templates = [...page.matchAll(/<template data-affiliate-prefectures="([^"]+)"([^>]*)>(.*?)<\/template>/g)];
    assert.equal(templates.length, keys.length, pathname);
    const a8Urls = [...page.matchAll(/(?:href|src)="(https?:\/\/[^"/]*\.a8\.net\/[^"]+)"/gi)].map(([, url]) => url);
    assert.deepEqual(a8Urls, keys.flatMap((key) =>
      [...materialFor(links[key]).matchAll(/(?:href|src)="([^"]+)"/g)].map(([, url]) => url)
    ), pathname);
    assert.doesNotMatch(page, /Re:est|reform-ikkatsu|s00000027321001|77L0J6\+5UT6\+5YJRM|出張費\s*無料/, pathname);
    if (!keys.length) assert.doesNotMatch(page, /class="pr-banner"|class="outside-compare"|data-ev="affiliate_click"/, pathname);
    const outsideTemplates = page.replaceAll(/<template[\s\S]*?<\/template>/g, '');
    for (const entry of regional) {
      assert.ok(!outsideTemplates.includes(entry.adHtml), pathname);
      if (entry.reserveAdHtml) assert.ok(!page.includes(entry.reserveAdHtml), pathname);
      assert.equal(page.includes(materialFor(entry)), keys.some((key) => links[key] === entry), pathname);
    }
    keys.forEach((key, index) => {
      const entry = links[key];
      assert.equal(entry.approved, true, key);
      const [, regions, attributes, contents] = templates[index];
      assert.deepEqual(regions.split(' '), city ? [city] : entry.eligiblePrefectures);
      assert.equal(attributes.includes('data-affiliate-exclude-islands'), Boolean(entry.excludeIslands));
      assert.ok(contents.includes(materialFor(entry)), pathname);
      const articleId = pathname.split('/')[1];
      const placement = city ? cityPlacements[key] : isToilet ? 'toilet-clog-cta'
        : entry.placementId || (key === 'nezumi-kujo-gyosha' ? 'regional-comparison-cta' : 'regional-cta');
      const material = isToilet ? '4BIQI9+8BH22A+3A3O+60OXE' : approvedPrograms[entry.programId];
      assert.ok(material && contents.includes(`a8mat=${material}"`), pathname);
      observedPrograms.add(entry.programId);
      assert.ok(contents.includes(`data-article-id="${articleId}" data-program-id="${entry.programId}" data-placement-id="${placement}"`));
    });
    assert.doesNotMatch(page, /75SPPU\+410U\+60OXE/);
  }

  assert.deepEqual(observedPrograms, new Set(Object.keys(approvedPrograms)));
  assert.equal(Object.keys(targets).length, 36);

  const originalAd = '<a href="https://px.a8.net/svt/ejp?a8mat=TEST" rel="nofollow">広告テキスト</a>\n<img src="https://www12.a8.net/0.gif?a8mat=TEST" width="1" height="1" alt="">';
  const seed = {
    ...links,
    'kyutouki-koukan': {
      ...links['kyutouki-koukan'],
      adHtml: originalAd,
      eligiblePrefectures: ['東京都', '神奈川県'],
    },
  };
  const html = renderOutside('水回り', seed, config, 'kyutouki-oyu-denai');
  assert.match(html, /<option value="東京都">東京都<\/option>/);
  assert.match(html, /<option value="神奈川県">神奈川県<\/option>/);
  assert.doesNotMatch(html, /埼玉県/);
  assert.doesNotMatch(html.replaceAll(/<template[\s\S]*?<\/template>/g, ''), /px\.a8\.net|\.gif/);
  assert.match(html, /data-program-id="s00000015892034" data-placement-id="regional-cta"/);
  assert.doesNotMatch(renderOutside('水回り', seed, config, 'toilet-tsumari-jibunde'), /a8mat=TEST/);
  assert.equal(renderLink('kyutouki-koukan', seed, config, 'sample'), '');
  assert.ok(html.includes(originalAd), '提供された広告HTMLをそのまま出す');
  seed['kyutouki-koukan'].adHtml = originalAd.replace('0.gif?a8mat=TEST', '0.gif?a8mat=OTHER');
  assert.throws(() => renderOutside('水回り', seed, config, 'kyutouki-oyu-denai'), /A8通常広告用HTML/);
});

test('シロアリ3記事は一覧・正規URL・内部リンクに出し、未承認広告を出さない', () => {
  const sitemap = read(path.join(DIST, 'sitemap.xml'));
  const index = read(path.join(DIST, 'index.html'));
  const graphs = [
    ['shiroari-yukashita-tenken'],
    ['ie-haneari-shiroari-tenken', 'shiroari-kujo-hiyou-mitsumori'],
    ['shiroari-yukashita-tenken', 'shiroari-kujo-hiyou-mitsumori'],
  ];
  TERMITE_ARTICLES.forEach((slug, n) => {
    const page = read(path.join(DIST, 'articles', slug, 'index.html'));
    const url = config.siteUrl + 'articles/' + slug + '/';
    assert.ok(index.includes(`href="${url}"`), slug);
    assert.ok(sitemap.includes(`<loc>${url}</loc>`), slug);
    assert.ok(page.includes(`<link rel="canonical" href="${url}">`), slug);
    assert.doesNotMatch(page, /noindex|class="local-desk"|class="sticky-line"|class="trust-box"|準備中|line\.me|tachikawa-yukashita|最安|No\.1|上場/);
    for (const next of graphs[n]) assert.ok(page.includes(`href="${config.siteUrl}articles/${next}/"`), slug);
    const faq = jsonLdBlocks(page).find((block) => block['@type'] === 'FAQPage');
    assert.equal(faq.mainEntity.length, 3);
  });
});

test('シロアリの正式広告・地域・承認がそろった時だけ広告枠とページ冒頭の広告表記が出る', () => {
  const adHtml = '<a href="https://px.a8.net/svt/ejp?a8mat=TERMITE-TEST" rel="nofollow">広告テスト</a> <img src="https://www10.a8.net/0.gif?a8mat=TERMITE-TEST" width="1" height="1" alt="">';
  const keys = ['shiroari-110', 'az-support-shiroari', 'cats-shiroari'];
  for (const key of keys) {
    const base = { ...links[key], approved: false, adHtml, eligiblePrefectures: ['東京都'] };
    const disabled = Object.fromEntries(keys.map((slug) => [slug, { ...links[slug], approved: false }]));
    for (const slug of TERMITE_ARTICLES) {
      const article = articles.find((a) => a.slug === slug);
      const page = (entry) => buildArticlePage(article, {
        config, siteUrl: config.siteUrl, links: { ...links, ...disabled, [key]: entry },
      }).html;
      for (const entry of [base, { ...base, approved: true, adHtml: '' }, { ...base, approved: true, eligiblePrefectures: [] }]) {
        assert.doesNotMatch(page(entry), /class="pr-banner"|data-affiliate-region>|TERMITE-TEST/);
      }
      const approved = page({ ...base, approved: true });
      assert.match(approved, /<body>\s*<p class="pr-banner">広告（アフィリエイト広告を利用しています）<\/p>/);
      assert.ok(approved.includes(adHtml));
      assert.match(approved, /<option value="東京都">東京都<\/option>/);
      assert.doesNotMatch(approved, /<option value="神奈川県">/);
      assert.ok(approved.includes(`data-article-id="${slug}" data-program-id="${base.programId}" data-placement-id="${base.placementId}"`));
    }
  }
});

test('浴室土台と窓結露の記事では Re:est と旧比較枠を出さない', () => {
  for (const slug of ['unitbath-dodai-tashikameru', 'ketsuro-taisaku-no-dougu']) {
    const page = read(path.join(DIST, 'articles', slug, 'index.html'));
    assert.doesNotMatch(page, /Re:est|reform-ikkatsu|77L0J6\+5UT6\+5YJRM|出張費\s*無料|id="compare"/, slug);
  }
  const bath = read(path.join(DIST, 'articles', 'unitbath-dodai-tashikameru', 'index.html'));
  assert.ok(bath.includes(`href="${config.siteUrl}articles/shiroari-yukashita-tenken/"`));
  assert.doesNotMatch(bath, /tachikawa-yukashita|立川市の施工事例/);
});

test('ヌリカエの2ページでは、広告枠内で申込後の電話と施工会社紹介の流れを案内する', () => {
  for (const url of ['articles/gaiheki-tosou-hiyou-30tsubo', 'cases/yane-tosou']) {
    const page = read(path.join(DIST, url, 'index.html'));
    const program = page.match(/data-program-id="s00000018795001"[^>]*>([\s\S]*?)<\/section>/)?.[1] ?? '';
    assert.match(program, /申込後、専門アドバイザーから電話.*条件に合う施工会社が見つかった場合に紹介/, url);
    assert.doesNotMatch(page, /火災保険|電話連絡なし|電話なし|WEBだけで診断|AIで算出|半額/iu, url);
  }
  const estimate = read(path.join(DIST, 'articles', 'gaiheki-tosou-hiyou-30tsubo', 'index.html'));
  assert.match(estimate, /80万〜120万円で、中央値は100万円/);
  assert.doesNotMatch(estimate, /50万円.{0,30}値引き/);
});

test('GA4 の計測IDは任意で、広告クリックは遷移を止めず1回だけ送る', () => {
  const page = { kind: 'page', title: 'Test', description: 'Test', updated: '2026-12-11', bodyHtml: '', jsonLd: [] };
  const siteUrl = 'https://example.test/';
  assert.doesNotMatch(renderLayout({ page, siteUrl, config: { ...config, ga4MeasurementId: '' } }), /googletagmanager/);
  for (const file of htmlFiles(DIST)) {
    const output = read(file);
    assert.equal((output.match(/googletagmanager\.com\/gtag\/js/g) || []).length, config.ga4MeasurementId ? 1 : 0);
    if (config.ga4MeasurementId) assert.ok(output.includes(`gtag('config','${config.ga4MeasurementId}')`));
  }
  const html = renderLayout({ page, siteUrl, config: { ...config, ga4MeasurementId: 'G-TEST123' } });
  assert.equal((html.match(/googletagmanager\.com\/gtag\/js/g) || []).length, 1);
  assert.throws(() => renderLayout({ page, siteUrl, config: { ...config, ga4MeasurementId: "G-';" } }), /GA4/);

  const attributes = new Set();
  const listeners = new Map();
  const events = [];
  const document = {
    documentElement: { hasAttribute: (key) => attributes.has(key), setAttribute: (key) => attributes.add(key) },
    querySelectorAll: () => [], querySelector: () => null, getElementById: () => null,
    addEventListener: (name, listener) => {
      assert.ok(!listeners.has(name) || name === 'change', `duplicate ${name}`);
      listeners.set(name, listener);
    },
  };
  const script = PAGE_SCRIPT.replace(/^<script>|<\/script>$/g, '');
  const context = { document, gtag: (...args) => events.push(args) };
  vm.runInNewContext(script, context);
  vm.runInNewContext(script, context);
  const dataset = { articleId: 'article', programId: 'program', placementId: 'regional-cta' };
  const click = {
    button: 0, type: 'click', target: { closest: () => ({ closest: () => ({ dataset, getAttribute: () => 'affiliate_click' }) }) },
    preventDefault: () => assert.fail('navigation prevented'),
  };
  listeners.get('click')(click);
  listeners.get('auxclick')({ ...click, button: 0, type: 'auxclick' });
  assert.equal(events.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(events[0])), ['event', 'affiliate_click', {
    article_id: 'article', program_id: 'program', placement_id: 'regional-cta',
  }]);
  listeners.get('auxclick')({ ...click, button: 1, type: 'auxclick' });
  assert.equal(events.length, 2);
});

test('シロアリ110番は3記事に正式素材を出し、クリックごとに記事・案件・掲載位置を各1回送る', () => {
  const adHtml = '<a href="https://px.a8.net/svt/ejp?a8mat=4BIPPZ+CR186Q+39GM+HV7V6" rel="nofollow">【シロアリ110番】</a> <img border="0" width="1" height="1" src="https://www15.a8.net/0.gif?a8mat=4BIPPZ+CR186Q+39GM+HV7V6" alt="">';
  const prefectures = links['shiroari-110'].eligiblePrefectures;
  assert.equal(prefectures.length, 47);
  assert.equal(prefectures[0], '北海道');
  assert.equal(prefectures.at(-1), '沖縄県');
  assert.equal(links['shiroari-110'].approved, true);
  for (const slug of TERMITE_ARTICLES) {
    const page = read(path.join(DIST, 'articles', slug, 'index.html'));
    const options = [...page.matchAll(/<option value="([^"]+)">/g)].map(([, value]) => value);
    assert.deepEqual(options, prefectures, slug);
    const [, articleId, programId, placementId] = page.match(/<section data-affiliate-link data-ev="affiliate_click" data-article-id="([^"]+)" data-program-id="([^"]+)" data-placement-id="([^"]+)"/);
    assert.ok(page.includes(adHtml), slug);
    assert.match(page, /加盟店紹介サービス.*24時間365日.*離島.*見積書の内訳と追加費用/, slug);

    const listeners = new Map();
    const events = [];
    const document = {
      documentElement: { hasAttribute: () => false, setAttribute() {} },
      querySelectorAll: () => [], querySelector: () => null, getElementById: () => null,
      addEventListener: (name, listener) => listeners.set(name, listener),
    };
    vm.runInNewContext(PAGE_SCRIPT.replace(/^<script>|<\/script>$/g, ''), { document, gtag: (...args) => events.push(args) });
    const wrapper = { dataset: { articleId, programId, placementId }, getAttribute: () => 'affiliate_click' };
    const link = { closest: () => wrapper };
    const click = {
      type: 'click', button: 0, target: { closest: () => link },
      preventDefault: () => assert.fail('navigation prevented'),
    };
    listeners.get('click')(click);
    listeners.get('auxclick')({ ...click, type: 'auxclick' });
    assert.deepEqual(JSON.parse(JSON.stringify(events)), [['event', 'affiliate_click', {
      article_id: slug, program_id: 's00000015223003', placement_id: 'termite-shiroari-110-cta',
    }]]);
  }
});

test('地域窓口を先に掲載し、水道・給湯器・害獣の広告はそれぞれの段落に限定する', () => {
  for (const slug of [...TOKYO_AREA_PAGES, ...SAITAMA_AREA_PAGES]) {
    const page = read(path.join(DIST, 'area', slug, 'index.html'));
    const waterHeading = page.indexOf('<h2>水漏れ・水道の故障</h2>');
    const heaterHeading = page.indexOf('<h2>給湯器');
    const pestHeading = page.indexOf('<h2>天井裏の物音・害獣</h2>');
    const water = page.slice(waterHeading, heaterHeading);
    const heater = page.slice(heaterHeading, pestHeading);
    const pest = page.slice(pestHeading);
    assert.match(water, /(?:道局|指定|水道部)[\s\S]*data-program-id="s00000015306001"/, slug);
    if (TOKYO_AREA_PAGES.includes(slug)) {
      assert.match(heater, /data-affiliate-exclude-islands[\s\S]*data-program-id="s00000015892034"/, slug);
    } else {
      assert.doesNotMatch(heater, /data-affiliate-region|data-affiliate-slot|準備中/, slug);
    }
    assert.match(pest, /専門|業者|ペストコントロール/, slug);
    assert.match(pest, /data-program-id="s00000015223006"[\s\S]*data-affiliate-exclude-islands[\s\S]*data-program-id="s00000022082001"/, slug);
  }
});

test('Phase 4 の正式素材・対象地域・離島条件が原典と一致する', () => {
  const ad = (code, pixel, label) => `<a href="https://px.a8.net/svt/ejp?a8mat=${code}" rel="nofollow">${label}</a> <img border="0" width="1" height="1" src="https://www${pixel}.a8.net/0.gif?a8mat=${code}" alt="">`;
  const reform = links['reform-hikaku-pro'];
  const glass = links['glass-110'];
  const water = links['water-emergency-center'];
  const az = links['az-support-shiroari'];
  const nationwide = links['shiroari-110'].eligiblePrefectures;
  assert.ok([reform, glass, water, az].every((program) => program.approved === true));
  assert.equal(reform.adHtml, ad('4BIQI9+BJKL0Y+46CI+60WN6', 19, '日本全国で実績多数｜リフォーム比較プロ'));
  assert.equal(reform.reserveAdHtml, ad('4BIQI9+BJKL0Y+46CI+60OXE', 18, 'リフォーム比較プロで見積もり比較'));
  assert.equal(glass.adHtml, ad('4BIQI9+9A075E+39GM+2T7WK2', 10, 'ガラス110番'));
  assert.deepEqual(reform.eligiblePrefectures, nationwide);
  assert.deepEqual(glass.eligiblePrefectures, nationwide);
  assert.equal(water.adHtml, ad('4BIQI9+8BH22A+3A3O+60WN6', 12, '水回りのトラブルにお悩みの方は、水道救急センターにおまかせ！'));
  assert.equal(water.toiletAdHtml, ad('4BIQI9+8BH22A+3A3O+60OXE', 16, 'トイレのつまりにお悩みの方は、水道救急センターにおまかせ！'));
  assert.deepEqual(water.eligiblePrefectures, ['宮城県', '福島県', '茨城県', '埼玉県', '千葉県', '東京都', '神奈川県', '大阪府']);
  assert.equal(az.adHtml, ad('4BIPPZ+CRMNSI+39GM+6G7HCY', 11, '【アズサポート】'));
  assert.equal(az.eligiblePrefectures.length, 42);
  assert.deepEqual(nationwide.filter((area) => !az.eligiblePrefectures.includes(area)), ['北海道', '青森県', '岩手県', '秋田県', '沖縄県']);
  assert.equal(az.excludeIslands, true);
});

test('広告のある全36ページで計測3属性を使い1クリック1イベントを送る', () => {
  const pages = htmlFiles(DIST).map((file) => read(file)).filter((page) => page.includes('<section data-affiliate-link '));
  assert.equal(pages.length, 36);
  for (const page of pages) {
    const canonical = page.match(/<link rel="canonical" href="([^"]+)"/)[1];
    const slug = new URL(canonical).pathname.split('/')[2];
    const cards = [...page.matchAll(/<section data-affiliate-link data-ev="affiliate_click" data-article-id="([^"]+)" data-program-id="([^"]+)" data-placement-id="([^"]+)"/g)];
    assert.ok(cards.length, slug);
    const listeners = new Map();
    const events = [];
    const document = {
      documentElement: { hasAttribute: () => false, setAttribute() {} },
      querySelectorAll: () => [], querySelector: () => null, getElementById: () => null,
      addEventListener: (name, listener) => listeners.set(name, listener),
    };
    vm.runInNewContext(PAGE_SCRIPT.replace(/^<script>|<\/script>$/g, ''), { document, gtag: (...args) => events.push(args) });
    for (const [, articleId, programId, placementId] of cards) {
      const wrapper = { dataset: { articleId, programId, placementId }, getAttribute: () => 'affiliate_click' };
      const link = { closest: () => wrapper };
      listeners.get('click')({ type: 'click', button: 0, target: { closest: () => link },
        preventDefault: () => assert.fail('navigation prevented') });
    }
    assert.deepEqual(JSON.parse(JSON.stringify(events)), cards.map(([, , programId, placementId]) =>
      ['event', 'affiliate_click', { article_id: slug, program_id: programId, placement_id: placementId }]));
  }
});

test('冬の記事はトップとサイトマップに載り、記事・地域窓口と相互にリンクする', () => {
  const pairs = {
    'mado-hibi-renraku-memo': ['articles/mado-garasu-hibi-koukan/', 'articles/fuyu-no-madomawari-tenken/', 'area/saitama-seibu/'],
    'gaiju-shinnyuguchi-fuyu-tenken': ['articles/nezumi-tenjoura-oto/', 'articles/gaiju-kujo-hiyou-souba/', 'area/ome/', 'area/tokorozawa/'],
    'kyutouki-fuyu-soudan-checklist': ['articles/kyutouki-oyu-denai/', 'articles/kyutouki-koukan-hiyou/',
      'articles/kyutouki-error-111-121-soudan/', 'area/ome/', 'area/higashiyamato/'],
    'mado-garasu-hibi-koukan': ['articles/fuyu-no-madomawari-tenken/', 'articles/mado-you-film/'],
    'daidokoro-nezumi-kujo-soudan': ['articles/nezumi-tenjoura-oto/', 'articles/gaiju-kujo-hiyou-souba/',
      ...[...TOKYO_AREA_PAGES, ...SAITAMA_AREA_PAGES].map((slug) => `area/${slug}/#indoor-rat-help`)],
    'kyutouki-error-111-121-soudan': ['articles/kyutouki-oyu-denai/', 'articles/kyutouki-koukan-hiyou/',
      ...TOKYO_AREA_PAGES.map((slug) => `area/${slug}/#heater-error-help`)],
  };
  const sitemap = read(path.join(DIST, 'sitemap.xml'));
  const home = read(path.join(DIST, 'index.html'));
  for (const [slug, references] of Object.entries(pairs)) {
    const route = `articles/${slug}/`;
    const page = read(path.join(DIST, route, 'index.html'));
    const url = config.siteUrl + route;
    assert.ok(home.includes(`href="${url}"`), slug);
    assert.ok(sitemap.includes(`<loc>${url}</loc>`), slug);
    assert.ok(page.includes(`<link rel="canonical" href="${url}">`), slug);
    for (const reference of references) {
      const [pathname, fragment] = reference.split('#');
      const related = read(path.join(DIST, pathname, 'index.html'));
      assert.ok(page.includes(`href="${config.siteUrl + reference}"`), reference);
      assert.ok(related.includes(`href="${url}"`), reference);
      if (fragment) assert.ok(related.includes(`id="${fragment}"`), reference);
    }
  }
});

test('冬の給湯器記事は公的な緊急連絡・保証案内を先に表示し、案件は承認・地域条件を守る', () => {
  const slug = 'kyutouki-error-111-121-soudan';
  const page = read(path.join(DIST, 'articles', slug, 'index.html'));
  const adPosition = page.indexOf('<aside class="outside-compare" data-affiliate-region>');
  for (const text of ['契約ガス会社のガス漏れ緊急窓口', '賃貸は管理会社か貸主、保証期間内は保証書']) {
    assert.ok(page.indexOf(text) >= 0 && page.indexOf(text) < adPosition);
  }
  assert.deepEqual(links['kyutouki-koukan'].eligiblePrefectures, ['東京都', '神奈川県']);
  assert.equal(links['kyutouki-koukan'].excludeIslands, true);
  assert.deepEqual(links['sol-life'].eligiblePrefectures, ['大阪府', '兵庫県', '京都府', '奈良県', '滋賀県', '和歌山県']);
  const disabled = {
    ...links, 'kyutouki-koukan': { ...links['kyutouki-koukan'], approved: false },
    'sol-life': { ...links['sol-life'], approved: undefined },
  };
  assert.equal(renderOutside('水回り', disabled, config, slug), '');
});

test('追加した冬の記事では民間広告より先に安全・公的窓口を案内する', () => {
  const priorities = {
    'mado-hibi-renraku-memo': ['管理会社・貸主へ連絡', '費用負担'],
    'gaiju-shinnyuguchi-fuyu-tenken': ['市町村の環境・衛生窓口', '追加費用', '保証'],
    'kyutouki-fuyu-soudan-checklist': ['契約ガス事業者のガス漏れ緊急窓口', '保証書にあるメーカー・販売店'],
  };
  for (const [slug, terms] of Object.entries(priorities)) {
    const page = read(path.join(DIST, 'articles', slug, 'index.html'));
    const ad = page.indexOf('data-affiliate-region>');
    for (const term of terms) assert.ok(page.indexOf(term) >= 0 && page.indexOf(term) < ad, slug + ' ' + term);
  }
});

test('関東の害獣広告は比較枠を出し入れしても主枠を維持し、2社のクリックを別々に計測する', () => {
  const listeners = new Map();
  const events = [];
  const page = read(path.join(DIST, 'articles', 'nezumi-tenjoura-oto', 'index.html'));
  const templates = [...page.matchAll(/<template data-affiliate-prefectures="([^"]+)"([^>]*)><section[^>]*data-article-id="([^"]+)" data-program-id="([^"]+)" data-placement-id="([^"]+)"/g)]
    .map(([, regions, attributes, articleId, programId, placementId]) => ({
      dataset: { affiliatePrefectures: regions },
      hasAttribute: (name) => attributes.includes(name),
      nextElementSibling: {
        firstElementChild: null,
        append(node) { this.firstElementChild = node; },
        replaceChildren() { this.firstElementChild = null; },
      },
      content: { cloneNode: () => ({
        dataset: { articleId, programId, placementId },
        getAttribute: () => 'affiliate_click',
      }) },
    }));
  assert.equal(templates.length, 2);
  const islandCheck = { hidden: true };
  const select = { value: '東京都' };
  const checkbox = { checked: false };
  const section = {
    querySelector: (selector) => selector === '[data-affiliate-prefecture]' ? select : checkbox,
    querySelectorAll: () => templates,
  };
  select.matches = checkbox.matches = () => true;
  select.closest = () => section;
  checkbox.closest = (selector) => selector === '[data-affiliate-region]' ? section : islandCheck;
  const document = {
    documentElement: { hasAttribute: () => false, setAttribute() {} },
    querySelectorAll: () => [], querySelector: () => null, getElementById: () => null,
    addEventListener: (name, listener) => listeners.set(name, listener),
  };
  vm.runInNewContext(PAGE_SCRIPT.replace(/^<script>|<\/script>$/g, ''), { document, gtag: (...args) => events.push(args) });
  const change = listeners.get('change');
  change({ target: select });
  const primary = templates[0].nextElementSibling.firstElementChild;
  assert.ok(primary);
  assert.equal(templates[1].nextElementSibling.firstElementChild, null);
  assert.equal(islandCheck.hidden, false);
  checkbox.checked = true;
  change({ target: checkbox });
  assert.equal(templates[0].nextElementSibling.firstElementChild, primary);
  const comparison = templates[1].nextElementSibling.firstElementChild;
  assert.ok(comparison);
  for (const card of [primary, comparison]) {
    listeners.get('click')({ type: 'click', button: 0, target: { closest: () => ({ closest: () => card }) } });
  }
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [
    ['event', 'affiliate_click', { article_id: 'nezumi-tenjoura-oto', program_id: 's00000015223006', placement_id: 'regional-cta' }],
    ['event', 'affiliate_click', { article_id: 'nezumi-tenjoura-oto', program_id: 's00000022082001', placement_id: 'regional-comparison-cta' }],
  ]);
  checkbox.checked = false;
  change({ target: checkbox });
  assert.equal(templates[0].nextElementSibling.firstElementChild, primary);
  assert.equal(templates[1].nextElementSibling.firstElementChild, null);
  for (const prefecture of ['鳥取県', '愛媛県', '香川県', '北海道']) {
    select.value = prefecture;
    change({ target: select });
    assert.ok(templates[0].nextElementSibling.firstElementChild);
    assert.equal(templates[1].nextElementSibling.firstElementChild, null);
    assert.equal(islandCheck.hidden, true);
  }
  select.value = '';
  change({ target: select });
  assert.ok(templates.every((template) => !template.nextElementSibling.firstElementChild));
});

test('正規のURLは設定の1か所（siteUrl）で決まり、環境変数で上書きできる', () => {
  assert.ok(config.siteUrl, 'site.config.json に siteUrl がある');
  assert.equal(resolveSiteUrl(config, ''), config.siteUrl.endsWith('/') ? config.siteUrl : config.siteUrl + '/');
  assert.equal(resolveSiteUrl({ ...config, siteUrl: 'https://note.example.test' }, ''), 'https://note.example.test/');
  assert.equal(resolveSiteUrl(config, 'https://other.example.test/'), 'https://other.example.test/');
});

test('下書きは本番の組み立てに出ず、PREVIEW では noindex と下書きの印つきで出る', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gdn-pv-'));
  try {
    const r = build({ distDir: tmp, preview: true });
    const drafts = r.articles.filter((a) => a.draft);
    for (const a of drafts) {
      assert.ok(!fs.existsSync(path.join(DIST, 'articles', a.slug)), `${a.slug}: 本番に出ていない`);
      const html = read(path.join(tmp, 'articles', a.slug, 'index.html'));
      assert.ok(html.includes('<meta name="robots" content="noindex">') && html.includes('class="draft-banner"'), `${a.slug}: 下書きの印`);
    }
    const sitemap = read(path.join(DIST, 'sitemap.xml'));
    for (const a of drafts) assert.ok(!sitemap.includes(`/articles/${a.slug}/`), `${a.slug}: sitemap に無い`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('下書きの記事も、公開の条件（二択の型・FAQ 3問・本文の長さ）を満たす', () => {
  const all = loadArticles(PATHS.articles, { includeDrafts: true }).filter((a) => a.draft);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gdn-pv2-'));
  try {
    build({ distDir: tmp, preview: true });
    for (const a of all) {
      const html = read(path.join(tmp, 'articles', a.slug, 'index.html'));
      const m = html.match(/<article>([\s\S]*?)<\/article>/);
      const body = m[1].replace(/<p class="meta">[\s\S]*?<\/p>/, '').replace(/<aside[\s\S]*?<\/aside>/g, '');
      const n = countChars(stripTags(body));
      assert.ok(n >= CHAR_MIN && n <= CHAR_MAX, `${a.slug}: ${n} 文字`);
      for (const h of REQUIRED_HEADINGS) assert.ok(html.includes(`<h2>${h}</h2>`), `${a.slug}: ${h}`);
      assert.ok(!/\[\[[^\]]*\]\]/.test(html), `${a.slug}: 札が残っていない`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
