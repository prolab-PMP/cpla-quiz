(() => {
  const area = document.querySelector('#membership');
  if (!area) return;
  const status = area.querySelector('.wx-member-status');
  const forms = area.querySelectorAll('.wx-request-form');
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
