(() => {
  const shelf = document.getElementById('liquid-books');
  if (!shelf) return;
  const books = JSON.parse(document.getElementById('bk-data').textContent).books;
  const choices = [...shelf.querySelectorAll('[data-book]')];
  const selected = document.getElementById('chosen-name');
  const start = document.getElementById('chosen-start');
  const analysis = document.getElementById('book-analysis');
  function appendLinks(id, items) {
    const links = items.map(([label, count, query]) => {
      const a = document.createElement('a');
      a.href = 'exam.html?' + query;
      a.textContent = label + ' · ' + count;
      return a;
    });
    document.getElementById(id).replaceChildren(...links);
  }
  function select(index) {
    const book = books[index];
    if (!book) return;
    choices.forEach((button, i) => button.setAttribute('aria-pressed', String(index === i)));
    selected.textContent = book.d || book.s;
    start.href = 'exam.html?' + new URLSearchParams({mode:'subject', subject:book.s});
    analysis.open = false;
    appendLinks('book-form', book.fm.map(([label,count]) => [label,count+'문항',new URLSearchParams({mode:'form',subject:book.s,form:label})]));
    appendLinks('book-keywords', book.top.map(({k,n}) => [k,n+'회',new URLSearchParams({mode:'keyword',keyword:k})]));
  }
  choices.forEach((button, index) => button.addEventListener('click', () => select(index)));
  select(0);
})();
