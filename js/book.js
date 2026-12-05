(()=>{const el0=document.getElementById('bk-data');if(!el0)return;const D=JSON.parse(el0.textContent);const B=D.books,n=B.length,NY=D.ny||12,DN=b=>b.d||b.s,TG=b=>b.tag!=null?b.tag:b.lv+'교시',QS=b=>b.q!=null?b.q:'&level='+encodeURIComponent(b.lv+'교시'),mob=innerWidth<=860;
const row=document.getElementById('row1'),cs=document.getElementById('case'),sp=document.getElementById('spread'),cf=document.getElementById('cf'),cb=document.getElementById('cb'),pR=document.getElementById('pR');
const lt=c=>{const h=c.replace('#','');const r=parseInt(h.substr(0,2),16),g=parseInt(h.substr(2,2),16),b=parseInt(h.substr(4,2),16);return (r*.299+g*.587+b*.114)>170};
const sc=n>6?1:1.15;const H=(mob?[92,86,96,88,84,94,90,92]:[128,118,134,122,114,130,120,126]),W=(mob?[24,23,25,24,23,25,24,24]:[42,40,44,41,40,43,41,42]).map(x=>Math.round(x*sc));
const jackets = ['sky', 'mint', 'apricot'];
function bookImage(index, suffix = '') {
  const color = jackets[index % jackets.length];
  return new URL(`images/wayexam-book-${color}${suffix}.webp`, document.baseURI).href;
}
row.innerHTML = B.map((b,i) => `<button class="bk2 photo-spine" data-i="${i}" style="--spine:url('${bookImage(i, '-spine')}');--h:${H[i%8]}px;--w:${W[i%8]}px" aria-label="${DN(b)} 펼치기"><span>${b.sh}</span></button>`).join('');
const enc=encodeURIComponent,esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const cvBox=document.getElementById('covers'),stage=cs.closest('.stage');
if (cvBox) {
  cvBox.style.setProperty('--cn', n <= 5 ? n : 4);
  cvBox.innerHTML = B.map((b,i) => `
    <button type="button" class="cv" data-i="${i}" aria-label="${esc(DN(b))} 펼치기">
      <span class="photo-book">
        <img loading="lazy" decoding="async" src="${bookImage(i)}" width="384" height="546" alt="">
        <span class="jacket-copy"><small>${NY}개년 기출</small><strong>${esc(DN(b))}</strong><span>${b.n}문항</span></span>
      </span>
      <span class="lbl2">${esc(DN(b))}</span>
    </button>`).join('');
}
const cvs=cvBox?[...cvBox.querySelectorAll('.cv')]:[];
const mb=[...document.querySelectorAll('.modebar button')];
function setMode(m){stage.dataset.mode=m;mb.forEach(x=>{x.classList.toggle('on',x.dataset.m===m);x.setAttribute('aria-selected',x.dataset.m===m)});try{localStorage.setItem('wx_bookmode2',m)}catch(e){}}
let m0='cover';try{m0=localStorage.getItem('wx_bookmode2')||'cover'}catch(e){}setMode(m0==='shelf'?'shelf':'cover');
mb.forEach(x=>x.addEventListener('click',()=>setMode(x.dataset.m)));
cvs.forEach((c,i)=>c.addEventListener('click',()=>{chooseBook(i);document.getElementById('spread').scrollIntoView({behavior:'smooth',block:'center'});}));
const bks=[...cs.querySelectorAll('.bk2:not(.fl)')];let cur=-1, autoTimer, firstTimer, flipTimer, manual=false;
function fillBook(b){cf.className='cf'+(lt(b.c)?' lt':'');cf.style.setProperty('--c',b.c);
 cf.style.setProperty('--jacket', `url('${bookImage(B.indexOf(b))}')`);
 cf.innerHTML=`<small>${TG(b)?TG(b)+' · ':''}${b.n}문항</small><h3>${esc(DN(b))}</h3><p>${NY}개년 기출 빈도 분석</p>`;
 const tot=b.fm.reduce((a,x)=>a+x[1],0)||1,mx=Math.max(...b.fm.map(x=>x[1]));
 const qs=QS(b);cb.innerHTML=`<div class="pg"><div class="ph${lt(b.c)?' lt':''}" style="--c:${b.c}">${TG(b)?TG(b)+' · ':''}${esc(DN(b))}</div><h4>${D.fmTitle||'출제 분류'}</h4><div class="sub">누르면 그 분야 문제를 풉니다</div><ul class="fm">${b.fm.map(f=>`<li><a href="exam.html?mode=form&subject=${enc(b.s)}&${f[2]||'form='+enc(f[0])}${qs}"><div class="t"><b>${esc(f[0])}</b><em>${f[1]}문항</em></div><i><u style="--p:${(f[1]/mx).toFixed(3)}"></u></i></a></li>`).join('')}</ul></div>`;
 pR.innerHTML=`<div class="pg"><div class="ph${lt(b.c)?' lt':''}" style="--c:${b.c}">${esc(DN(b))} · ${b.n}문항</div><h4>고빈도 키워드</h4><div class="sub">누르면 그 문제만 바로 풉니다</div><ul class="kw">${b.top.map((t,k)=>`<li style="transition-delay:${.5+k*.07}s"><a href="exam.html?mode=keyword&keyword=${enc(t.k)}${qs}"><b>${k+1}</b><span>${esc(t.k)}</span><em>${t.n}회</em></a></li>`).join('')}</ul><a class="go" href="exam.html?mode=subject&subject=${enc(b.s)}${qs}">이 과목 바로 풀기</a></div>`;}
function displayBook(index) {
  bks.forEach((book, i) => book.classList.toggle('out', i === index));
  cvs.forEach((cover, i) => cover.classList.toggle('sel', i === index));
  fillBook(B[index]);
  sp.classList.add('show');
}
function chooseBook(index) {
  manual = true;
  clearInterval(autoTimer);
  clearTimeout(firstTimer);
  clearTimeout(flipTimer);
  cur = index;
  displayBook(index);
  sp.classList.add('open');
}
function previewBook(index) {
  if (manual) return;
  const alreadyVisible = sp.classList.contains('show');
  cur = index;
  sp.classList.remove('open');
  flipTimer = setTimeout(() => {
    displayBook(index);
    flipTimer = setTimeout(() => sp.classList.add('open'), 750);
  }, alreadyVisible ? 900 : 0);
}
bks.forEach((book, i) => book.addEventListener('click', () => chooseBook(i)));
sp.addEventListener('mouseenter', () => clearInterval(autoTimer));
const io = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (entry.intersectionRatio < .35) continue;
    entry.target.classList.add('in');
    if (manual || autoTimer || cur >= 0) continue;
    firstTimer = setTimeout(() => previewBook(n - 1), 500);
    autoTimer = setInterval(() => previewBook((cur + 1) % n), 6500);
  }
}, {threshold:[.35]});
document.querySelectorAll('.bk-sec').forEach(s=>io.observe(s));
})();

(()=>{const c=document.getElementById('scue');if(!c)return;
const secs=()=>[...document.querySelectorAll('main > section')];
c.addEventListener('click',e=>{e.preventDefault();const y=scrollY+innerHeight*0.15;const nx=secs().find(s=>s.offsetTop>y+10);const tgt=nx?nx.offsetTop-60:document.body.scrollHeight;scrollTo({top:tgt,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});});
function f(){const end=scrollY+innerHeight>=document.documentElement.scrollHeight-40;c.classList.toggle('hide',end);}addEventListener('scroll',f,{passive:true});addEventListener('resize',f);f();})();
