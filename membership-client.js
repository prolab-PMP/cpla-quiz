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
    draft.value = `${siteName} 기출 공부할 때 참고할 만한 사이트예요.\n\n` +
      `과목별·연도별로 문제를 고를 수 있고, 키워드로 필요한 문제를 찾을 수 있어요. 정답과 해설도 함께 볼 수 있어서 복습하기 편한 구성이에요.\n\n` +
      `틀린 문제나 다시 보고 싶은 문제는 오답노트와 북마크로 모아둘 수 있어요. 일부 기출은 가입 없이 먼저 풀어볼 수 있으니 한번 살펴보세요.\n\n` +
      `https://${siteKey}.wayexam.com/\n\n` +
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
  function requireSignIn() {
    status.replaceChildren(document.createTextNode('등록 신청을 보내려면 로그인해 주세요. '));
    for (const [href,label] of [['/login.html','로그인'],['/signup.html','회원가입']]) {
      const link=document.createElement('a');link.href=href;link.textContent=label;status.append(link,document.createTextNode(' '));
    }
  }
  async function openRequest(kind, scroll = false) {
    forms.forEach(form => { form.hidden = form.dataset.kind !== kind; });
    const form = area.querySelector('.wx-request-form:not([hidden])');
    if (scroll) form.scrollIntoView({block:'center'});
    const target = kind === 'purchase' && form.elements.platform.value === 'kmong'
      ? form.elements.kmongId : form.querySelector('input:not([disabled]),select');
    target.focus({preventScroll:scroll});
    await ready;
    if (!member) requireSignIn();
    else say('가입 이메일은 자동으로 전달됩니다.');
  }
  area.querySelectorAll('[data-request-kind]').forEach(button => button.addEventListener('click', () => {
    openRequest(button.dataset.requestKind);
  }));
  document.querySelectorAll('.wx-buy[href="#membership"]').forEach(link => link.addEventListener('click', event => {
    event.preventDefault();
    history.replaceState(null, '', '#membership');
    openRequest('purchase', true);
  }));
  if (location.hash === '#membership') openRequest('purchase');
  forms.forEach(form => {
    if (form.dataset.kind === 'purchase') {
      const platform = form.elements.platform;
      const kmong = form.elements.kmongId;
      const order = form.elements.orderNumber;
      const updatePlatform = () => {
        const isKmong = platform.value === 'kmong';
        kmong.closest('label').hidden = !isKmong;
        kmong.disabled = !isKmong;kmong.required = isKmong;
        order.required = !isKmong;
        form.querySelector('[data-order-label]').textContent = isKmong ? '크몽 주문번호 · 선택' : '주문번호';
        order.placeholder = isKmong ? '모르면 비워두세요' : '구매처 주문번호';
      };
      platform.addEventListener('change', updatePlatform);updatePlatform();
    }
    form.querySelector('button[type=submit]').textContent = form.dataset.kind === 'purchase' ? '등록 신청 보내기' : 'SNS 확인 신청 보내기';
    const guide = document.createElement('small');
    guide.textContent = '신청하면 관리자에게 알림 메일이 자동으로 전송됩니다.';
    form.append(guide);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      await ready;
      if (!member) { requireSignIn(); return; }
      if (!form.reportValidity()) return;
      const body = Object.fromEntries(new FormData(form));body.kind=form.dataset.kind;
      const button = form.querySelector('button[type=submit]');button.disabled=true;
      say('신청을 저장하는 중입니다.');
      try {
        const response=await fetch('/api/membership/requests',{method:'POST',headers:{'Content-Type':'application/json','X-Membership-CSRF':member.csrf},body:JSON.stringify(body)});
        const result=await response.json();
        if (!response.ok) throw new Error(result.error);
        if (result.status === 'approved') {
          say('이미 적용된 신청입니다.');
          return;
        }
        say(result.emailSent
          ? '등록 신청을 접수했고 관리자에게 알림 메일을 보냈습니다.'
          : '등록 신청을 접수했습니다. 알림 메일은 자동 재시도 중이며 다시 신청하지 않아도 됩니다.');
        const history = area.querySelector('.wx-request-history');
        history.textContent = (body.kind === 'purchase' ? '이용권 등록' : 'SNS 공유') + ' · 확인 중';
      } catch (error) {
        say(error.message || '연결이 끊겼습니다. 다시 시도해 주세요.');
      } finally {button.disabled=false;}
    });
  });
})();

