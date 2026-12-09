(() => {
  function installDock() {
    // A home shortcut must never cover exam controls or appear on other pages.
    if (!['/','/index','/index.html'].includes(location.pathname) || !document.getElementById('sec-shelf')) {
      document.querySelectorAll('.study-dock,.study-dock-review').forEach(el=>el.remove());
      document.body.classList.remove('has-study-dock');
      return;
    }
    if (document.querySelector('.study-dock')) return;
    const style=document.createElement('style');
    style.textContent=`
      body.has-study-dock{padding-bottom:calc(78px + env(safe-area-inset-bottom,0px))}
      nav.study-dock{position:fixed;z-index:65;left:50%;bottom:calc(10px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:center;box-sizing:border-box;width:min(340px,calc(100% - 24px));gap:3px;padding:5px;border:1px solid #323635;border-radius:999px;background:#151717;box-shadow:0 3px 16px #0003}
      nav.study-dock :is(a,button){display:grid;place-items:center;min-width:0;min-height:44px;padding:0 5px;box-sizing:border-box;border:0;border-radius:999px;font-family:inherit;font-size:14px;font-weight:700;line-height:1.25;white-space:nowrap;text-decoration:none;color:#f6f6ef;background:transparent;cursor:pointer}
      nav.study-dock [aria-current],nav.study-dock [aria-expanded=true]{background:#f6f6ef;color:#202523}
      .study-dock-review{position:fixed;z-index:66;left:50%;bottom:calc(76px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);display:grid;grid-template-columns:1fr 1fr;width:min(340px,calc(100% - 24px));box-sizing:border-box;gap:6px;padding:8px;border:1px solid #323635;border-radius:16px;background:#151717;box-shadow:0 3px 16px #0003}
      .study-dock-review[hidden]{display:none!important}
      .study-dock-review a{display:grid;place-items:center;padding:12px 6px;min-height:44px;box-sizing:border-box;border-radius:10px;color:#202523;background:#f6f6ef;text-decoration:none;font-size:14px;font-weight:700;line-height:1.3;font-family:inherit}
      :is(.study-dock,.study-dock-review) :is(a,button):focus-visible{outline:2px solid #dba75b;outline-offset:-2px}
      @media print{nav.study-dock,.study-dock-review{display:none!important}body.has-study-dock{padding-bottom:0}}
    `;
    document.head.append(style);
    const nav=document.createElement('nav');nav.className='study-dock';nav.setAttribute('aria-label','학습 바로가기');
    for(const [key,label,href]of [['subjects','과목별','#sec-shelf'],['keywords','키워드','#keywords']]){
      const a=document.createElement('a');a.href=href;a.dataset.key=key;a.textContent=label;nav.append(a);
    }
    const toggle=document.createElement('button');toggle.type='button';toggle.textContent='오답/북마크';toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls','study-dock-review');nav.append(toggle);
    const panel=document.createElement('div');panel.id='study-dock-review';panel.className='study-dock-review';panel.hidden=true;panel.setAttribute('role','group');panel.setAttribute('aria-label','오답 및 북마크');
    for(const [label,href]of [['오답노트','/exam.html?wrong=1'],['북마크','/exam.html?bookmark=1']]){const a=document.createElement('a');a.textContent=label;a.href=href;panel.append(a);}
    const close=()=>{panel.hidden=true;toggle.setAttribute('aria-expanded','false');};
    toggle.addEventListener('click',()=>{const open=panel.hidden;panel.hidden=!open;toggle.setAttribute('aria-expanded',String(open));});
    document.addEventListener('pointerdown',e=>{if(!panel.hidden&&!nav.contains(e.target)&&!panel.contains(e.target))close();});
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!panel.hidden){close();toggle.focus();}});
    document.body.append(nav,panel);document.body.classList.add('has-study-dock');
    const topics=document.getElementById('keywords');
    function sync(){const key=topics&&topics.getBoundingClientRect().top<=Math.min(innerHeight*.5,300)?'keywords':'subjects';for(const a of nav.querySelectorAll('a')){if(a.dataset.key===key)a.setAttribute('aria-current','location');else a.removeAttribute('aria-current');}}
    let frame=0;addEventListener('scroll',()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;sync();});},{passive:true});addEventListener('resize',sync);addEventListener('hashchange',()=>{close();sync();});sync();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',installDock,{once:true});else installDock();
})();
