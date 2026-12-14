(function () {
  'use strict';
  function selectMock(problems, seed, elective) {
    let value = Number(seed) >>> 0;
    const next = () => ((value = (Math.imul(1664525, value) + 1013904223) >>> 0) / 4294967296);
    const groups = new Map();
    const seen = new Set();
    for (const p of problems) {
      if (!p.key || seen.has(p.key) || !p.choices?.length) continue;
      if (['경영학', '경제학'].includes(p.subject) && p.subject !== elective) continue;
      seen.add(p.key);
      if (!groups.has(p.subject)) groups.set(p.subject, []);
      groups.get(p.subject).push(p);
    }
    const chosen = [];
    const buckets = [...groups.keys()].sort().map(s => {
      const items = groups.get(s).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
      for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [items[i], items[j]] = [items[j], items[i]];
      }
      return items;
    });
    while (chosen.length < 15 && buckets.some(b => b.length)) {
      for (const bucket of buckets) if (bucket.length && chosen.length < 15) chosen.push(bucket.pop());
    }
    return chosen;
  }
  function explanation(problem, attempt) {
    const block = document.createElement('div');
    block.className = 'wx-review';
    const add = (heading, body) => {
      if (!body) return;
      const section = document.createElement('section');
      const title = document.createElement('strong');
      title.textContent = heading;
      const p = document.createElement('p');
      p.textContent = body;
      section.append(title, p);
      block.append(section);
    };
    const answers = problem.answer === 12345 ? problem.choices.map((_, i) => i + 1)
      : [].concat(problem.answer).map(Number);
    const choice = n => String(problem.choices[n - 1] || '').replace(/^[①②③④⑤]\s*/, '');
    const chosen = attempt?.answer;
    if (!chosen) add('내 답', '미응답');
    else if (!answers.includes(chosen)) add('내가 고른 보기 · ' + chosen + '번', choice(chosen));
    if (answers.length === problem.choices.length) add('채점 기준', '이 문항은 모든 보기를 정답으로 인정합니다.');
    else add(answers.length > 1 ? '복수 정답으로 인정된 보기' : '정답 보기', answers.map(n => n + '번　' + choice(n)).join('\n'));
    const detail = String(problem.exp2 || problem.explanation || '').trim();
    const base = detail.replace(/^정답\s*[①②③④⑤](?:\s*번)?[.。]?\s*/, '')
      .replace(/\s*\(정답 보기\s*:[\s\S]*\)\s*$/, '').trim();
    const chunks = base.split(/(?:^|\n)\s*\[([^\]\n]{1,30})\]\s*/);
    if (chunks[0].trim()) add('풀이 근거', chunks[0].trim());
    for (let i = 1; i + 1 < chunks.length; i += 2) add(chunks[i], chunks[i + 1].trim());
    if (!problem.exp2 && problem.passages?.length && answers.length === 1) {
      const text = choice(answers[0]);
      const correctItems = (problem.passages || []).flatMap(line => String(line).split(/\n/)).filter(line => {
        const label = /^\s*([ㄱㄴㄷㄹㅁㅂㅅ])\s*[.．)）]/.exec(line);
        return label && new RegExp('(?:^|[\\s,·])' + label[1] + '(?=$|[\\s,·])').test(text);
      });
      if (correctItems.length) add('정답 조합에 해당하는 지문', correctItems.join('\n'));
    }
    if (!problem.exp2 && chosen && !answers.includes(chosen) && answers.length === 1) {
      const tokens = s => s.match(/\d+(?:[.,]\d+)?\s*(?:%|시간|분|초|년|개월|일|회|배|명|개|단|cm|mm|m|kg|dB)(?![a-z])/gi) || [];
      const a = tokens(choice(answers[0])), b = tokens(choice(chosen));
      if (a.length && b.length && a.join(' · ') !== b.join(' · ')) {
        add('보기의 수치 비교', '선택한 보기　' + b.join(' · ') + '\n정답 보기　' + a.join(' · '));
      }
    }
    if (problem.key === '2014년-기업진단지도-60') {
      add('계산 과정', '상관계수 0.4를 제곱하면 0.16입니다. 백분율로 바꾸면 16%입니다. 40%는 상관계수 자체에 100을 곱한 값입니다.');
    } else if (problem.key === '2013년-산업안전일반-33') {
      add('도표 읽는 순서', '먼저 왼쪽부터 막대 높이를 비교해 빈도가 높은 항목을 찾습니다. 이어 누적 비율선에서 상위 몇 개 항목이 전체의 얼마를 차지하는지 읽습니다.');
    } else if (problem.key === '2015년-산업위생일반-32') {
      add('계산 순서', '양수인 농도에 각각 자연로그를 취합니다. 로그값의 평균을 지수로 환산하면 기하평균, 로그값의 표본표준편차를 지수로 환산하면 기하표준편차입니다.');
    }
    return block;
  }
  async function showEmptyExam(app, filters, params) {
    const box = document.getElementById('empty');
    const scope = window.__STUDY_SCOPE__ || {};
    const guest = scope.account === 'guest';
    const latest = Number(scope.latestYear);
    const yearUrl = latest ? 'exam.html?mode=year&year=' + latest : 'exam.html';
    const practice = [latest ? latest + '년 기출 풀기' : '기출 풀기', yearUrl];
    const subjects = ['다른 과목 선택', 'subjects.html#subject-grid'];
    const login = ['로그인', 'login.html'];
    const signup = ['회원가입', 'signup.html'];
    const membership = ['1년 이용권 구매하기', 'https://smartstore.naver.com/sub-note/products/13939535108'];
    const retry = ['다시 불러오기', location.pathname + location.search];
    const all = app.getProblems();
    function show(title, description, actions) {
      box.querySelector('h3').textContent = title;
      box.querySelector('p').textContent = description;
      const links = actions.map(([label, href], i) => {
        const a = document.createElement('a');
        a.className = i === 0 ? 'btn primary' : 'btn';
        a.textContent = label;
        a.href = href;
        return a;
      });
      box.querySelector('.empty-actions').replaceChildren(...links);
      box.hidden = false;
    }
    if (!all.length && !Array.isArray(window.__FILTERED_PROBLEMS__) && !Array.isArray(window.PROBLEMS)) {
      return show('문제를 불러오지 못했어요', '인터넷 연결을 확인하고 다시 시도해 주세요.', [retry]);
    }
    const { mode, year, subject, keyword, onlyWrong, onlyBookmark } = filters;
    if ((mode === 'year' || mode === 'form') && year && Number(year) < latest && scope.full === false) {
      let archive;
      try {
        const response = await fetch('/api/study-overview', { credentials:'same-origin' });
        if (response.ok) archive = (await response.json()).years;
      } catch { /* The current free year's link still works when the archive is unavailable. */ }
      if (archive?.some(entry => String(entry.year) === year)) {
        const message = guest
          ? '최근 1개년은 가입 없이 풀 수 있어요. 이전 회차는 회원가입 후 1년 이용권을 등록하면 열립니다. 이용권이 있다면 로그인해 주세요.'
          : '현재 계정은 최근 1개년을 무료로 이용 중이에요. 이전 회차는 1년 이용권을 등록하면 열립니다.';
        return show(year + '년 기출은 이용권이 필요해요', message,
          guest ? [practice, login, signup, membership] : [practice, membership]);
      }
      if (!archive) return show('회차 정보를 불러오지 못했어요', '다시 시도하거나 최근 기출을 먼저 풀어보세요.', [retry, practice]);
      return show(year + '년 기출이 등록되어 있지 않아요', '기출 연감에서 제공되는 회차를 확인해 주세요.', [['기출 연감 보기','index.html#yearbook'], practice]);
    }
    if (onlyWrong || onlyBookmark) {
      const state = app.loadState();
      const recorded = Object.values(state.attempts || {});
      const notes = onlyWrong ? '오답노트' : '북마크';
      const hasRecord = onlyWrong ? recorded.some(a => a.correct === false) : Object.keys(state.bookmarks || {}).length > 0;
      if (!hasRecord && !guest && scope.account && !window.__SERVER_SYNCED__) {
        return show('학습 기록을 불러오지 못했어요', '연결을 확인한 후 다시 불러오면 계정에 저장된 기록을 확인할 수 있어요.', [retry, practice]);
      }
      let title, message;
      if (hasRecord) {
        title = '이 조건에 맞는 ' + (onlyWrong ? '오답이' : '북마크가') + ' 없어요';
        message = '다른 과목이나 회차를 선택해 보세요.';
        if (!scope.full && latest) message += ' 무료로 다시 풀 수 있는 범위는 ' + latest + '년 기출이에요.';
      } else if (onlyWrong) {
        title = recorded.length ? '틀린 문제가 없어요' : '아직 오답노트가 비어 있어요';
        message = recorded.length ? '지금까지 채점한 문제를 모두 맞혔어요. 다음 문제를 풀어보세요.' : '기출문제를 풀고 채점하면 틀린 문제가 여기에 모여요.';
      } else {
        title = '아직 북마크한 문제가 없어요';
        message = '문제를 풀다가 ‘북마크’를 누르면 여기에 모여요.';
      }
      if (guest) message += ' 비회원 기록은 이 브라우저에 저장돼요. 다른 기기에서 회원으로 남긴 기록은 로그인해서 확인하세요.';
      const actions = [practice];
      if (hasRecord && (mode !== 'all' || (onlyWrong && onlyBookmark))) actions.push([notes + ' 전체 보기', onlyWrong ? 'exam.html?wrong=1' : 'exam.html?bookmark=1']);
      if (guest) actions.push(login);
      return show(title, message, actions);
    }
    const filter = mode === 'keyword' ? keyword : mode === 'subject' ? subject :
      mode === 'form' ? [subject, params.get('form')].filter(Boolean).join(' · ') : null;
    const detail = filter ? '‘' + filter + '’' : year && mode === 'year' ? year + '년' : '선택한 조건';
    const title = mode === 'mock' ? '이 조건으로 모의고사를 만들 수 없어요' : detail + '에 해당하는 문제가 없어요';
    const message = scope.full === false && latest
      ? '무료 풀이 범위인 ' + latest + '년 기출에 해당 문항이 없어요. 다른 과목이나 키워드를 선택해 보세요.'
      : '현재 제공하는 기출에 해당 문항이 없어요. 다른 과목이나 키워드를 선택해 보세요.';
    return show(title, message, [filter ? (mode === 'keyword' ? ['다른 키워드 찾기','subjects.html#keyword-search'] : subjects) : ['기출 연감 보기','index.html#yearbook'], practice]);
  }
  window.WayStudy = {selectMock, explanation, showEmptyExam};
})();
