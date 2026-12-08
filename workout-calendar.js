const workoutCalendar = (() => {
  const element = id => document.getElementById(id);
  const root = element('game-root');
  const panel = element('workout-calendar-panel');
  const toggle = element('workout-calendar-toggle');
  const back = element('workout-calendar-close');
  const iconDate = element('workout-calendar-icon-date');
  const monthHeading = element('workout-calendar-month');
  const days = element('workout-calendar-days');
  const board = days.closest('.calendar-board');
  const showSelf = element('workout-calendar-show-self');
  const showPartner = element('workout-calendar-show-partner');
  const details = element('workout-calendar-details');
  const messages = element('workout-calendar-messages');
  const memoOpen = element('workout-calendar-memo-open');
  const memoSection = memoOpen.closest('.calendar-memo');
  const memoDialog = element('workout-calendar-memo');
  const memoInput = element('workout-calendar-memo-text');
  const memoStatus = element('workout-calendar-memo-status');
  const shareButton = element('workout-calendar-share');
  const shareStatus = element('workout-calendar-share-status');
  const sharesPanel = element('workout-calendar-shares');
  const background = [...root.children].filter(child => child !== panel && child.id !== 'family-auth');
  const monthFormat = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', timeZone: 'UTC' });
  const dateFormat = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'long', timeZone: 'UTC' });
  const numberFormat = new Intl.NumberFormat('ko-KR');
  const memoPrefix = 'moveus:calendar-memo:';
  const demoNotes = new Map();
  const commentDrafts = new Map();
  const pendingSocial = new Set();
  const reactions = [ ['heart', '❤️', '좋아요'], ['cheer', '👏', '응원해요'], ['strong', '💪', '힘내요'] ];
  const avatarImages = new Map();
  const previewOrigin = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const previewDayEight = Date.UTC(2026, 11, 1);
  let partnerHistory = { ...createStageHistory(), completedThrough: 0 };
  let selected = '';
  let filterOwner = null;
  let wheelTime = -Infinity;
  let monthWheelTime = -Infinity;
  let wheelDirection = 0;
  let wheelDistance = 0;
  let renderedShares = '';
  let renderedShareDate = '';
  let calendarSession = 0;

  function isOpen() {
    return root.classList.contains('calendar-open');
  }

  function updateIconDate(today = todayInGame()) {
    iconDate.textContent = today.slice(-2);
  }

  function memoKey(date) {
    const owner = window.moveusCloud?.calendarOwner?.();
    return owner ? `${memoPrefix}${encodeURIComponent(owner)}:${date}` : null;
  }

  function readMemo(date) {
    if (window.moveusCloud?.isDemo()) return demoNotes.get(date) ?? '';
    const key = memoKey(date);
    try {
      return key ? localStorage.getItem(key) ?? '' : '';
    } catch {
      return '';
    }
  }

  function setPartnerProgress(completed = 0, activity) {
    const history = createStageHistory();
    mergeStageActivity(activity, history);
    partnerHistory = { ...history, completedThrough: Math.max(0, Math.min(9999, Math.floor(Number(completed) || 0))) };
    refresh();
  }

  function monthRecords(firstDate, history, isOwn = false) {
    const { completedThrough, stageUnlockDays, stageReplayCounts, calendarExerciseCounts, calendarReplayCounts } = history;
    const nextMonth = new Date(firstDate);
    nextMonth.setUTCMonth(firstDate.getUTCMonth() + 1);
    const firstDay = firstDate.getTime() - CALENDAR_DAY_MS;
    const lastDay = nextMonth.getTime();
    const firstClears = new Map();
    const mayUsePreview = isOwn && previewOrigin && window.moveusCloud?.playerRole() === 'ME' && !window.moveusCloud.isDemo();
    const firstDates = new Map();
    for (const [day, unlockDate] of stageUnlockDays) {
      const time = Date.parse(unlockDate) - CALENDAR_DAY_MS;
      if (Number.isFinite(time)) firstDates.set(day, time);
    }
    if (mayUsePreview) {
      for (let day = 1; day <= Math.min(8, completedThrough); day++) {
        // 로컬 미리보기에서 날짜가 비어 있는 기존 완료 기록만 채웁니다.
        if (!firstDates.has(day)) firstDates.set(day, previewDayEight - (8 - day) * CALENDAR_DAY_MS);
      }
    }
    for (const [day, time] of firstDates) {
      if (time < firstDay || time > lastDay) continue;
      const date = new Date(time).toISOString().slice(0, 10);
      if (!firstClears.has(date)) firstClears.set(date, new Set());
      firstClears.get(date).add(day);
    }
    const datedReplays = new Map();
    for (const replays of calendarReplayCounts.values()) {
      for (const [day, count] of replays) datedReplays.set(day, (datedReplays.get(day) ?? 0) + count);
    }
    const records = [];
    for (let time = firstDay; time <= lastDay; time += CALENDAR_DAY_MS) {
      const date = new Date(time).toISOString().slice(0, 10);
      const first = firstClears.get(date) ?? new Set();
      const replays = calendarReplayCounts.get(date) ?? new Map();
      const stages = [...new Set([...first, ...replays.keys()])].sort((a, b) => a - b).map(day => ({
        day,
        first: first.has(day),
        replays: replays.get(day) ?? 0,
        undatedReplays: first.has(day) ? Math.max(0, (stageReplayCounts.get(day) ?? 0) - (datedReplays.get(day) ?? 0)) : 0,
        cumulative: (day <= completedThrough ? 1 : 0) + (stageReplayCounts.get(day) ?? 0)
      }));
      const counts = calendarExerciseCounts.get(date) ?? {};
      const reps = Object.values(counts).reduce((total, count) => total + count, 0);
      const clears = stages.reduce((total, stage) => total + Number(stage.first) + stage.replays + stage.undatedReplays, 0);
      records.push({ date, stages, counts, reps, clears, active: reps > 0 || clears > 0 });
    }
    return records.slice(1, -1).map((record, index) => ({
      ...record,
      streak: record.active && (records[index].active || records[index + 2].active),
      memo: isOwn ? readMemo(record.date) : ''
    }));
  }

  function pairedMonthRecords(firstDate) {
    const mine = monthRecords(firstDate, { ...ownStageHistory, completedThrough }, true);
    const partner = monthRecords(firstDate, partnerHistory);
    const role = window.moveusCloud?.playerRole();
    const partnerMemos = new Map((window.moveusCloud?.calendarShares() ?? [])
      .filter(share => role && share.role !== role)
      .map(share => [share.date, share.text]));
    return mine.map((record, index) => ({
      ...record,
      partner: { ...partner[index], memo: partnerMemos.get(record.date) ?? '' }
    }));
  }

  function textElement(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  }

  function renderReplayBadge(count) {
    const badge = document.createElement('canvas');
    badge.className = 'calendar-replay-badge';
    badge.setAttribute('aria-hidden', 'true');
    const ctx = badge.getContext('2d');
    const label = stageReplayBadgeLabel(count);
    const font = stageReplayBadgeFont(13);
    ctx.font = font;
    const textWidth = ctx.measureText(label).width;
    const top = Math.ceil(textWidth * .1) + 2;
    badge.width = Math.ceil(textWidth) + 10;
    badge.height = top + 17;
    ctx.font = font;
    ctx.translate(7, top);
    paintStageReplayBadge(ctx, label, 1.7);
    return badge;
  }

  function renderTodayAvatar(role) {
    if (!avatarImages.has(role)) avatarImages.set(role, getCharacterSprite(role).canvas.toDataURL());
    const avatar = document.createElement('img');
    avatar.className = 'calendar-today-avatar';
    avatar.alt = '';
    avatar.src = avatarImages.get(role);
    return avatar;
  }

  function describeTrack(record, person) {
    const { stages, reps, memo } = record;
    const parts = [];
    const replayCount = Math.max(0, ...stages.map(stage => stage.cumulative));
    if (stages.length) parts.push(`${stages.map(stage => `DAY ${stage.day}`).join(', ')} 완료`);
    if (replayCount > 1) parts.push(`누적 ${numberFormat.format(replayCount)}회`);
    if (reps) parts.push(`운동 동작 ${numberFormat.format(reps)}회`);
    if (record.streak) parts.push('연속 운동');
    if (memo) parts.push('메모 있음');
    return `${person} ${parts.join(', ') || '기록 없음'}`;
  }

  function renderTrack(record, side, avatarRole) {
    const { stages, reps, memo } = record;
    const track = textElement('span', `calendar-day-track calendar-track-${side}`, '');
    track.classList.toggle('calendar-track-recorded', reps > 0 || stages.length > 0 || Boolean(memo));
    track.classList.toggle('calendar-track-streak', record.streak);
    if (stages.length) {
      const stage = textElement('span', 'calendar-cell-stage', `DAY ${stages[0].day}`);
      if (stages.length > 1) stage.append(textElement('span', 'calendar-cell-clear-word', ` · ${stages[1].day}`));
      stage.append(textElement('span', 'calendar-cell-clear-word', ' 완료'));
      if (stages.length > 2) stage.append(textElement('span', 'calendar-cell-clear-word', ` +${stages.length - 2}`));
      track.append(stage);
    }
    if (reps) {
      const count = textElement('span', 'calendar-cell-reps', '');
      count.append(textElement('span', 'calendar-rep-word', '동작 '), `${numberFormat.format(reps)}회`);
      track.append(count);
    }
    if (memo) track.append(textElement('span', 'calendar-cell-memo', memo));
    if (avatarRole) track.append(renderTodayAvatar(avatarRole));
    const replayCount = Math.max(0, ...stages.map(stage => stage.cumulative));
    if (replayCount > 1) track.append(renderReplayBadge(replayCount));
    return track;
  }

  function visiblePeople(record, partnerName) {
    const people = [];
    if (showSelf.checked) people.push({ record, name: '나', side: 'self' });
    if (showPartner.checked) people.push({ record: record.partner, name: partnerName, side: 'partner' });
    return people;
  }

  function renderDay(record, today, role, partnerName) {
    const { date } = record;
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.dataset.date = date;
    cell.setAttribute('aria-pressed', String(date === selected));
    if (date === today) cell.setAttribute('aria-current', 'date');
    const people = visiblePeople(record, partnerName);
    cell.setAttribute('aria-label', [dateFormat.format(new Date(date)),
      ...people.map(person => describeTrack(person.record, person.name))].join(', '));
    cell.append(textElement('span', 'calendar-cell-date', String(Number(date.slice(-2)))));
    if (people.length) {
      const tracks = textElement('span', 'calendar-day-tracks', '');
      for (const person of people) {
        const avatarRole = person.side === 'self' && date === today ? role : null;
        tracks.append(renderTrack(person.record, person.side, avatarRole));
      }
      cell.append(tracks);
    }
    return cell;
  }

  function renderPersonLog(record, person, side) {
    const { stages, counts, reps } = record;
    const log = textElement('section', `calendar-person-log calendar-log-${side}`, '');
    log.setAttribute('aria-label', `${person} 운동 기록`);
    const heading = textElement('div', 'calendar-log-heading', '');
    heading.append(textElement('h4', '', person));
    if (reps) heading.append(textElement('strong', '', `총 ${numberFormat.format(reps)}회`));
    log.append(heading);
    const clears = stages.map(({ day, cumulative }) => {
      const row = textElement('li', 'calendar-clear-row', '');
      row.append(textElement('span', '', `DAY ${day} 완료`),
        textElement('strong', '', `누적 ${numberFormat.format(cumulative)}회`));
      return row;
    });
    if (clears.length) {
      const list = textElement('ul', 'calendar-clears', '');
      list.append(...clears);
      log.append(list);
    }
    const exercises = [];
    for (const [exercise, name] of Object.entries(EXERCISE_NAMES)) {
      if (!counts[exercise]) continue;
      const row = document.createElement('li');
      row.append(name, textElement('strong', '', `${numberFormat.format(counts[exercise])}회`));
      exercises.push(row);
    }
    if (exercises.length) {
      const list = textElement('ul', 'calendar-exercises', '');
      list.append(...exercises);
      log.append(list);
    }
    if (!reps && !stages.length) log.append(textElement('p', 'calendar-empty', '기록 없음'));
    return log;
  }

  function renderSelection(record, partnerName) {
    const { date, memo } = record;
    element('workout-calendar-date').textContent = dateFormat.format(new Date(date));
    element('workout-calendar-daily-logs').replaceChildren(...visiblePeople(record, partnerName).map(person =>
      renderPersonLog(person.record, person.name, person.side)));
    memoSection.classList.toggle('hidden', !showSelf.checked);
    element('workout-calendar-memo-preview').textContent = showSelf.checked ? memo : '';
    memoOpen.textContent = memo ? '나에게 남긴 글 수정' : '＋ 나에게 글 남기기';
    renderSharedNotes();
  }

  async function calendarSocialAction(button, key, action, success) {
    const date = selected;
    const role = window.moveusCloud.playerRole();
    const session = calendarSession;
    const pendingKey = `${role}-${key}`;
    if (pendingSocial.has(pendingKey)) return;
    pendingSocial.add(pendingKey);
    button.disabled = true;
    shareStatus.textContent = '';
    try {
      await action();
      if (isOpen() && calendarSession === session && selected === date) success?.();
    } catch (error) {
      if (isOpen() && calendarSession === session && selected === date) shareStatus.textContent = error.message;
    } finally {
      pendingSocial.delete(pendingKey);
      button.disabled = false;
      if (button === shareButton && isOpen()) renderSharedNotes();
    }
  }

  function renderSharedNote(share, role, partnerName) {
    const mine = share.role === role;
    const card = textElement('section', `calendar-shared-note calendar-log-${mine ? 'self' : 'partner'}`, '');
    const heading = textElement('div', 'calendar-log-heading', '');
    heading.append(textElement('h4', '', mine ? '내가 공유한 글' : role === 'MOM' ? '딸이 공유한 글' : '엄마가 공유한 글'));
    if (mine) {
      const cancel = textElement('button', 'calendar-social-button', '공유 취소');
      cancel.type = 'button';
      cancel.addEventListener('click', () => calendarSocialAction(cancel, `share-${share.date}`,
        () => window.moveusCloud.unshareCalendarNote(share.date)));
      heading.append(cancel);
    }
    card.append(heading, textElement('p', 'calendar-shared-text', share.text));
    if (mine && share.reactions.length) {
      card.append(textElement('p', 'calendar-reaction-summary', `${partnerName} ${share.reactions.map(reaction => reaction.emoji).join(' ')}`));
    } else if (!mine) {
      const controls = textElement('div', 'calendar-reaction-controls', '');
      for (const [reaction, emoji, label] of reactions) {
        const button = textElement('button', 'calendar-social-button', emoji);
        button.type = 'button';
        button.setAttribute('aria-label', label);
        button.title = label;
        button.setAttribute('aria-pressed', String(share.reactions.some(item => item.role === role && item.reaction === reaction)));
        button.addEventListener('click', () => calendarSocialAction(button, `react-${share.id}`,
          () => window.moveusCloud.reactToCalendarNote(share.id, reaction)));
        controls.append(button);
      }
      card.append(controls);
    }
    if (share.comments.length) {
      const comments = textElement('ul', 'calendar-comments', '');
      for (const comment of share.comments) {
        const row = document.createElement('li');
        row.append(textElement('strong', '', comment.role === role ? '나' : partnerName), textElement('span', '', comment.text));
        comments.append(row);
      }
      card.append(comments);
    }

    const form = textElement('form', 'calendar-comment-form', '');
    const input = document.createElement('input');
    input.type = 'text';
    input.dataset.commentShare = share.id;
    input.placeholder = '댓글 쓰기';
    input.setAttribute('aria-label', '댓글 쓰기');
    input.maxLength = 300;
    input.required = true;
    input.value = commentDrafts.get(share.id) ?? '';
    input.addEventListener('input', () => commentDrafts.set(share.id, input.value));
    const submit = textElement('button', 'calendar-social-button', '댓글 남기기');
    submit.type = 'submit';
    form.addEventListener('submit', event => {
      event.preventDefault();
      const value = input.value;
      calendarSocialAction(submit, `comment-${share.id}`, () => window.moveusCloud.commentOnCalendarNote(share.id, value), () => {
        if (value !== (commentDrafts.get(share.id) ?? value)) return;
        commentDrafts.delete(share.id);
        const field = sharesPanel.querySelector(`[data-comment-share="${share.id}"]`);
        if (field) field.value = '';
      });
    });
    form.append(input, submit);
    card.append(form);
    return card;
  }

  function renderSharedNotes() {
    if (!isOpen()) return;
    const role = window.moveusCloud?.playerRole();
    const partnerName = role === 'MOM' ? '딸' : '엄마';
    const shares = (window.moveusCloud?.calendarShares() ?? []).filter(share => share.date === selected &&
      (share.role === role ? showSelf.checked : showPartner.checked));
    const ownShare = shares.find(share => share.role === role);
    const memo = readMemo(selected).trim();
    const alreadyShared = ownShare && (!memo || memo === ownShare.text);
    shareButton.disabled = !memo || Boolean(alreadyShared) || pendingSocial.has(`${role}-share-${selected}`);
    shareButton.textContent = alreadyShared ? '공유됨' : ownShare ? '공유 글 업데이트' : '상대방에게 공유';
    const signature = JSON.stringify([selected, role, shares]);
    if (signature === renderedShares) return;
    renderedShares = signature;
    const active = document.activeElement;
    const focusedShare = active?.dataset.commentShare;
    if (focusedShare) commentDrafts.set(focusedShare, active.value);
    sharesPanel.replaceChildren(...shares.map(share => renderSharedNote(share, role, partnerName)));
    if (renderedShareDate !== selected) {
      sharesPanel.scrollTop = 0;
      renderedShareDate = selected;
    }
    if (focusedShare) {
      const field = sharesPanel.querySelector(`[data-comment-share="${focusedShare}"]`);
      field?.focus({ preventScroll: true });
      field?.setSelectionRange(active.selectionStart, active.selectionEnd);
    }
  }

  function refresh() {
    if (!isOpen()) return;
    const today = todayInGame();
    const firstDate = new Date(`${selected.slice(0, 7)}-01`);
    const role = window.moveusCloud?.playerRole();
    const partnerName = role === 'MOM' ? '딸' : '엄마';
    const records = pairedMonthRecords(firstDate);
    const cells = [];
    const focusedDay = days.contains(document.activeElement);

    monthHeading.textContent = monthFormat.format(firstDate);
    element('workout-calendar-partner-key').textContent = partnerName;
    for (let i = 0; i < firstDate.getUTCDay(); i++) {
      const blank = textElement('span', 'calendar-empty-cell', '');
      blank.setAttribute('aria-hidden', 'true');
      cells.push(blank);
    }
    for (const record of records) {
      cells.push(renderDay(record, today, role, partnerName));
    }
    while (cells.length % 7) {
      const blank = textElement('span', 'calendar-empty-cell', '');
      blank.setAttribute('aria-hidden', 'true');
      cells.push(blank);
    }
    element('workout-calendar-month-totals').replaceChildren(
      renderMonthTotals(records, '나', 'self'),
      renderMonthTotals(records.map(record => record.partner), partnerName, 'partner'));
    days.style.setProperty('--calendar-weeks', Math.ceil(cells.length / 7));
    days.replaceChildren(...cells);
    if (focusedDay) days.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    renderSelection(records.find(record => record.date === selected), partnerName);
  }

  function renderMonthTotals(records, person, side) {
    const group = textElement('section', `calendar-month-person calendar-log-${side}`, '');
    const list = document.createElement('dl');
    const activeDays = records.filter(record => record.active).length;
    const workouts = records.reduce((total, record) => total + Math.max(record.clears, Number(record.reps > 0)), 0);
    const clears = records.reduce((total, record) => total + record.clears, 0);
    for (const [label, count, unit] of [['운동한 날', activeDays, '일'], ['운동 횟수', workouts, '회'], ['DAY 완료', clears, '회']]) {
      const stat = document.createElement('div');
      stat.append(textElement('dt', '', label), textElement('dd', '', `${numberFormat.format(count)}${unit}`));
      list.append(stat);
    }
    group.append(textElement('h4', '', person), list);
    return group;
  }

  function changeMonth(step) {
    const first = new Date(`${selected.slice(0, 7)}-01`);
    first.setUTCMonth(first.getUTCMonth() + step);
    const month = first.toISOString().slice(0, 7);
    const today = todayInGame();
    const latestRecord = pairedMonthRecords(first).reverse().find(record =>
      (showSelf.checked && (record.active || record.memo)) ||
      (showPartner.checked && (record.partner.active || record.partner.memo)));
    selected = today.startsWith(month) ? today : latestRecord?.date ?? `${month}-01`;
    refresh();
  }

  function close(restoreFocus = false) {
    if (!isOpen()) return;
    if (memoDialog.open) memoDialog.close();
    calendarSession++;
    sharesPanel.replaceChildren();
    renderedShares = '';
    renderedShareDate = '';
    shareStatus.textContent = '';
    commentDrafts.clear();
    panel.inert = true;
    root.classList.remove('calendar-open');
    for (const element of background) element.inert = false;
    toggle.setAttribute('aria-expanded', 'false');
    if (restoreFocus) toggle.focus({ preventScroll: true });
  }

  toggle.addEventListener('click', () => {
    document.getElementById('family-progress').classList.add('hidden');
    const owner = window.moveusCloud?.calendarOwner() ?? 'demo';
    if (filterOwner !== owner) {
      filterOwner = owner;
      showSelf.checked = true;
      showPartner.checked = true;
    }
    selected = todayInGame();
    updateIconDate(selected);
    back.textContent = screenMode === 'map' ? '월드맵 →' : '돌아가기 →';
    root.classList.add('calendar-open');
    panel.inert = false;
    wheelTime = monthWheelTime = -Infinity;
    wheelDirection = wheelDistance = 0;
    for (const element of background) element.inert = true;
    toggle.setAttribute('aria-expanded', 'true');
    panel.scrollTop = 0;
    refresh();
    back.focus({ preventScroll: true });
  });
  back.addEventListener('click', () => close(true));
  showSelf.addEventListener('change', refresh);
  showPartner.addEventListener('change', refresh);
  element('workout-calendar-prev').addEventListener('click', () => changeMonth(-1));
  element('workout-calendar-next').addEventListener('click', () => changeMonth(1));
  board.addEventListener('wheel', event => {
    if (event.ctrlKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    event.preventDefault();
    const direction = Math.sign(event.deltaY);
    const sameDirection = direction === wheelDirection;
    if (!sameDirection || event.timeStamp - wheelTime > 160) wheelDistance = 0;
    wheelTime = event.timeStamp;
    wheelDirection = direction;
    if (sameDirection && event.timeStamp - monthWheelTime < 180) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
    wheelDistance += Math.abs(event.deltaY) * unit;
    if (wheelDistance < 30) return;
    wheelDistance = 0;
    monthWheelTime = event.timeStamp;
    changeMonth(direction);
  }, { passive: false });
  element('workout-calendar-today').addEventListener('click', () => {
    selected = todayInGame();
    refresh();
  });
  days.addEventListener('click', event => {
    const cell = event.target.closest('[data-date]');
    if (!cell) return;
    selected = cell.dataset.date;
    refresh();
    if (matchMedia('(max-width: 820px)').matches) {
      const destination = sharesPanel.childElementCount ? messages : details;
      destination.scrollIntoView({ block: 'start' });
    }
  });
  memoOpen.addEventListener('click', () => {
    element('workout-calendar-memo-date').textContent = dateFormat.format(new Date(selected));
    memoInput.value = readMemo(selected);
    memoStatus.textContent = '';
    memoDialog.showModal();
    memoInput.focus();
  });
  element('workout-calendar-memo-cancel').addEventListener('click', () => memoDialog.close());
  shareButton.addEventListener('click', () => {
    const date = selected;
    calendarSocialAction(shareButton, `share-${date}`, () => window.moveusCloud.shareCalendarNote(date, readMemo(date)));
  });
  element('workout-calendar-memo-form').addEventListener('submit', event => {
    event.preventDefault();
    const memo = memoInput.value.trim() ? memoInput.value : '';
    try {
      if (window.moveusCloud?.isDemo()) {
        if (memo) demoNotes.set(selected, memo);
        else demoNotes.delete(selected);
      } else {
        const key = memoKey(selected);
        if (!key) throw new Error();
        if (memo) localStorage.setItem(key, memo);
        else localStorage.removeItem(key);
      }
    } catch {
      memoStatus.textContent = '이 브라우저에 메모를 저장할 수 없어요.';
      return;
    }
    memoDialog.close();
    refresh();
  });
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !isOpen()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (memoDialog.open) memoDialog.close();
    else close(true);
  }, { capture: true });
  window.addEventListener('storage', event => {
    const key = selected && memoKey(selected);
    if (key && (!event.key || event.key.startsWith(key.slice(0, -10)))) refresh();
  });
  document.addEventListener('moveus-social-change', refresh);

  updateIconDate();
  return { close, isOpen, refresh, updateIconDate, setPartnerProgress, resetDemoNotes: () => demoNotes.clear() };
})();
