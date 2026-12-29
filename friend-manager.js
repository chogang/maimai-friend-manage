(() => {
  document.currentScript?.remove();

  const BASE_URL = 'https://maimaidx-eng.com/maimai-mobile/friend/';
  const CACHE_KEY = 'mm_fm_activity_cache_v1';
  const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
  const LIST_PAGE_DELAY_MS = 350;
  const DETAIL_DELAY_MS = 400;
  const BATCH_SIZE = 25;
  const BATCH_COOLDOWN_MS = 2000;
  const RETRY_DELAY_MS = 2500;
  const MAX_CONSECUTIVE_ERRORS = 3;

  if (location.hostname !== 'maimaidx-eng.com') {
    if (confirm('maimai DX NET에서 실행해야 합니다. 친구 목록 페이지로 이동할까요?')) {
      location.href = BASE_URL;
    }
    return;
  }

  const existing = document.getElementById('mm-fm');
  if (existing) {
    existing.__stop?.();
    existing.remove();
    return;
  }

  let stopped = false;
  let running = false;
  let deleting = false;
  let activeController = null;
  let sleepTimer = null;
  let sleepResolver = null;
  let friends = [];
  let friendMap = new Map();
  let totalPages = 1;
  let loadedPage = 0;
  let reqCount = 0;
  let sortBy = 'act';
  let sortDir = 'desc';
  let query = '';
  let hideSpecial = false;

  const sleep = (ms) => new Promise((resolve) => {
    if (ms <= 0 || stopped) {
      resolve();
      return;
    }
    sleepResolver = resolve;
    sleepTimer = setTimeout(() => {
      sleepTimer = null;
      sleepResolver = null;
      resolve();
    }, ms);
  });

  const cancelPendingSleep = () => {
    if (sleepTimer) {
      clearTimeout(sleepTimer);
      sleepTimer = null;
    }
    if (sleepResolver) {
      const r = sleepResolver;
      sleepResolver = null;
      r();
    }
  };

  const jitter = (base, spread) => base + Math.floor(Math.random() * spread);

  const loadCache = () => {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return {};
      const now = Date.now();
      const valid = {};
      for (const [idx, entry] of Object.entries(parsed)) {
        if (entry && typeof entry.cachedAt === 'number' && now - entry.cachedAt < CACHE_TTL_MS) {
          valid[idx] = entry;
        }
      }
      return valid;
    } catch {
      return {};
    }
  };

  const saveCache = (cacheObj) => {
    try {
      const now = Date.now();
      const valid = {};
      for (const [idx, entry] of Object.entries(cacheObj)) {
        if (entry && typeof entry.cachedAt === 'number' && now - entry.cachedAt < CACHE_TTL_MS) {
          valid[idx] = entry;
        }
      }
      localStorage.setItem(CACHE_KEY, JSON.stringify(valid));
    } catch {
      // Ignore storage quota or private-mode errors
    }
  };

  const clearCache = () => {
    try {
      localStorage.removeItem(CACHE_KEY);
    } catch {
      // Ignore storage errors
    }
  };

  let cache = loadCache();

  const detectError = (res, html) => {
    if (res.status === 429) {
      return { type: 'rate_limit', code: '429' };
    }
    const match = String(html || '').match(/ERROR\s*CODE\s*[:：]?\s*(\d+)/i);
    const code = match ? match[1] : '';
    if (code === '200001' || /too many access/i.test(html || '')) {
      return { type: 'rate_limit', code: code || '200001' };
    }
    const finalUrl = res.url || '';
    let foreignHost = false;
    if (finalUrl) {
      try {
        foreignHost = new URL(finalUrl, location.href).hostname !== 'maimaidx-eng.com';
      } catch {
        foreignHost = false;
      }
    }
    if (finalUrl.includes('common_auth') || foreignHost) {
      return { type: 'auth', code };
    }
    if (finalUrl.includes('/error/') || code || !res.ok) {
      return { type: 'error', code: code || String(res.status) };
    }
    return null;
  };
  const esc = (str) =>
    String(str ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));

  const formatRelTime = (ts) => {
    if (ts <= 0) return '';
    const days = Math.floor((Date.now() - ts) / 86400000);
    if (days <= 0) {
      const hours = Math.max(0, Math.floor((Date.now() - ts) / 3600000));
      return hours <= 0 ? '방금 전' : `${hours}시간 전`;
    }
    return `${days}일 전`;
  };

  const root = document.createElement('div');
  root.id = 'mm-fm';
  root.__stop = () => {
    stopped = true;
    activeController?.abort();
    cancelPendingSleep();
  };

  root.innerHTML = `
    <style>
      #mm-fm {
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        background: rgba(15, 23, 42, .72);
        display: flex;
        justify-content: center;
        align-items: flex-start;
        padding: 12px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        font-size: 13px;
        color: #0f172a;
        box-sizing: border-box;
      }
      #mm-fm * { box-sizing: border-box; }
      #mm-fm .bx {
        width: min(680px, calc(100vw - 24px));
        max-height: calc(100vh - 24px);
        background: #fff;
        border-radius: 12px;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        box-shadow: 0 20px 50px rgba(0, 0, 0, .35);
      }
      #mm-fm .hd {
        padding: 11px 14px;
        background: #1e293b;
        color: #fff;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      #mm-fm .hd b { font-size: 15px; }
      #mm-fm .hd button {
        background: #334155;
        color: #fff;
        border: 0;
        border-radius: 6px;
        padding: 4px 10px;
        cursor: pointer;
        font-size: 12px;
      }
      #mm-fm .br {
        padding: 9px 12px;
        background: #f8fafc;
        border-bottom: 1px solid #e2e8f0;
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        align-items: center;
      }
      #mm-fm .br button {
        border: 1px solid #cbd5e1;
        background: #fff;
        color: #1e293b;
        border-radius: 6px;
        padding: 5px 9px;
        cursor: pointer;
        font-size: 12px;
        font-weight: 600;
      }
      #mm-fm .br button.on {
        background: #2563eb;
        color: #fff;
        border-color: #2563eb;
      }
      #mm-fm .br input[type=text] {
        flex: 1;
        min-width: 110px;
        border: 1px solid #cbd5e1;
        border-radius: 6px;
        padding: 5px 8px;
        font-size: 12px;
      }
      #mm-fm .br label {
        display: flex;
        align-items: center;
        gap: 4px;
        font-size: 12px;
        color: #475569;
        cursor: pointer;
        user-select: none;
      }
      #mm-fm .st {
        padding: 6px 12px;
        background: #eff6ff;
        color: #1d4ed8;
        font-size: 12px;
        border-bottom: 1px solid #dbeafe;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
      }
      #mm-fm .st.warn {
        background: #fef2f2;
        color: #b91c1c;
        border-bottom-color: #fecaca;
      }
      #mm-fm .st-actions {
        display: flex;
        gap: 6px;
        flex-shrink: 0;
      }
      #mm-fm .st button {
        border: 1px solid #93c5fd;
        background: #fff;
        color: #1d4ed8;
        border-radius: 4px;
        padding: 2px 8px;
        font-size: 11px;
        cursor: pointer;
      }
      #mm-fm .st.warn button {
        border-color: #fca5a5;
        color: #b91c1c;
      }
      #mm-fm .ls {
        overflow: auto;
        flex: 1;
        padding: 8px 10px;
        display: flex;
        flex-direction: column;
        gap: 6px;
        background: #f1f5f9;
      }
      #mm-fm .rw {
        background: #fff;
        border: 1px solid #e2e8f0;
        border-radius: 8px;
        padding: 8px 10px;
        display: flex;
        align-items: center;
        gap: 9px;
      }
      #mm-fm .av {
        width: 40px;
        height: 40px;
        border-radius: 6px;
        object-fit: cover;
        flex-shrink: 0;
        background: #e2e8f0;
      }
      #mm-fm .in { flex: 1; min-width: 0; }
      #mm-fm .tp {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-wrap: wrap;
      }
      #mm-fm .nm {
        font-weight: 700;
        color: #0f172a;
        text-decoration: none;
        font-size: 13px;
      }
      #mm-fm .nm:hover { text-decoration: underline; }
      #mm-fm .rt {
        background: #f1f5f9;
        color: #334155;
        border-radius: 4px;
        padding: 1px 6px;
        font-weight: 700;
        font-size: 11px;
      }
      #mm-fm .bg {
        border-radius: 4px;
        padding: 1px 5px;
        font-size: 10px;
        font-weight: 700;
      }
      #mm-fm .fv { background: #fef3c7; color: #b45309; }
      #mm-fm .rv { background: #fee2e2; color: #b91c1c; }
      #mm-fm .ac {
        margin-top: 3px;
        font-size: 11px;
        color: #475569;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      #mm-fm .ac b { color: #0f172a; }
      #mm-fm .dl {
        background: #ef4444;
        color: #fff;
        border: 0;
        border-radius: 6px;
        padding: 6px 10px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        flex-shrink: 0;
      }
      #mm-fm .dl:disabled {
        opacity: .5;
        cursor: not-allowed;
      }
    </style>
    <div class="bx">
      <div class="hd">
        <b>maimai 친구 관리</b>
        <button id="mm-x">닫기</button>
      </div>
      <div class="br">
        <button id="mm-a" class="on">최근 활동 ↓</button>
        <button id="mm-r">레이팅 ↓</button>
        <input id="mm-q" type="text" placeholder="이름 검색...">
        <label><input id="mm-h" type="checkbox">★/RIVAL 제외</label>
      </div>
      <div class="st" id="mm-st">
        <span id="mm-s">친구 목록 불러오는 중...</span>
        <span class="st-actions">
          <button id="mm-c" style="display:none">이어서 조회</button>
          <button id="mm-f" style="display:none">새로고침</button>
          <button id="mm-p">중지</button>
        </span>
      </div>
      <div class="ls" id="mm-l"></div>
    </div>
  `;
  document.body.appendChild(root);

  const $ = (id) => root.querySelector(`#${id}`);
  const statusBarEl = $('mm-st');
  const statusEl = $('mm-s');
  const resumeBtn = $('mm-c');
  const refreshBtn = $('mm-f');
  const stopBtn = $('mm-p');
  const listEl = $('mm-l');
  const actBtn = $('mm-a');
  const rateBtn = $('mm-r');

  const setStatus = (text, { warn = false, showStop = false, showResume = false, showRefresh = false } = {}) => {
    statusEl.textContent = text;
    statusBarEl.className = warn ? 'st warn' : 'st';
    stopBtn.style.display = showStop ? '' : 'none';
    resumeBtn.style.display = showResume ? '' : 'none';
    refreshBtn.style.display = showRefresh ? '' : 'none';
  };

  $('mm-x').onclick = () => {
    stopped = true;
    activeController?.abort();
    cancelPendingSleep();
    root.remove();
  };
  stopBtn.onclick = () => {
    stopped = true;
    activeController?.abort();
    cancelPendingSleep();
    stopBtn.style.display = 'none';
  };

  const updateSortButtons = () => {
    actBtn.className = sortBy === 'act' ? 'on' : '';
    rateBtn.className = sortBy === 'rate' ? 'on' : '';
    actBtn.textContent = `최근 활동 ${sortBy === 'act' ? (sortDir === 'desc' ? '↓' : '↑') : '↓'}`;
    rateBtn.textContent = `레이팅 ${sortBy === 'rate' ? (sortDir === 'desc' ? '↓' : '↑') : '↓'}`;
  };

  actBtn.onclick = () => {
    sortDir = sortBy === 'act' ? (sortDir === 'desc' ? 'asc' : 'desc') : 'desc';
    sortBy = 'act';
    updateSortButtons();
    render();
  };
  rateBtn.onclick = () => {
    sortDir = sortBy === 'rate' ? (sortDir === 'desc' ? 'asc' : 'desc') : 'desc';
    sortBy = 'rate';
    updateSortButtons();
    render();
  };
  $('mm-q').oninput = (e) => {
    query = e.target.value.trim().toLowerCase();
    render();
  };
  $('mm-h').onchange = (e) => {
    hideSpecial = e.target.checked;
    render();
  };

  const render = () => {
    const prevScroll = listEl.scrollTop;
    const filtered = friends
      .filter((f) => (!hideSpecial || (!f.fav && !f.riv)) && (!query || f.name.toLowerCase().includes(query)))
      .sort((a, b) => {
        if (sortBy === 'act') {
          if (sortDir === 'desc') return (b.ts - a.ts) || (b.rating - a.rating);
          const va = a.ts < 0 ? Infinity : a.ts;
          const vb = b.ts < 0 ? Infinity : b.ts;
          return (va - vb) || (a.rating - b.rating);
        }
        return sortDir === 'desc'
          ? (b.rating - a.rating) || (b.ts - a.ts)
          : (a.rating - b.rating) || (a.ts - b.ts);
      });

    if (!filtered.length) {
      listEl.innerHTML = '<div style="padding:24px;text-align:center;color:#64748b">표시할 친구가 없습니다.</div>';
      return;
    }

    listEl.innerHTML = filtered
      .map((f) => {
        const actHtml = !f.loaded
          ? '활동 조회 대기...'
          : f.err
            ? '<span style="color:#dc2626">조회 실패</span>'
            : f.ts > 0
              ? `<b>${esc(f.date)}</b> (${esc(formatRelTime(f.ts))}) · ${esc(f.text)}`
              : '<span style="color:#94a3b8">활동 기록 없음</span>';

        return `
          <div class="rw">
            <img class="av" src="${esc(f.icon)}" alt="">
            <div class="in">
              <div class="tp">
                <a class="nm" href="${BASE_URL}friendDetail/?idx=${encodeURIComponent(f.idx)}" target="_blank" rel="noopener">${esc(f.name)}</a>
                <span class="rt">R ${f.rating}</span>
                ${f.fav ? '<span class="bg fv">★ 즐겨찾기</span>' : ''}
                ${f.riv ? '<span class="bg rv">RIVAL</span>' : ''}
              </div>
              <div class="ac" title="${esc(f.text)}">${actHtml}</div>
            </div>
            <button class="dl" data-d="${esc(f.idx)}">삭제</button>
          </div>
        `;
      })
      .join('');
    listEl.scrollTop = prevScroll;
  };

  listEl.onclick = async (e) => {
    const btn = e.target.closest('button[data-d]');
    if (!btn || btn.disabled) return;
    const f = friends.find((x) => x.idx === btn.dataset.d);
    if (!f) return;

    const warn = (f.fav ? '★ 즐겨찾기 친구입니다!\n' : '') + (f.riv ? 'RIVAL 친구입니다!\n' : '');
    const actInfo = f.ts > 0 ? `${f.date} (${formatRelTime(f.ts)})` : f.ts === 0 ? '활동 없음' : '미조회';
    if (!confirm(`${warn}[${f.name}] (Rating: ${f.rating} / 최근 활동: ${actInfo})\n정말 친구를 삭제할까요?`)) {
      return;
    }

    btn.disabled = true;
    btn.textContent = '삭제중...';
    deleting = true;

    const haltOnRateLimit = () => {
      stopped = true;
      activeController?.abort();
      cancelPendingSleep();
      setStatus(
        '접속 제한(ERROR CODE: 200001) 감지 — 즉시 중단했습니다. 5~15분 후 \'이어서 조회\'를 눌러주세요.',
        { warn: true, showResume: true, showRefresh: true }
      );
    };

    try {
      const detailUrl = `${BASE_URL}friendDetail/?idx=${encodeURIComponent(f.idx)}`;
      const res1 = await fetch(detailUrl, { credentials: 'same-origin', cache: 'no-store' });
      const html1 = await res1.text();
      const err1 = detectError(res1, html1);
      if (err1) {
        if (err1.type === 'rate_limit') {
          haltOnRateLimit();
          throw new Error(`접속 제한(ERROR CODE: ${err1.code})이 발생했습니다. 잠시 후 다시 시도해주세요.`);
        }
        if (err1.type === 'auth') {
          throw new Error('로그인이 필요하거나 세션이 만료되었습니다.');
        }
        throw new Error('세션 만료 또는 상세 페이지 오류');
      }

      const doc1 = new DOMParser().parseFromString(html1, 'text/html');
      const form1 = doc1.querySelector('form[action*="/friendDetail/drop"]');
      if (!form1) {
        throw new Error('삭제 폼을 찾지 못했습니다.');
      }

      const postForm = async (formEl) => {
        const action = new URL(formEl.getAttribute('action') || `${BASE_URL}friendDetail/drop/`, location.href).href;
        const body = new URLSearchParams();
        formEl.querySelectorAll('input[name]').forEach((input) => body.append(input.name, input.value));
        const submitBtn = formEl.querySelector('button[type="submit"][name]');
        if (submitBtn) body.append(submitBtn.name, submitBtn.value);

        const res = await fetch(action, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        });
        return { res, html: await res.text(), action };
      };

      let result = await postForm(form1);
      const errPost1 = detectError(result.res, result.html);
      if (errPost1) {
        if (errPost1.type === 'rate_limit') {
          haltOnRateLimit();
          throw new Error(`접속 제한(ERROR CODE: ${errPost1.code})이 발생했습니다. 잠시 후 다시 시도해주세요.`);
        }
        if (errPost1.type === 'auth') {
          throw new Error('로그인이 필요하거나 세션이 만료되었습니다.');
        }
        throw new Error('삭제 요청 거부 (ERROR CODE)');
      }

      const doc2 = new DOMParser().parseFromString(result.html, 'text/html');
      const form2 = doc2.querySelector('form[action*="drop"]');
      if (form2 && form2.querySelector('input[name="token"]')) {
        const act2 = new URL(form2.getAttribute('action') || '', result.res.url).href;
        if (act2 === result.action && result.res.url === detailUrl) {
          throw new Error('삭제가 처리되지 않았습니다.');
        }
        result = await postForm(form2);
        const errPost2 = detectError(result.res, result.html);
        if (errPost2) {
          if (errPost2.type === 'rate_limit') {
            haltOnRateLimit();
            throw new Error(`접속 제한(ERROR CODE: ${errPost2.code})이 발생했습니다. 잠시 후 다시 시도해주세요.`);
          }
          if (errPost2.type === 'auth') {
            throw new Error('로그인이 필요하거나 세션이 만료되었습니다.');
          }
          throw new Error('삭제 확인 요청 거부 (ERROR CODE)');
        }
      }

      delete cache[f.idx];
      saveCache(cache);
      friendMap.delete(f.idx);
      friends = friends.filter((x) => x.idx !== f.idx);
      statusEl.textContent = `총 ${friends.length}명 (삭제 완료: ${f.name})`;
      render();
    } catch (err) {
      alert(`삭제 실패: ${err.message}`);
      btn.disabled = false;
      btn.textContent = '삭제';
    } finally {
      deleting = false;
    }
  };

  const parseFriendList = (doc) => {
    const items = [];
    doc.querySelectorAll('.see_through_block').forEach((el) => {
      const idx = el.querySelector('form[action*="/friend/friendDetail/"] input[name="idx"]')?.value;
      if (!idx) return;
      items.push({
        idx,
        name: (el.querySelector('.name_block')?.textContent || '').trim(),
        rating: parseInt((el.querySelector('.rating_block')?.textContent || '0').replace(/\D/g, ''), 10) || 0,
        icon: el.querySelector('img.w_112')?.getAttribute('src') || '',
        fav: !!el.querySelector('.friend_favorite_icon'),
        riv: !!el.querySelector('form[action*="/friend/rivalOff/"]'),
        ts: -1,
        date: '',
        text: '',
        loaded: false,
        err: false,
      });
    });
    return items;
  };

  const applyCacheToFriend = (f) => {
    const entry = cache[f.idx];
    if (entry && typeof entry.cachedAt === 'number' && Date.now() - entry.cachedAt < CACHE_TTL_MS) {
      f.ts = entry.ts;
      f.date = entry.date;
      f.text = entry.text;
      f.loaded = true;
      f.err = false;
      f.cached = true;
    }
  };

  const countDone = () => friends.filter((f) => f.loaded && !f.err).length;

  const waitBeforeRequest = async (delayMs, progressLabel) => {
    while (deleting && !stopped) {
      await sleep(200);
    }
    if (stopped) return;
    if (reqCount > 0 && reqCount % BATCH_SIZE === 0) {
      const prefix = progressLabel ? `${progressLabel} — ` : '';
      setStatus(`${prefix}요청 제한 방지 대기 중... (${BATCH_COOLDOWN_MS / 1000}초)`, { showStop: true });
      await sleep(BATCH_COOLDOWN_MS);
    } else if (delayMs > 0) {
      await sleep(delayMs);
    }
  };

  const runFetch = async ({ forceRefresh = false } = {}) => {
    if (running) return;
    running = true;
    stopped = false;
    activeController = new AbortController();
    let haltedByError = false;

    if (forceRefresh) {
      clearCache();
      cache = {};
      friendMap = new Map();
      friends = [];
      loadedPage = 0;
      totalPages = 1;
    }

    try {
      // Phase 1: Friend list pagination
      if (loadedPage < totalPages) {
        if (loadedPage === 0) {
          setStatus('친구 목록 불러오는 중...', { showStop: true });
          let doc0 = null;
          const canReuseDom =
            !forceRefresh &&
            location.pathname === '/maimai-mobile/friend/' &&
            !location.search &&
            !document.body?.textContent?.includes('ERROR CODE') &&
            !!document.querySelector('.see_through_block, form[action*="/friend/pages/"]');

          if (canReuseDom) {
            doc0 = document;
          } else {
            const res0 = await fetch(BASE_URL, {
              credentials: 'same-origin',
              cache: 'no-store',
              signal: activeController.signal,
            });
            reqCount++;
            const html0 = await res0.text();
            const err0 = detectError(res0, html0);
            if (err0) {
              haltedByError = true;
              stopped = true;
              if (err0.type === 'rate_limit') {
                setStatus(
                  `접속 제한(ERROR CODE: ${err0.code}) 감지 — 즉시 중단했습니다. 5~15분 후 '이어서 조회'를 눌러주세요.`,
                  { warn: true, showResume: true, showRefresh: true }
                );
              } else if (err0.type === 'auth') {
                setStatus('로그인이 필요하거나 세션이 만료되었습니다. 다시 로그인 후 실행해주세요.', { warn: true });
              } else {
                setStatus(`친구 목록 조회 오류 (CODE: ${err0.code})`, { warn: true, showResume: true, showRefresh: true });
              }
              return;
            }
            doc0 = new DOMParser().parseFromString(html0, 'text/html');
          }

          const pager = doc0.querySelector('form[action*="/friend/pages/"]');
          totalPages = pager ? (parseInt((pager.textContent.match(/\/\s*(\d+)/) || [])[1], 10) || 1) : 1;

          parseFriendList(doc0).forEach((f) => {
            if (!forceRefresh) applyCacheToFriend(f);
            friendMap.set(f.idx, f);
          });
          friends = [...friendMap.values()];
          loadedPage = 1;
          setStatus(`친구 목록 불러오는 중... (1/${totalPages} 페이지, ${friends.length}명)`, { showStop: true });
          render();
        }

        for (let p = loadedPage + 1; p <= totalPages && !stopped; p++) {
          await waitBeforeRequest(jitter(LIST_PAGE_DELAY_MS, 150), `친구 목록 (${loadedPage}/${totalPages} 페이지)`);
          if (stopped) break;

          const resP = await fetch(`${BASE_URL}pages/?idx=${p}`, {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: activeController.signal,
          });
          reqCount++;
          const htmlP = await resP.text();
          const errP = detectError(resP, htmlP);
          if (errP) {
            haltedByError = true;
            stopped = true;
            if (errP.type === 'rate_limit') {
              setStatus(
                `접속 제한(ERROR CODE: ${errP.code}) 감지 — 즉시 중단했습니다. 5~15분 후 '이어서 조회'를 눌러주세요. (목록 ${loadedPage}/${totalPages} 페이지)`,
                { warn: true, showResume: true, showRefresh: true }
              );
            } else if (errP.type === 'auth') {
              setStatus('로그인이 필요하거나 세션이 만료되었습니다. 다시 로그인 후 실행해주세요.', { warn: true });
            } else {
              setStatus(`친구 목록 조회 오류 (CODE: ${errP.code}) — (목록 ${loadedPage}/${totalPages} 페이지)`, {
                warn: true,
                showResume: true,
                showRefresh: true,
              });
            }
            return;
          }

          const docP = new DOMParser().parseFromString(htmlP, 'text/html');
          parseFriendList(docP).forEach((f) => {
            if (!friendMap.has(f.idx)) {
              if (!forceRefresh) applyCacheToFriend(f);
              friendMap.set(f.idx, f);
            }
          });
          friends = [...friendMap.values()];
          loadedPage = p;
          setStatus(`친구 목록 불러오는 중... (${p}/${totalPages} 페이지, ${friends.length}명)`, { showStop: true });
          render();
        }
      }

      if (stopped) {
        if (!haltedByError) {
          setStatus(`중지됨 (${countDone()}/${friends.length}명 완료)`, { showResume: true, showRefresh: true });
        }
        return;
      }

      // Phase 2: Sequential friend detail fetching (concurrency = 1)
      let consecutiveErrors = 0;

      for (const f of friends) {
        if (stopped) break;
        if (f.loaded && !f.err) continue;

        await waitBeforeRequest(
          reqCount > 0 ? jitter(DETAIL_DELAY_MS, 150) : 0,
          `활동 기록 조회 중... (${countDone()}/${friends.length}명)`
        );
        if (stopped) break;

        let ok = false;
        for (let attempt = 0; attempt < 2 && !ok && !stopped; attempt++) {
          try {
            const resD = await fetch(`${BASE_URL}friendDetail/?idx=${encodeURIComponent(f.idx)}`, {
              credentials: 'same-origin',
              cache: 'no-store',
              signal: activeController.signal,
            });
            reqCount++;
            const htmlD = await resD.text();
            const errD = detectError(resD, htmlD);
            if (errD) {
              if (errD.type === 'rate_limit') {
                haltedByError = true;
                stopped = true;
                setStatus(
                  `접속 제한(ERROR CODE: ${errD.code}) 감지 — 즉시 중단했습니다. 5~15분 후 '이어서 조회'를 눌러주세요. (${countDone()}/${friends.length}명 완료)`,
                  { warn: true, showResume: true, showRefresh: true }
                );
                render();
                return;
              }
              if (errD.type === 'auth') {
                haltedByError = true;
                stopped = true;
                setStatus('로그인이 필요하거나 세션이 만료되었습니다. 다시 로그인 후 실행해주세요.', { warn: true });
                render();
                return;
              }
              throw new Error(`Detail error (${errD.code})`);
            }

            const docD = new DOMParser().parseFromString(htmlD, 'text/html');
            if (!docD.querySelector('.name_block')) throw new Error('Invalid detail page');

            let bestTs = 0;
            let bestDate = '';
            let bestText = '';

            docD.querySelectorAll('.town_block .p_10.t_l').forEach((row) => {
              const raw = (row.querySelector('.f_11.blue')?.textContent || row.textContent || '').trim();
              const m = raw.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/);
              if (!m) return;
              const ts = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 9, +m[5]);
              if (ts > bestTs) {
                bestTs = ts;
                bestDate = `${m[1]}/${m[2].padStart(2, '0')}/${m[3].padStart(2, '0')} ${m[4].padStart(2, '0')}:${m[5]}`;
                bestText = (row.querySelector('.f_13')?.textContent || '').replace(/\s+/g, ' ').trim();
              }
            });

            f.ts = bestTs;
            f.date = bestDate;
            f.text = bestText;
            f.loaded = true;
            f.err = false;
            cache[f.idx] = { ts: bestTs, date: bestDate, text: bestText, cachedAt: Date.now() };
            saveCache(cache);
            consecutiveErrors = 0;
            ok = true;
          } catch (err) {
            if (stopped || err?.name === 'AbortError') break;
            if (attempt === 0) await sleep(RETRY_DELAY_MS);
          }
        }

        if (!ok && !stopped) {
          f.err = true;
          f.loaded = true;
          consecutiveErrors++;
          if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
            haltedByError = true;
            stopped = true;
            setStatus(
              `연속 오류가 발생해 조회를 중단했습니다. 잠시 후 '이어서 조회'를 눌러주세요. (${countDone()}/${friends.length}명 완료)`,
              { warn: true, showResume: true, showRefresh: true }
            );
            render();
            return;
          }
        }

        if (!stopped) {
          setStatus(`활동 기록 조회 중... (${countDone()}/${friends.length}명)`, { showStop: true });
        }
        render();
      }

      if (!haltedByError) {
        const remaining = friends.filter((f) => !f.loaded || f.err).length;
        if (stopped) {
          setStatus(`중지됨 (${countDone()}/${friends.length}명 완료)`, {
            showResume: remaining > 0 || loadedPage < totalPages,
            showRefresh: true,
          });
        } else {
          const failedCount = friends.filter((f) => f.err).length;
          const summary = failedCount > 0
            ? `완료! 총 ${friends.length}명 (실패 ${failedCount}명)`
            : `완료! 총 ${friends.length}명`;
          setStatus(summary, {
            showResume: remaining > 0,
            showRefresh: true,
          });
        }
      }
      render();
    } catch (err) {
      if (err?.name === 'AbortError' || stopped) {
        if (!haltedByError) {
          const remaining = friends.filter((f) => !f.loaded || f.err).length;
          setStatus(`중지됨 (${countDone()}/${friends.length}명 완료)`, {
            showResume: remaining > 0 || loadedPage < totalPages,
            showRefresh: true,
          });
        }
      } else {
        setStatus(`오류: ${err.message}`, { warn: true, showResume: true, showRefresh: true });
      }
    } finally {
      running = false;
      activeController = null;
      cancelPendingSleep();
    }
  };

  resumeBtn.onclick = () => {
    runFetch({ forceRefresh: false });
  };

  refreshBtn.onclick = () => {
    if (friends.length >= 25 && !confirm(`저장된 캐시를 지우고 ${friends.length}명을 처음부터 다시 조회할까요?`)) {
      return;
    }
    runFetch({ forceRefresh: true });
  };

  runFetch({ forceRefresh: false });
})();
