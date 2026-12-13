# 住まいの修理ノート — サイトの箱

「自分でやるなら、この道具／頼むなら、ここ」の二択で書くノートの、静的サイトです。
Markdown の原稿を `dist/` の HTML にします。お金のかかる物は使いません。

- 著者：現場のプロ編集部（配管・内装・害獣駆除の現場で働く人たち）
- 書き方の決まり：編集部のページ（`src/content/pages/about.md`）の「書き方の決まり」と、下の「記事の足し方」
- 置き場：Cloudflare Pages と GitHub Pages（下の「公開のしくみ」を見てください）

## 動かし方

Node 22 以上が要ります。

```sh
cd media/sumai-shuri-note
npm ci          # 必要な物を入れる（marked と gray-matter の2つだけ）
npm test        # 検査（ビルドも含む）
npm run build   # dist/ を作る
```

手元で見る時は、サイトの URL を localhost にしてビルドし直します。

```sh
SITE_URL=http://localhost:8787/ npm run build
npm run serve   # http://localhost:8787/
```

`SITE_URL` を付けない時は、`site.config.json` の `siteUrl` になります（正規の URL はこの1か所で決めます）。
ページの中のリンク・canonical・sitemap はこの URL で書き出します。
配備の組み立て（GitHub Actions・Cloudflare Pages）で `SITE_URL` が `siteUrl` と違う時は、ビルドが止まります。

## フォルダ

```
build.mjs                 ビルド（原稿 → dist/）
test.mjs                  検査（npm test）
serve.mjs                 手元で見るためのサーバー
site.config.json          サイト名・著者・広告表記・価格の注意書き・計測の設定
links.json                記事の中の商品・業者リンクの札（下を見る）
lib/forbidden.mjs         出してはならない語（伏せ字で持つ）
src/assets/style.css      見た目（12KB 以下・外部の物を読まない）
drafts/                   公開を決める前の施工事例の写真（リポジトリに入れない・.gitignore）
src/content/articles/     記事（1本 = 1ファイル）
src/content/pages/        固定ページ（index.md = トップ、about.md = 編集部、404.md）
dist/                     ビルドの出力（リポジトリに入れない）
```

## 記事の足し方

`src/content/articles/` に `英小文字-と-ハイフン.md` を1つ作ります。ファイル名がそのまま URL（`/articles/ファイル名/`）になります。

```markdown
---
title: 記事の題（H1 になる）
description: 検索結果と一覧に出る1〜2文
date: 2026-11-01          # 公開日
updated: 2026-11-01       # 最終更新日（直した時に変える。無ければ date と同じ）
cluster: 窓と断熱          # 記事のまとまりの名前（比較表の出し分けに使う）
keywords:                 # 狙う検索語
  - 内窓 diy
faq:                      # 3問ちょうど。ページにも出て、FAQPage の構造化データにもなる
  - q: 質問
    a: 答え
  - q: 質問
    a: 答え
  - q: 質問
    a: 答え
draft: false              # true にすると出さない（省略可）
---

最初の見出しの前に書いた文が、リード（導入）になります。

## 自分でやるなら、この道具

- [[link:uchimado-kit]]：道具の説明。
- [[link:convex]]：道具の説明。

手順の要点を番号で書きます。

## 頼むなら、ここ

業者に頼んだ方がよい場合と、頼み方。最後に紹介先の札を置きます。

頼み先：[[link:mado-reform-gyosha]]

## 現場の一言

現場で働く人が実際に見てきた事を、短く、事実だけ。
```

決まり:

- 見出しは `## 自分でやるなら、この道具` → `## 頼むなら、ここ` → `## 現場の一言` の3つが、この順で必ず要ります。無い・順が違う・`#`（H1）を本文に書く、のどれかがあるとビルドが止まります。
- 「価格は記事作成時点のものです」の注意書きは、ビルドが全記事に自動で入れます。本文に価格を書く時は「目安」「記事作成時点」と添えて、断定しません。
- FAQ は3問ちょうど。2問でも4問でもビルドが止まります。
- 分からない事は「（要確認）」と書きます。会社名は書きません（下の「出してはならない語」）。
- 長さは本文 1,200〜2,000 文字（検査で見ます）。

### 札（本文に書ける印）

| 札 | 何になるか |
|---|---|
| `[[link:札の名前]]` | `links.json` のリンク。URL が空なら「道具の名前（リンク準備中）」の文字 |
| `[[photo:説明]]` | 写真の枠（準備中）。検収で写真を選ぶ場所の目印 |
| `[[photo:説明\|assets/img/x.jpg]]` | `src/assets/img/x.jpg` の写真。説明は alt と添え書きになる |
| `[[site:articles/xxx/]]` | サイト内のリンク先。`[文]([[site:articles/xxx/]])` のように書く |

