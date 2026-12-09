(() => {
  const root = document.querySelector('[data-keyword-view]');
  if (!root) return;
  const home = root.dataset.keywordView === 'subjects';
  const results = root.querySelector('[data-results]');
  const status = root.querySelector('[role="status"]');
  const query = root.querySelector('input[type="search"]');
  const prev = root.querySelector('[data-prev]');
  const next = root.querySelector('[data-next]');
  const more = root.querySelector('[data-more]');
  const retry = root.querySelector('[data-retry]');
  const levels = root.querySelector('[data-level]');
  const order = root.querySelector('[data-order]');
  const minimum = root.querySelector('[data-min]');
  const compare = new Intl.Collator('ko', {numeric: true}).compare;
  const normalized = value => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  let groups = [], limit = 30, loading = false;
  const byFrequency = (a, b) => b.count - a.count || compare(a.name, b.name);
  function node(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function makeGroups(data) {
    const allowed = Array.isArray(data.allowedKeywords) && !data.user?.is_admin
      ? new Set(data.allowedKeywords) : null;
    const subjects = new Map();
    function subject(name, level = '') {
      if (!subjects.has(name)) subjects.set(name, {name, level, playable: new Map(), rows: []});
      const group = subjects.get(name);
      if (level) group.level = level;
      return group;
    }
    for (const [level, meta] of Object.entries(data.meta?.levels || {})) {
      for (const entry of meta.subjects || []) subject(entry.name, level);
    }
    const books = document.getElementById('bk-data');
    if (books) {
      for (const book of JSON.parse(books.textContent).books || []) subject(book.s);
    }
    for (const p of data.problems) {
      if (!p.subject) continue;
      const {playable} = subject(p.subject, p.level);
      for (const name of new Set(p.keywords || [])) {
        if (typeof name !== 'string' || !name.trim() || (allowed && !allowed.has(name))) continue;
        playable.set(name, (playable.get(name) || 0) + 1);
      }
    }
    const totals = data.fullSubjectKeywords || {};
    for (const name of Object.keys(totals)) subject(name);
    for (const group of subjects.values()) {
      const counts = new Map(group.playable);
      for (const [name, count] of totals[group.name] || []) {
        if (typeof name === 'string' && count > 0) counts.set(name, Number(count));
      }
      group.rows = Array.from(counts, ([name, count]) => ({
        name, count, playable: group.playable.has(name)
      })).sort(byFrequency);
    }
    return [...subjects.values()].filter(group => group.rows.length);
  }

  function row(item, i, subject, level) {
    const li = node('li');
    const a = node('a', 'kr-row');
    const params = new URLSearchParams({mode: 'keyword', keyword: item.name});
    if (subject) params.set('subject', subject);
    if (level) params.set('level', level);
    a.href = item.playable ? 'exam.html?' + params : '/#membership';
    const name = node('span', 'kr-word', item.name);
    if (!item.playable) name.append(node('small', 'kr-locked', '이용권'));
    a.append(node('span', 'kr-rank', String(i + 1)), name,
      node('span', 'kr-count', item.count.toLocaleString('ko-KR') + '회'));
    li.append(a);
    return li;
  }

  function subjectCard(group, items, index) {
    const card = node('article', 'kr-card');
    card.append(node('h3', '', group.name));
    const list = node('ol', 'kr-list');
    list.id = 'kr-subject-' + index;
    const top = items.slice(0, 60);
    function draw(expanded) {
      list.replaceChildren(...top.slice(0, expanded ? 60 : 10).map((item, i) => row(item, i, group.name, group.level)));
    }
    draw(false);
    card.append(list);
    if (top.length > 10) {
      const btn = node('button', 'kr-expand', '더 보기 · ' + top.length + '개');
      btn.type = 'button';
      btn.setAttribute('aria-controls', list.id);
      btn.setAttribute('aria-expanded', 'false');
      btn.addEventListener('click', () => {
        const expand = btn.getAttribute('aria-expanded') !== 'true';
        draw(expand);
        btn.setAttribute('aria-expanded', String(expand));
        btn.textContent = expand ? '접기' : '더 보기 · ' + top.length + '개';
        if (!expand) card.scrollIntoView({block:'nearest', inline:'nearest'});
      });
      card.append(btn);
    }
    return card;
  }

  function syncArrows() {
    if (!home) return;
    const overflow = results.scrollWidth - results.clientWidth;
    prev.disabled = results.scrollLeft < 2;
    next.disabled = results.scrollLeft >= overflow - 2;
    prev.parentElement.hidden = overflow <= 2;
  }
  function moveCard(delta) {
    const card = results.firstElementChild;
    if (!card) return;
    const step = card.getBoundingClientRect().width + parseFloat(getComputedStyle(results).columnGap);
    results.scrollBy({left: delta * step, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  }

  function render() {
    const needle = normalized(query.value);
    const visible = groups.filter(g => !levels?.value || g.level === levels.value);
    if (home) {
      const cards = [];
      for (const group of visible) {
        const matchSubject = normalized(group.name).includes(needle);
        const items = group.rows.filter(r => matchSubject || normalized(r.name).includes(needle));
        if (items.length) cards.push(subjectCard(group, items, cards.length));
      }
      results.replaceChildren(...cards);
      results.scrollLeft = 0;
      status.textContent = cards.length ? '' : '조건에 맞는 키워드가 없습니다.';
      requestAnimationFrame(syncArrows);
      return;
    }
    const all = new Map();
    for (const group of visible) {
      for (const item of group.rows) {
        let entry = all.get(item.name);
        if (!entry) {
          entry = {name: item.name, count: 0, playable: false, subjects: []};
          all.set(item.name, entry);
        }
        entry.count += item.count;
        entry.playable ||= item.playable;
        entry.subjects.push(group.name);
      }
    }
    const sorted = [...all.values()].filter(r => r.count >= Number(minimum.value) &&
      (!needle || [r.name, ...r.subjects].some(s => normalized(s).includes(needle))));
    sorted.sort(order.value === 'name' ? (a,b) => compare(a.name,b.name) : byFrequency);
    results.replaceChildren(...sorted.slice(0, limit).map((item, i) => row(item, i, '', levels.value)));
    more.hidden = sorted.length <= limit;
    status.textContent = sorted.length ? '키워드 ' + sorted.length.toLocaleString('ko-KR') + '개' : '조건에 맞는 키워드가 없습니다.';
  }

  async function load() {
    if (loading) return;
    loading = true;
    retry.hidden = true;
    status.textContent = '키워드를 불러오는 중입니다.';
    try {
      if (window.__ACCESS_READY__) await window.__ACCESS_READY__;
      let data = window.__ACCESS__;
      if (!Array.isArray(data?.problems)) {
        const res = await fetch('/api/problems', {credentials:'same-origin', cache:'no-store'});
        if (!res.ok) throw Error('load');
        data = await res.json();
      }
      if (!Array.isArray(data.problems)) throw Error('data');
      groups = makeGroups(data);
      if (levels) {
        const values = [...new Set(groups.map(g => g.level).filter(Boolean))].sort(compare);
        levels.hidden = !values.length;
        for (const level of values) levels.add(new Option(level, level));
        const selected = new URLSearchParams(location.search).get('level');
        if (values.includes(selected)) levels.value = selected;
      }
      render();
    } catch {
      status.textContent = '키워드를 불러오지 못했습니다.';
      retry.hidden = false;
    } finally {
      loading = false;
    }
  }

  function filter() { limit = 30; if (!loading && retry.hidden) render(); }
  query.addEventListener('input', filter);
  retry.addEventListener('click', load);
  if (home) {
    prev.addEventListener('click', () => moveCard(-1));
    next.addEventListener('click', () => moveCard(1));
    results.addEventListener('scroll', syncArrows, {passive:true});
    window.addEventListener('resize', syncArrows);
    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting)) { observer.disconnect(); load(); }
      }, {rootMargin:'320px'});
      observer.observe(root);
    } else load();
  } else {
    for (const select of [levels, order, minimum]) select.addEventListener('change', filter);
    more.addEventListener('click', () => {
      const previous = results.children.length;
      limit += 60;
      render();
      results.children[previous]?.querySelector('a')?.focus({preventScroll:true});
    });
    load();
  }
})();
