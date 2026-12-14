/* Shared across the quiz, index and the standalone study pages. No buyer ID is
   persisted in browser storage, included in a URL or forwarded to the store. */
(() => {
  'use strict';
  const shop = 'https://smartstore.naver.com/sub-note/products/13939535108';
  const registration = '/?all=1#membership';
  const here = location.pathname;
  let second = false;
  const sampleURL = second ? ('/law'+(here.match(/^\/(?:law|workbook)\/(electrical|machine|chemical)\b/)?.[1] ? '/'+here.split('/')[2] : '')+'/subnote/1') : '/exam.html?mode=year&year=2026';
  const make = (tag, text, cls) => {
    const el=document.createElement(tag);
    if (text) el.textContent=text;
    if (cls) el.className=cls;
    return el;
  };
  function link(title, href, cls) {
    const a=make('a',title,cls);a.href=href;return a;
  }
  const form=document.querySelector('#signup-form');
  if (form) {
    const id=form.elements.buyerId;
    const refresh=()=>{
      const kmong=form.elements.platform.value==='kmong';
      id.placeholder=kmong?'구매한 크몽 아이디':'구매한 네이버 아이디 또는 주문번호';
      document.querySelector('#wx-identity').textContent=(kmong?'크몽':'네이버')+' 구매 아이디';
    };
    for (const choice of form.querySelectorAll('[name=platform]')) choice.addEventListener('change',refresh);
    id.addEventListener('input',()=>id.setCustomValidity(''));
    refresh();
  }
  async function joinBuyer(f) {
    const id=f.elements.buyerId.value.trim();
    if(!id) return true;
    const platform=f.elements.platform.value;
    const body=platform==='kmong'?{kind:'purchase',platform,kmongId:id}:{kind:'purchase',platform,naverIdentifier:id};
    const info=document.getElementById('err');
    try {
      const account=await fetch('/api/membership',{cache:'no-store'});
      const data=await account.json();
      if (!account.ok || !data.csrf) throw Error(data.error || '로그인 상태를 확인해 주세요.');
      const result=await fetch('/api/membership/requests',{method:'POST',credentials:'same-origin',
        headers:{'Content-Type':'application/json','X-Membership-CSRF':data.csrf},body:JSON.stringify(body)});
      const receipt=await result.json();
      if(!result.ok || !receipt.accessActive) throw Error(receipt.error || '구매 정보 확인이 필요합니다.');
      return true;
    } catch(err) {
      info.replaceChildren(document.createTextNode('회원가입은 완료됐습니다. '+(err instanceof TypeError?'연결을 확인해 주세요.':err.message)+' '),
        link('구매 정보 확인·다시 입력',registration),document.createTextNode('  '),link('학습 시작',second?'/second':'/'));
      info.style.display='block';
      info.setAttribute('role','alert');
      f.querySelector('button[type=submit]').hidden=true;
      f.onsubmit=e=>e.preventDefault();
      info.scrollIntoView({block:'nearest'});
      return false;
    }
  }
  window.WayPass={joinBuyer,shop,registration};
  const banner=make('aside',null,'wx-passbar');
  banner.setAttribute('aria-label','이용권 혜택과 샘플');
  const inner=make('div',null,'wx-passbar-inner');
  const meta=make('div',null,'wx-pass-meta');
  const volume=make('strong',second?'산업안전지도사 2차 · 건설·기계·전기·화공':'1차 기출 14년치 · 총 2,370문항');
  if (/^\/(?:exam2|dashboard2)(?:\.|$)/.test(here)) volume.textContent='2차 기출 14년치 · 총 439문항';
  const benefit=make('span','이용권을 구매하면 오답노트·북마크·개인 학습현황을 제공해요.');
  meta.append(volume,benefit);
  const actions=make('div',null,'wx-pass-actions');
  const sample=link('샘플 풀기',sampleURL,'wx-try');
  if (/^\/(?:exam2|dashboard2)(?:\.|$)/.test(here)) sample.href='/exam2.html';
  const register=link('구매자 등록',registration,'wx-register');
  const buy=link('1년 이용권 구매하기',second?'https://smartstore.naver.com/sub-note/products/13939535108':shop,'wx-go');
  
  actions.append(sample,register,buy);
  inner.append(meta,actions);banner.append(inner);
  async function reflectAccess() {
    try {
      const r=await fetch('/api/me',{cache:'no-store'});
      if (!r.ok) throw Error();
      const {user}=await r.json();
      if(!user && second && register.dataset.signup && !form) register.href=register.dataset.signup;
      const entitled=user?.is_admin || (user?.isPremiumActive && (!second || user.examTrack==='2'));
      if(entitled&&!user.isTrial || user?.is_admin){banner.remove();return;}
      if(entitled&&user.isTrial){
        volume.textContent='프리미엄 체험 '+user.trialDaysRemaining+'일 남음';
        benefit.textContent='구매하셨다면 구매 아이디를 입력해 주세요.';
        sample.hidden=true;
      }
    } catch { /* Public lessons still work during an account lookup failure. */ }
    if (!banner.isConnected) document.body.prepend(banner);
    new ResizeObserver(()=>document.documentElement.style.setProperty("--wx-pass-height",banner.offsetHeight+"px")).observe(banner);
  }
  reflectAccess();
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
})();
