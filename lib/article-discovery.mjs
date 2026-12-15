const topics = [
  ['heater', 'お湯・給湯器', 'お湯が出ない、111・121などのエラー、修理・交換の相談先'],
  ['window', '窓・ガラス', 'ひび割れに気づいたときの初動、賃貸の連絡先、窓の断熱'],
  ['pest', '台所や室内のネズミ・害獣', '食品を守る初動、天井裏の物音、駆除と点検の相談'],
  ['home', '水回り・住まい・地域', 'トイレや浴室、住まいの工事費用、市町の相談窓口'],
];

const purposes = [
  ['urgent', 'まずやるべきこと・緊急連絡', '安全確保から、いま連絡すべき窓口まで'],
  ['cost', '費用相場・修理と交換の判断', '見積もりの内訳、施工範囲、修理か交換かの目安'],
  ['area', 'エリア・対象条件から探す', '市町の窓口や相談条件。対象地域や条件はページごとに異なります'],
];

const badges = { urgent: '初動・分け方', cost: '費用・相場', area: '地域・案内', diy: '道具・手順' };

// カードには、記事本文から一つだけ判断や作業を取り出して載せる。
const articles = {
  'daidokoro-nezumi-kujo-soudan': ['pest', 'urgent', '台所にネズミが出た直後に、食品を守り駆除を相談する順番。', ['台所・ネズミ', '食品', '駆除相談'], 'キッチン フン 糞'],
  'dannetsu-sheet-to-sukima-tape': ['window', 'diy', '窓から冷気が入るときの断熱シートとすきまテープを選ぶ。', ['断熱シート', 'すきま風']],
  'fuyu-no-madomawari-tenken': ['window', 'diy', '冬の前に窓ガラス・ゴム・戸車・鍵・すきまを点検する。', ['窓点検', 'サッシ', '戸車']],
  'gaiheki-tosou-hiyou-30tsubo': ['home', 'cost', '三十坪の外壁塗装で費用を左右する見積もり項目を分ける。', ['外壁塗装', '費用相場', '見積もり']],
  'gaiju-shinnyuguchi-fuyu-tenken': ['pest', 'cost', '害獣が入りそうな箇所を点検し、封鎖の範囲と保証を確かめる。', ['侵入口点検', '封鎖見積もり', '保証'], '侵入経路 すきま 隙間 換気口 床下通気口 配管 ネズミ ねずみ'],
  'gaiju-kujo-hiyou-souba': ['pest', 'cost', '害獣駆除の料金を左右する作業と、見積もりの内訳を確認。', ['害獣駆除', '費用相場', '見積もり']],
  'ie-haneari-shiroari-tenken': ['pest', 'urgent', '家の中の羽アリの特徴を見て、点検が要るか判断する。', ['羽アリ', 'シロアリ', '点検']],
  'ketsuro-taisaku-no-dougu': ['window', 'diy', '結露を拭く、湿気を減らす、窓を冷やさない道具を選ぶ。', ['窓の結露', '吸水テープ']],
  'kitchen-koukan-heya-matomete': ['home', 'cost', 'アパートの空室でキッチンと壁紙をまとめて直す判断の目安。', ['空室改修', 'キッチン交換', '壁紙']],
  'kyutouki-error-111-121-soudan': ['heater', 'urgent', '給湯器の111・121が再発したときの修理・交換の連絡順。', ['111・121', '給湯器', '賃貸・連絡先'], 'エラー番号 ガス臭 警報'],
  'kyutouki-fuyu-soudan-checklist': ['heater', 'urgent', '給湯器の不調を確認する順番と、電話で伝える情報を整理する。', ['給湯器', '相談前チェック', 'エラー表示'], 'チェックリスト お湯が出にくい 型番 電話相談 賃貸 連絡先'],
  'kyutouki-koukan-hiyou': ['heater', 'cost', '給湯器交換で本体と工事がいくらかかるか、明細を確認する。', ['交換費用', '工事費', '見積もり']],
  'kyutouki-oyu-denai': ['heater', 'urgent', 'お湯が出ないときに、凍結・供給・機器の不具合を分ける。', ['お湯が出ない', '凍結', '給湯器'], 'お湯出ない 湯が出ない'],
  'mado-garasu-hibi-koukan': ['window', 'urgent', '窓ガラスにひびを見つけたら、触らず安全を確保して相談。', ['ひび・熱割れ', 'ガラス交換', '賃貸・連絡先'], 'ヒビ割れ 管理会社'],
  'mado-hibi-renraku-memo': ['window', 'urgent', '窓のひびに気づいた直後の安全確保と、連絡や見積もりの確認票。', ['窓のひび', '連絡用メモ', '賃貸・連絡先'], 'ヒビ割れ 亀裂 写真 応急養生 管理会社 見積り'],
  'mado-you-film': ['window', 'diy', '断熱や飛散防止のフィルムを選び、窓に貼れるか確かめる。', ['窓用フィルム', '飛散防止', '断熱']],
  'nezumi-tenjoura-oto': ['pest', 'urgent', '天井裏の音や痕跡からネズミの疑いと依頼の目安を整理。', ['ネズミ', '天井裏', '物音']],
  'shiroari-kujo-hiyou-mitsumori': ['pest', 'cost', 'シロアリ駆除の施工範囲・追加費用・保証をそろえて比較。', ['シロアリ駆除', '費用相場', '保証']],
  'shiroari-yukashita-tenken': ['pest', 'area', '床下の傷みを調べる依頼先と、調査報告書で見る点を確認。', ['床下点検', 'シロアリ', '相談先']],
  'toilet-koukan-yuka-kabe': ['home', 'cost', 'トイレ交換と床・壁紙を一緒に工事するか、設置条件を確認。', ['便器交換', '床・壁紙', '見積もり']],
  'toilet-tsumari-jibunde': ['home', 'urgent', 'トイレの詰まりに気づいたときの初動と、業者に頼む目安。', ['トイレ詰まり', 'ラバーカップ', '水回り']],
  'uchimado-jibun-de-vs-gyosha': ['window', 'cost', '自分で取り付ける内窓と、業者施工が向く窓を見分ける。', ['内窓', 'DIY', '見積もり']],
  'uchimado-mansion-tetsuzuki': ['window', 'area', 'マンションに内窓を付ける前に管理規約と申請先を確かめる。', ['マンション', '内窓', '申請']],
  'unitbath-dodai-tashikameru': ['home', 'cost', '中古戸建ての浴室を替える前に、床下と追加工事を確認。', ['浴室交換', '床下', '見積もり']],
  'washitsu-yoshitsu-reform': ['home', 'cost', '和室を洋室に替えるときの下地・扉・押入れ工事を整理。', ['和室改修', 'フローリング', '見積もり']],
  'yaneura-ashioto-hakubishin': ['pest', 'urgent', '屋根裏の足音からハクビシンの疑いと業者に頼む目安を確認。', ['屋根裏', 'ハクビシン', '物音']],
};

