(() => {
  const shelf = document.getElementById('liquid-books');
  const reader = document.getElementById('book-reader');
  if (!shelf || !reader) return;
  const books = JSON.parse(document.getElementById('bk-data').textContent).books;
  const choices = [...shelf.querySelectorAll('[data-book]')];
  const byId = id => document.getElementById(id);
  const overview = byId('chosen-row');
  const help = byId('shelf-help');
  let selected = 0;
  const subjectUrl = book => 'exam.html?' + new URLSearchParams({mode:'subject',subject:book.s});
  function listLinks(id, rows) {
    byId(id).replaceChildren(...rows.map(([text, count, params]) => {
      const link = document.createElement('a');
      link.href = 'exam.html?' + new URLSearchParams(params);
      const label = document.createElement('span');
      label.textContent = text;
      const total = document.createElement('small');
      total.textContent = count;
      link.append(label,total);
      return link;
    }));
  }
  function select(index) {
    selected = index;
    const book = books[index];
    const title = book.d || book.s;
    byId('chosen-name').textContent = title;
    byId('chosen-start').href = subjectUrl(book);
    choices.forEach((choice,i) => {
      choice.setAttribute('aria-pressed',String(i === index));
      choice.setAttribute('aria-expanded',String(!reader.hidden && i === index));
    });
    return book;
  }
  function openBook(index, focusTitle = true) {
    reader.hidden = false;
    const book = select(index);
    byId('reader-name').textContent = book.d || book.s;
    byId('reader-count').textContent = '전 회차 ' + Number(book.n).toLocaleString('ko-KR') + '문항';
    byId('reader-start').href = subjectUrl(book);
    listLinks('book-form', book.fm.map(([form,n])=>[form,n+'문항',{mode:'form',subject:book.s,form}]));
    listLinks('book-keywords',book.top.map(({k,n})=>[k,n+'회',{mode:'keyword',keyword:k}]));
    byId('book-position').textContent = (index+1)+' / '+books.length;
    byId('reader-prev').disabled = index===0;
    byId('reader-next').disabled = index===books.length-1;
    shelf.hidden = overview.hidden = help.hidden = true;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches && reader.animate) {
      const page=reader.querySelector('.reader-paper:last-child');
      page.getAnimations().forEach(anim => anim.cancel());
      page.animate([{transform:'perspective(850px) rotateY(-70deg)',opacity:.4},{transform:'perspective(850px) rotateY(0)',opacity:1}], {duration:420,easing:'cubic-bezier(.18,.76,.22,1)'});
    }
    if (focusTitle) byId('reader-name').focus({preventScroll:true});
  }
  function closeBook() {
    reader.hidden = true;
    shelf.hidden = overview.hidden = help.hidden = false;
    choices[selected].setAttribute('aria-expanded','false');
    choices[selected].focus({preventScroll:true});
  }
  choices.forEach((btn,i)=>btn.addEventListener('click',()=>openBook(i)));
  byId('reader-close').addEventListener('click',closeBook);
  byId('reader-prev').addEventListener('click',()=>openBook(selected-1));
  byId('reader-next').addEventListener('click',()=>openBook(selected+1));
  reader.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();closeBook();}});
  document.addEventListener('click', event => {
    if (!reader.hidden && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey &&
        event.target.closest('a[href="#sec-shelf"]')) closeBook();
  });
  select(0);
})();
