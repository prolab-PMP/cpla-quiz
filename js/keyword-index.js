(() => {
  const section = document.getElementById('keywords');
  if (!section) return;
  const query = document.getElementById('kw-query');
  const order = document.getElementById('kw-order');
  const list = document.getElementById('kw-results');
  const status = document.getElementById('kw-status');
  const more = document.getElementById('kw-more');
  const retry = document.getElementById('kw-retry');
  const collator = new Intl.Collator('ko', {numeric:true});
  const normalize = value => value.normalize('NFKC').toLocaleLowerCase('ko').replace(/\s+/g, '');
  let phase = 'idle', entries = [], yearsLabel = '', limit = 6, restricted = false;

  function render() {
    if (phase !== 'ready') return;
    const search = normalize(query.value);
    const results = entries.filter(item => !search || item.search.some(value => value.includes(search)));
    if (order.value === 'name') results.sort((a,b) => collator.compare(a.name,b.name));
    const previous = list.children.length;
    const frag = document.createDocumentFragment();
    for (const item of results.slice(0,limit)) {
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.href = 'exam.html?' + new URLSearchParams({mode:'keyword',keyword:item.name});
      const label = document.createElement('span');
      const title = document.createElement('strong');
      title.textContent = item.name;
      const meta = document.createElement('small');
      meta.textContent = item.subjects.slice(0,2).join(' · ') +
        (item.subjects.length > 2 ? ' 외 '+(item.subjects.length-2)+'과목' : '');
      if (item.years.size > 1) meta.textContent += ' · '+item.years.size+'개 연도 출제';
      const count = document.createElement('span');
      count.className = 'kw-count';
      count.textContent = item.count.toLocaleString('ko-KR') + '문항 →';
      label.append(title,meta); link.append(label,count); li.append(link); frag.append(li);
    }
    list.replaceChildren(frag);
    more.hidden = results.length <= limit;
    if (results.length) {
      status.textContent = yearsLabel + '풀이 가능 · 키워드 ' + results.length.toLocaleString('ko-KR') + '개';
    } else if (search) {
      status.textContent = '일치하는 키워드가 없습니다. 단어를 짧게 입력하거나 과목명으로 검색해 보세요.';
    } else {
      status.textContent = restricted ? '현재 이용 범위에서 풀 수 있는 키워드 문항이 없습니다.' : '등록된 키워드가 없습니다.';
    }
    return previous;
  }

  async function load() {
    if (phase === 'ready' || phase === 'loading') return;
    phase = 'loading'; retry.hidden = true;
    status.textContent = '풀 수 있는 문항의 키워드를 불러오는 중입니다.';
    try {
      const response = await fetch('/api/problems', {credentials:'same-origin',cache:'no-store'});
      if (!response.ok) throw Error('problems unavailable');
      const data = await response.json();
      if (!Array.isArray(data.problems)) throw Error('missing problems');
      const allowed = Array.isArray(data.allowedKeywords) && !data.user?.is_admin ? new Set(data.allowedKeywords) : null;
      restricted = allowed !== null;
      const terms = new Map(), years = new Set();
      for (const problem of data.problems) {
        if (problem.year) years.add(String(problem.year));
        for (const name of new Set(problem.keywords || [])) {
          if (typeof name !== 'string' || !name.trim() || (allowed && !allowed.has(name))) continue;
          let row = terms.get(name);
          if (!row) { row = {name,count:0,subjects:new Set(),years:new Set()}; terms.set(name,row); }
          row.count++;
          if (problem.subject) row.subjects.add(problem.subject);
          if (problem.year) row.years.add(String(problem.year));
        }
      }
      entries = [...terms.values()].map(row => {
        const subjects = [...row.subjects].sort(collator.compare);
        return {...row,subjects,search:[row.name,...subjects].map(normalize)};
      }).sort((a,b) => b.count-a.count || collator.compare(a.name,b.name));
      const sorted = [...years].sort(collator.compare);
      yearsLabel = sorted.length === 0 ? '' : (sorted.length === 1 ? sorted[0] : sorted[0]+'–'+sorted.at(-1))+'년 ';
      phase = 'ready';render();
    } catch {
      phase = 'error';
      status.textContent = '키워드를 불러오지 못했습니다. 연결 상태를 확인하고 다시 시도해 주세요.';
      retry.hidden = false;
    }
  }
  function update() {limit=6; if (phase === 'ready') render(); else load();}
  query.addEventListener('input',update);order.addEventListener('change',update);
  section.addEventListener('focusin',() => {if (phase==='idle') load();});
  retry.addEventListener('click',load);
  more.addEventListener('click',() => {
    limit+=12;
    const next=render();
    list.children[next]?.querySelector('a')?.focus({preventScroll:true});
  });
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(items => {
      if (items.some(item=>item.isIntersecting)) {observer.disconnect();load();}
    },{rootMargin:'320px 0px'});
    observer.observe(section);
  } else load();
})();
