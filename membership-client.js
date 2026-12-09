(() => {
  const area = document.querySelector('#membership');
  if (!area) return;
  const status = area.querySelector('.wx-member-status');
  const forms = area.querySelectorAll('.wx-request-form');
  const siteNames = {
    health: '산업보건지도사', safety: '산업안전지도사', cpla: '공인노무사',
    appraiser: '감정평가사', fire: '소방시설관리사', tax: '세무사',
    welfare: '사회복지사 1급', realtor: '공인중개사', house: '주택관리사보',
  };
  const siteKey = location.hostname.split('.')[0];
  const siteName = siteNames[siteKey];
  if (siteName) {
    const share = document.createElement('div');
    share.className = 'wx-sns-share';
    const heading = document.createElement('div');
    heading.className = 'wx-sns-share-head';
    const title = document.createElement('strong');title.textContent = 'SNS 소개글';
    const copy = document.createElement('button');copy.type = 'button';copy.textContent = '소개글 복사';
    heading.append(title, copy);
    const draft = document.createElement('textarea');
    draft.setAttribute('aria-label', 'SNS 소개글');draft.rows = 10;
    draft.value = `${siteName} 기출 공부에 활용할 수 있는 WayExam을 공유합니다.\n\n` +
      `• 과목별·연도별로 기출문제 풀기\n` +
      `• 출제 키워드로 필요한 문제 찾기\n` +
      `• 정답과 해설을 확인하며 복습하기\n` +
      `• 오답노트·북마크로 다시 풀 문제 모으기\n` +
      `• 유료 이용권으로 전 회차 풀이와 학습현황 확인하기\n\n` +
      `일부 기출은 가입 없이 먼저 풀어볼 수 있습니다.\n` +
      `https://${siteKey}.wayexam.com/\n\n` +
      `SNS 공유 혜택으로 이용기간 1개월을 제공받을 수 있습니다.\n` +
      `#${siteName.replace(/\s/g, '')} #기출문제 #WayExam`;
    const feedback = document.createElement('span');feedback.className = 'wx-sns-copy-status';feedback.setAttribute('role', 'status');
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(draft.value);feedback.textContent = '소개글을 복사했습니다. SNS에 붙여넣어 주세요.'; }
      catch { draft.focus();draft.select();feedback.textContent = '소개글을 선택했습니다. 복사한 뒤 SNS에 붙여넣어 주세요.'; }
    });
    share.append(heading, draft, feedback);
    area.querySelector('.wx-benefits').append(share);
  }
  let member = null;
  let ready;
  const say = text => { status.textContent = text; };
  ready = (async () => {
    try {
      const me = await (await fetch('/api/me', {cache:'no-store'})).json();
      if (!me.user) return;
      const r = await fetch('/api/membership', {cache:'no-store'});
      const data = await r.json();
      if (!r.ok) throw new Error(data.error);
      member = data;
      area.querySelector('.wx-member-account').textContent = '가입 이메일 ' + member.email;
      const referrer = area.querySelector('[name=referrerEmail]');
      if (referrer) { referrer.value = member.referrerEmail; referrer.readOnly = !!member.referrerEmail; }
      const count = area.querySelector('.wx-referral-count');
      count.textContent = '추천 혜택 ' + member.referralCount + ' / 6명';
      if (me.user.is_admin) area.querySelector('.wx-admin-link').hidden = false;
      const history = area.querySelector('.wx-request-history');
      const labels = {pending:'확인 중',approved:'적용 완료',rejected:'확인 보류'};
      history.textContent = member.requests.slice(0,3).map(r => (r.kind === 'purchase' ? '이용권 등록' : 'SNS 공유') + ' · ' + labels[r.status]).join(' / ');
    } catch (error) { say(error.message || '가입 정보를 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.'); }
  })();
  area.querySelector('[data-copy-email]').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText('songodinfo1@gmail.com'); area.querySelector('.wx-copy-status').textContent='이메일을 복사했습니다.'; }
    catch { area.querySelector('.wx-copy-status').textContent='songodinfo1@gmail.com을 길게 눌러 복사해 주세요.'; }
  });
  area.querySelectorAll('[data-request-kind]').forEach(button => button.addEventListener('click', async () => {
    await ready;
    if (!member) {
      status.replaceChildren(document.createTextNode('가입 후 신청할 수 있습니다. '));
      for (const [href,label] of [['/login.html','로그인'],['/signup.html','회원가입']]) {
        const link=document.createElement('a');link.href=href;link.textContent=label;status.append(link,document.createTextNode(' '));
      }
      return;
    }
    forms.forEach(form => { form.hidden = form.dataset.kind !== button.dataset.requestKind; });
    area.querySelector('.wx-request-form:not([hidden]) input').focus();
    say('가입 이메일은 자동으로 전달됩니다.');
  }));
  forms.forEach(form => form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!member || !form.reportValidity()) return;
    const button = form.querySelector('button[type=submit]');button.disabled=true;say('신청을 보내는 중입니다.');
    try {
      const body = Object.fromEntries(new FormData(form));body.kind=form.dataset.kind;
      const response=await fetch('/api/membership/requests',{method:'POST',headers:{'Content-Type':'application/json','X-Membership-CSRF':member.csrf},body:JSON.stringify(body)});
      const result=await response.json();
      if (!response.ok) throw new Error(result.error);
      if (result.duplicate) say(result.status==='approved'?'이미 적용된 신청입니다.':'이미 접수된 신청입니다. 확인 후 적용됩니다.');
      else say(result.emailSent?'신청과 이메일 알림이 전달되었습니다. 확인 후 적용됩니다.':'신청이 저장되었습니다. 이메일 알림 전송이 지연되어 관리자 신청함에서 확인 후 처리합니다.');
    } catch (error) { say(error.message || '연결이 끊겼습니다. 다시 시도해 주세요.'); }
    finally {button.disabled=false;}
  }));
})();
