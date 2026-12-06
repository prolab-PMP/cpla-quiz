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
  window.WayStudy = {selectMock, explanation};
})();
