(() => {
  function installDock() {
    if (document.querySelector('.study-dock')) return;
    const page = location.pathname.split('/').pop().replace(/\.html$/, '');
    const shelf = document.getElementById('sec-shelf');
    const yearbook = document.getElementById('yearbook');
    const home = Boolean(shelf && yearbook);
    const params = new URLSearchParams(location.search);
    const nav = document.createElement('nav');
    nav.className = 'study-dock';
    nav.setAttribute('aria-label', '기출 학습 방식');
    const destinations = [
      ['subjects','과목별',(home ? '' : 'index.html')+'#sec-shelf'],
      ['years','연도별',(home ? '' : 'index.html')+'#yearbook'],
      ['keywords','키워드',(home ? '' : 'index.html')+'#keywords']
    ];
    function mark(key) {
      for (const a of nav.children) {
        if (a.dataset.key===key) a.setAttribute('aria-current','location');
        else a.removeAttribute('aria-current');
      }
    }
    for (const [key,label,url] of destinations) {
      const a=document.createElement('a'); a.href=url; a.dataset.key=key; a.textContent=label; nav.append(a);
    }
    document.body.append(nav); document.body.classList.add('has-study-dock');
    if (home) {
      if (location.hash==='#shelf-years') {history.replaceState(null,'','#yearbook');yearbook.scrollIntoView();}
      const topics = document.getElementById('keywords');
      function sync() {
        const limit = Math.min(innerHeight*.5,300);
        if (topics && topics.getBoundingClientRect().top <= limit) mark('keywords');
        else if (yearbook.getBoundingClientRect().top <= limit) mark('years');
        else mark('subjects');
      }
      let frame=0;
      addEventListener('scroll',()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;sync()})},{passive:true});
      addEventListener('resize',sync);
      addEventListener('hashchange',sync);
      sync();
    } else {
      const mode=params.get('mode');
      let key=page;
      if (page==='exam') {
        key='';
        if (params.get('wrong')!=='1' && params.get('bookmark')!=='1') {
          if (mode==='keyword') key='keywords';
          if (mode==='year') key='years';
          if (mode==='subject'||mode==='form') key='subjects';
        }
      }
      mark(key);
    }
  }
  if (document.readyState==='loading') document.addEventListener('DOMContentLoaded', installDock, {once:true});
  else installDock();
})();
