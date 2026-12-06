(() => {
  const shelf = document.getElementById('sec-shelf');
  if (shelf && location.hash === '#shelf-years') {
    location.replace('years.html');
    return;
  }

  const page = location.pathname.split('/').filter(Boolean).pop()?.replace(/\.html$/, '') || '';
  const params = new URLSearchParams(location.search);
  let current = '';
  if (shelf || page === 'subjects') current = 'subjects';
  if (page === 'years') current = 'years';
  if (page === 'exam') {
    if (params.get('wrong') === '1') current = 'wrong';
    else if (params.get('mode') === 'year') current = 'years';
    else if (['subject','keyword','form'].includes(params.get('mode'))) current = 'subjects';
  }

  const nav = document.createElement('nav');
  nav.className = 'study-dock';
  nav.setAttribute('aria-label', '기출 학습 방식');
  const destinations = [
    ['subjects', '과목별', shelf ? '#sec-shelf' : 'index.html#sec-shelf'],
    ['years', '연도별', 'years.html'],
    ['wrong', '오답노트', 'exam.html?wrong=1']
  ];
  for (const [key, label, url] of destinations) {
    const link = document.createElement('a');
    link.href = url;
    link.textContent = label;
    if (key === current) link.setAttribute('aria-current', 'location');
    nav.append(link);
  }
  document.body.append(nav);
  document.body.classList.add('has-study-dock');
})();
