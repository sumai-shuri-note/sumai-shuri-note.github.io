export function normalizeSearch(value) {
  return value.normalize('NFKC').toLowerCase()
    .replace(/[ァ-ヶ]/gu, (character) => String.fromCodePoint(character.codePointAt(0) - 0x60))
    .replace(/ひび(?:割れ|われ)|亀裂/gu, 'ひび')
    .replace(/詰ま(?:り|る)|つまる/gu, 'つまり')
    .replace(/費用相場|料金相場|価格相場/gu, '費用')
    .replace(/お湯(?:が)?出ない|おゆ(?:が)?でない/gu, '湯が出ない')
    .replace(/鼠/gu, 'ねずみ')
    .replace(/[^\p{L}\p{N}ー]+/gu, ' ')
    .trim();
}

export function matchesResult(result, { topic, purpose, query }) {
  if (topic && !result.topics.includes(topic)) return false;
  if (purpose && !result.purposes.includes(purpose)) return false;
  return normalizeSearch(query).split(/\s+/u).every((term) => result.text.includes(term));
}

function mount(root) {
  const find = (selector) => root.querySelector(selector);
  const input = find('#find-input');
  const form = find('[data-find-form]');
  const topic = find('[data-filter="topic"]');
  const purpose = find('[data-filter="purpose"]');
  const status = find('[data-status]');
  const help = find('[data-find-help]');
  const clearQuery = find('[data-clear-query]');
  const choices = [...root.querySelectorAll('[data-facet]')];
  const quick = [...root.querySelectorAll('[data-query]')];
  const results = [...root.querySelectorAll('[data-result]')].map((element) => ({
    element,
    text: normalizeSearch(element.textContent + ' ' + element.dataset.search),
    topics: element.dataset.topic.split(' '),
    purposes: element.dataset.purpose.split(' '),
  }));
  const goToResults = () => find('#find-results-heading').focus();

  function update() {
    const current = { topic: topic.value, purpose: purpose.value, query: input.value.trim() };
    let count = 0;
    for (const result of results) {
      result.element.hidden = !matchesResult(result, current);
      if (!result.element.hidden) count++;
    }
    for (const choice of choices) {
      choice.setAttribute('aria-pressed', String(current[choice.dataset.facet] === choice.dataset.value));
    }
    for (const button of quick) {
      button.setAttribute('aria-pressed', String(current.query === button.dataset.query));
    }
    const labels = [
      current.query && `キーワード「${current.query}」`,
      current.topic && topic.selectedOptions[0].textContent,
      current.purpose && purpose.selectedOptions[0].textContent,
    ].filter(Boolean);
    status.textContent = `${count}件 / ${results.length}件${labels.length ? ' · ' + labels.join(' / ') : ' · 絞り込みなし'}`;
    clearQuery.hidden = !current.query;
    help.hidden = !labels.length || count > 2;
    find('[data-help-text]').textContent = count ? '該当が少ない場合は条件を広げてください。' : '条件に合う記事・地域案内が見つかりませんでした。';
  }

  input.addEventListener('input', update);
  for (const select of [topic, purpose]) select.addEventListener('change', update);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    update();
    goToResults();
  });
  for (const button of quick) {
    button.addEventListener('click', () => {
      input.value = input.value === button.dataset.query ? '' : button.dataset.query;
      update();
      goToResults();
    });
  }
  for (const choice of choices) {
    choice.addEventListener('click', () => {
      const select = choice.dataset.facet === 'topic' ? topic : purpose;
      select.value = select.value === choice.dataset.value ? '' : choice.dataset.value;
      update();
      goToResults();
    });
  }
  clearQuery.addEventListener('click', () => {
    input.value = '';
    update();
    goToResults();
  });
  find('[data-reset]').addEventListener('click', () => {
    input.value = topic.value = purpose.value = '';
    update();
    goToResults();
  });

  update();
  for (const selector of ['[data-find-form]', '#find-topic', '#find-purpose', '[data-find-filters]']) {
    find(selector).hidden = false;
  }
}

if (typeof document !== 'undefined') {
  const root = document.getElementById('article-discovery');
  if (root) mount(root);
}