const quick = ['111・121', 'お湯が出ない', 'ひび・熱割れ', '台所・ネズミ', '賃貸・連絡先', '費用相場'];

export function renderDiscovery(items, siteUrl, escape, headings) {
  const buttonCards = (options, kind) => options.map(([key, title, copy]) =>
    `<button type="button" class="discovery-choice" data-facet="${kind}" data-value="${key}" aria-pressed="false"><strong>${title}</strong><span>${copy}</span></button>`).join('');
  const select = (options) => options.map(([key, title]) => `<option value="${key}">${title}</option>`).join('');
  const regionalConditions = new Set([
    'kyutouki-oyu-denai', 'kyutouki-error-111-121-soudan', 'kyutouki-koukan-hiyou',
    'toilet-tsumari-jibunde', 'gaiju-kujo-hiyou-souba', 'daidokoro-nezumi-kujo-soudan',
    'nezumi-tenjoura-oto', 'yaneura-ashioto-hakubishin',
    'gaiju-shinnyuguchi-fuyu-tenken', 'kyutouki-fuyu-soudan-checklist',
  ]);
  const cards = items.map((item) => {
    const region = item.kind === 'area';
    const [topic, purpose, summary, tags, aliases] = region
      ? ['home', 'area', '地域の修理相談先と、公的窓口が対応する範囲を確認する。', ['地域窓口', '水回り', '害獣'], '給湯器 対象条件 自治体']
      : articles[item.slug] || ['home', 'diy', item.description, [item.cluster, '住まいの修理'], ''];
    const extraPurposes = regionalConditions.has(item.slug) && purpose !== 'area' ? `${purpose} area` : purpose;
    const terms = [item.description, ...(item.keywords || []), ...headings(item), ...tags, aliases].filter(Boolean).join(' ');
    return `<li class="discovery-card" data-result data-topic="${region ? 'home heater pest' : topic}" data-purpose="${extraPurposes}" data-search="${escape(terms)}">
<span class="discovery-badge">${badges[purpose]}</span><a href="${escape(siteUrl + item.urlPath)}">${escape(item.title)}</a>
<p>${escape(summary)}</p><ul class="discovery-tags" aria-label="関連キーワード">${tags.map(tag => `<li>${escape(tag)}</li>`).join('')}</ul></li>`;
  }).join('');
  return `<div id="article-discovery">
<section id="find-keyword" aria-labelledby="find-keyword-heading"><h2 id="find-keyword-heading">困りごとをキーワードで探す</h2>
<p id="find-keyword-help">エラー番号（111・121など）・症状・場所・費用などを入力するか、下のタグをタップしてください</p>
<form data-find-form role="search" hidden><label for="find-input">キーワード</label>
<div class="discovery-input"><input id="find-input" type="search" maxlength="100" placeholder="例：給湯器 111" aria-describedby="find-keyword-help"><button type="submit">探す</button></div>
<div class="discovery-quick" aria-label="クイックワード">${quick.map(word => `<button type="button" data-query="${word}" aria-pressed="false">${word}</button>`).join('')}</div></form>
<noscript><p>検索を使うにはJavaScriptを有効にしてください。<a href="#sec-articles">記事一覧へ進む</a></p></noscript></section>
<section id="find-topic" aria-labelledby="find-topic-heading" hidden><h2 id="find-topic-heading">いま起きている症状・場所から探す</h2>
<p>一覧を順番に探さなくても、近いテーマからすぐ絞り込めます</p><div class="discovery-choices">${buttonCards(topics, 'topic')}</div></section>
<section id="find-purpose" aria-labelledby="find-purpose-heading" hidden><h2 id="find-purpose-heading">いま知りたい目的から選ぶ</h2>
<p>急ぎの初動を確認したいか、費用や相談先を落ち着いて比べたいかで選べます</p><div class="discovery-choices">${buttonCards(purposes, 'purpose')}</div></section>
<section id="sec-articles" aria-labelledby="find-results-heading"><h2 id="find-results-heading" tabindex="-1">記事一覧・絞り込み結果</h2>
<div class="discovery-filters" data-find-filters hidden>
<label>症状・場所<select data-filter="topic"><option value="">すべて</option>${select(topics)}</select></label>
<label>目的<select data-filter="purpose"><option value="">すべて</option>${select(purposes)}</select></label>
<div class="discovery-actions"><button type="button" data-clear-query hidden>キーワードを解除</button><button type="button" data-reset>すべてリセット</button></div>
<p data-status role="status" aria-live="polite" aria-atomic="true"></p></div>
<p class="discovery-help" data-find-help hidden><span data-help-text></span> 「給湯器」「窓 ひび」など短い言葉に変えるか、<a href="#find-topic">症状・場所</a>・<a href="#find-purpose">目的</a>から選び直せます。</p>
<ul class="discovery-results">${cards}</ul></section></div>`;
}