## links.json の仕組み

記事には商品や業者の URL を直接書きません。`links.json` の札を書き、URL は `links.json` に1か所で持ちます。
提携が通る前でも記事を出せて、通ったら `links.json` を直すだけで全記事のリンクが変わります。

```json
{
  "uchimado-kit": {
    "label": "内窓キット（樹脂フレームと中空ポリカ板のセット）",
    "kind": "物販",
    "url": "",
    "note": "ASP の提携が通ったら、計測つきリンクを url に入れる"
  }
}
```

- `label`：本文に出る文字。
- `kind`：`物販` か `業者紹介`。
- `url`：空なら「（リンク準備中）」の文字になり、リンクにはなりません。入れると `rel="sponsored nofollow noopener"` の広告リンクになります。
- `note`：メモ。ページには出ません。
- 札の名前は英小文字・数字・ハイフンだけ。記事に書いた札が `links.json` に無いと、ビルドが止まります。

## 全ページに自動で入る物

- 最上部の「本ページにはプロモーション（広告）が含まれています」
- 著者欄（編集部ページへのリンク）と最終更新日
- FAQ（3問）と、その構造化データ（FAQPage）。記事には Article とパンくずの構造化データも
- canonical、OGP、RSS（`feed.xml`）、`sitemap.xml`、`robots.txt`、`404.html`

## 名前を書いてよい所

運営会社の名前は、運営者情報（編集部ページ・脚の一行）と、個人情報と外部送信のページに書きます。
相談の窓口の名前は、相談の案内に書きます。記事の本文など、それ以外の所には書きません。
語は `lib/forbidden.mjs` に伏せ字（base64）で持ち、ビルドと検査の両方で見ます（全角・中点・ひらがなの書き方も見ます）。
決まった所の外で見つかるとビルドが止まり、ページは作られません。
名前を書いてよい印（`name-ok`）はビルドだけが付けます。原稿に手で書くとビルドが止まります。
自分の置き場・相談フォーム・LINE の URL のホスト名は、名前を含んでいても通します。

## 計測（任意）

`site.config.json` の2つは、空なら何も出しません。

- `searchConsoleVerification`：Search Console の HTML タグ方式の値。
- `ga4MeasurementId`：GA4 の測定 ID（`G-` で始まる物）。入れると gtag の読み込みが全ページに入ります。

案件別の広告クリックは `affiliate_click` で送り、`article_id`、`program_id`、`placement_id` が入ります。測定IDが空欄ならGoogleタグを出しません。

地域別広告は、`links.json` にA8の通常広告用HTMLを `adHtml`、対象都道府県を `eligiblePrefectures` として登録します。HTMLは改変せず、広告表示と計測属性は外側に置きます。予備素材は `reserveAdHtml` に保管します。

- 害獣の対象3記事では害獣駆除110番を先に表示し、指定21都府県と非離島の確認がそろった場合だけハウスプロテクトを比較2枠目に表示します。
- 給湯器の対象2記事では東京・神奈川の非離島確認後にお湯が出ない.comを、関西6府県の選択後に交換専門のソルライフを表示します。
- ヌリカエは外壁塗装の解説記事と屋根の塗り替え事例だけに掲載します。

P0確認中は `localDesk.enabled` と `localDesk.showUnverifiedExamples` がともに `false` です。害獣記事の自社相談はこの設定にかかわらず出しません。

## 公開のしくみ

`main` に入ると、検査 → ビルド → 公開が動きます。`main` へ入れるのは、代表の承認の後です。

## 置き場の URL を変える時

1. `site.config.json` の `siteUrl` を新しい URL にする（ここ1か所）。
2. 配備の設定（Cloudflare Pages の環境変数など）に `SITE_URL` が残っていれば、消すか同じ値にする。違う値のままだとビルドが止まります。
3. 古い URL から新しい URL への転送と、検索エンジンへの届け出（アドレスの変更）を合わせて行う。

## 施工事例を公開する時

1. 原稿（`src/content/cases/`）の `checks`（確認待ちの項目）を、施工した人に確かめて原稿に反映し、`checks` を消す。
2. 使う写真を `drafts/assets/cases/` から `src/assets/cases/` へ移す。
3. `ready: true` にする。確認待ちが残っている時や、写真が `src/assets/` に無い時は、ビルドが止まります。
