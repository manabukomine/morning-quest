/* Family cloud sync. mqState_v2 remains the local source during offline use. */
(function () {
  'use strict';
  var CONFIG = 'mqCloudConfig_v1', META = 'mqCloudMeta_v1';
  var client, userId, timer, busy = false, conflict = null, applying = false;
  var meta = read(META) || {}, config = read(CONFIG), status, panel;
  var initialLocal = !!(localStorage.getItem(STORAGE_KEY) || localStorage.getItem('mqState'));
  // Equality must not depend on object key order: defaultState()/loadState() and importData()'s
  // literal build the same state shape with different property insertion order, and the server
  // round-trips JSON too, so plain JSON.stringify(a) !== JSON.stringify(b) flags identical states
  // as different and surfaces a false conflict screen. Sort keys recursively before comparing.
  function stableStringify(value) {
    if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
    if (value && typeof value === 'object') {
      return '{' + Object.keys(value).sort().map(function (k) { return JSON.stringify(k) + ':' + stableStringify(value[k]); }).join(',') + '}';
    }
    return JSON.stringify(value);
  }
  var fingerprint = stableStringify(state);
  function read(key) { try { return JSON.parse(localStorage.getItem(key)); } catch (_) { return null; } }
  function persistMeta() { localStorage.setItem(META, JSON.stringify(meta)); }
  function say(message) { if (status) status.textContent = message; }
  function normalize(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('形式');
    var s = Object.assign(defaultState(), value);
    ['totalPts', 'spendablePts', 'goalPts', 'streak'].forEach(function (key) {
      if (typeof s[key] !== 'number' || !Number.isFinite(s[key]) || s[key] < 0) throw new Error('ポイント形式');
    });
    ['done', 'bagPacked', 'completedDates', 'taskTimes', 'goalsAchieved'].forEach(function (key) {
      if (!s[key] || typeof s[key] !== 'object' || Array.isArray(s[key])) throw new Error('記録形式');
    });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.lastDate)) throw new Error('日付形式');
    s.version = 2;
    return s;
  }
  function rollover(s) {
    if (s.lastDate !== todayKey()) { s.done = {}; s.bagPacked = {}; s.lastDate = todayKey(); }
    return s;
  }
  function backup(value, label) {
    // Preserve both sides before ANY replacement; never silently discard offline work.
    localStorage.setItem('mqCloudRecovery_' + label, JSON.stringify({app:'morning-quest', exportedAt:new Date().toISOString(), state:value}));
  }
  function applyRemote(row) {
    var next = rollover(normalize(row.state));
    backup(state, 'local'); backup(row.state, 'remote');
    applying = true;
    state = next;
    meta = {userId:userId, revision:row.revision, base:row.state, dirty:stableStringify(next) !== stableStringify(row.state)};
    persistMeta();
    saveState(); fingerprint = stableStringify(state);
    applying = false;
    renderTasks(); renderBag(); renderProgress(); renderRewards(); renderGoals(); updateTimerWithSound();
  }
  // Hook all existing mutations, including rewards, backup restore and reset.
  var localSave = saveState;
  saveState = function () {
    var stored = read(STORAGE_KEY);
    if (!applying && stored && stableStringify(stored) !== fingerprint) {
      backup(state, 'other-tab-attempt');
      state = normalize(stored); fingerprint = stableStringify(state);
      meta = read(META) || meta;
      say('☁️ 別のタブで更新されました・操作をもう一度お願いします');
      alert('別のタブで記録が更新されました。最新の記録に切り替えました。今の操作をもう一度お願いします。');
      renderTasks(); renderBag(); renderProgress(); renderRewards(); renderGoals();
      schedule(); return;
    }
    localSave();
    var now = stableStringify(state);
    if (!applying && now !== fingerprint) {
      meta.dirty = true; persistMeta();
      if (config) say('☁️ 端末に保存済み・同期待ち');
      schedule();
    }
    fingerprint = now;
  };
  function schedule() { clearTimeout(timer); timer = setTimeout(sync, 700); }
  function showConflict(row) {
    backup(state, 'conflict-local'); if (row) backup(row.state, 'conflict-remote');
    conflict = row; panel.hidden = false;
    document.getElementById('mqConflict').hidden = false;
    document.getElementById('mqConflictSummary').textContent =
      'この端末：累計' + state.totalPts + 'pt・使えるポイント' + state.spendablePts + 'pt・貯金' + state.goalPts + 'pt ／ ' +
      'クラウド：累計' + row.state.totalPts + 'pt・使えるポイント' + row.state.spendablePts + 'pt・貯金' + row.state.goalPts + 'pt。' +
      '両方の控えを保存しました。保護者が使用する記録を選んでください。';
    say('☁️ 記録が異なります・保護者の確認待ち');
  }
  async function cycle() {
    if (!client || !userId) return;
    if (!navigator.onLine) { say('☁️ オフライン・端末に保存中'); return; }
    if (conflict) return;
    // Web Locks serializes sessions and uploads across tabs of the same origin.
    var storedMeta = read(META);
    if (storedMeta && storedMeta.userId === userId) meta = storedMeta;
    var local = read(STORAGE_KEY);
    if (local && stableStringify(local) !== stableStringify(state)) {
      state = normalize(local); fingerprint = stableStringify(state);
      renderTasks(); renderBag(); renderProgress(); renderRewards(); renderGoals();
    }
    var result = await client.from('morning_quest_states').select('state,revision').eq('user_id', userId).maybeSingle();
    if (result.error) throw result.error;
    var row = result.data;
    if (row) {
      row.state = normalize(row.state);
      if (!meta.userId || meta.revision == null) {
        if ((initialLocal || meta.dirty) && stableStringify(state) !== stableStringify(rollover(normalize(row.state)))) { showConflict(row); return; }
        applyRemote(row);
      } else if (row.revision !== meta.revision) {
        if (meta.dirty) { showConflict(row); return; }
        applyRemote(row);
      }
    } else if (meta.revision > 0) {
      say('☁️ クラウドの記録が見つかりません・自動上書きを停止'); return;
    }
    if (!row || meta.dirty) {
      var payload = JSON.parse(JSON.stringify(state));
      normalize(payload);
      var generation = stableStringify(payload);
      var expected = row ? meta.revision : 0;
      var saved = await client.rpc('mq_save_state', {expected_revision:expected, new_state:payload});
      if (saved.error) throw saved.error;
      if (!saved.data) { schedule(); return; } // CAS lost: next fetch surfaces conflict.
      meta.userId = userId; meta.revision = saved.data.revision; meta.base = payload;
      meta.dirty = stableStringify(state) !== generation;
      persistMeta(); initialLocal = true;
      if (meta.dirty) schedule();
    }
    say(meta.dirty ? '☁️ 端末に保存済み・同期待ち' : '☁️ 同期済み');
  }
  async function sync() {
    if (busy) return;
    busy = true;
    try {
      if (navigator.locks) await navigator.locks.request('mq-family-sync', cycle);
      else await cycle(); // Server CAS still protects browsers without Web Locks.
    } catch (_) {
      say(navigator.onLine ? '☁️ 同期できません・端末の記録は保存済み（設定・接続を確認）' : '☁️ オフライン・端末に保存中');
    } finally { busy = false; }
  }
  function newClient(c) {
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(c.url)) throw new Error('URL形式');
    if (!/^(sb_publishable_|eyJ)/.test(c.key)) throw new Error('公開キー形式');
    if (c.key.indexOf('eyJ') === 0) {
      var token = JSON.parse(atob(c.key.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));
      if (token.role !== 'anon') throw new Error('公開キーのみ');
    }
    return supabase.createClient(c.url, c.key, {auth:{persistSession:true, autoRefreshToken:true, detectSessionInUrl:false}});
  }
  async function start() {
    if (!config) return;
    try {
      client = newClient(config);
      var session = await client.auth.getSession();
      if (session.error || !session.data.session) { say('☁️ 保護者の初回接続が必要です'); return; }
      userId = session.data.session.user.id;
      if (meta.userId && meta.userId !== userId) { userId = null; say('☁️ 別のアカウントです・接続を停止しました'); return; }
      await sync();
    } catch (_) { say('☁️ 接続設定を確認してください'); }
  }
  function button(text, action) {
    var b = document.createElement('button'); b.type = 'button'; b.textContent = text;
    b.className = 'data-btn'; b.addEventListener('click', action); return b;
  }
  function downloadRecovery(label) {
    var raw = localStorage.getItem('mqCloudRecovery_' + label);
    if (!raw) return;
    showBackupModal(raw); // Existing iPhone-friendly copy/download experience.
  }
  function mount() {
    var root = document.createElement('section'); root.id = 'mqCloud';
    root.style.cssText = 'max-width:520px;margin:14px auto 80px;padding:14px;color:var(--text);font-size:14px;line-height:1.7;';
    status = document.createElement('p'); status.setAttribute('role','status'); status.setAttribute('aria-live','polite');
    root.appendChild(status); say(config ? '☁️ 接続を確認中…' : '☁️ この端末に保存中');
    root.appendChild(button('⚙️ 保護者の同期設定', function () { panel.hidden = !panel.hidden; }));
    root.appendChild(button('🔄 今すぐ同期', sync));
    panel = document.createElement('div'); panel.hidden = true;
    panel.innerHTML = '<p>最初に保護者が設定すると、次回から自動で接続します。同じ家族用アカウントを各端末で一度設定してください。</p>' +
      '<form id="mqConnect"><label>プロジェクトURL<input id="mqUrl" type="url" required placeholder="https://…supabase.co"></label>' +
      '<label>公開キー（publishable / anon）<input id="mqKey" required autocomplete="off"></label>' +
      '<label>家族用メール<input id="mqEmail" type="email" required autocomplete="username"></label>' +
      '<label>パスワード<input id="mqPassword" type="password" required autocomplete="current-password"></label>' +
      '<button class="data-btn" type="submit">この端末を接続</button></form>' +
      '<p>パスワードをアプリの設定には保存しません。端末の保存領域を消した場合などは、保護者の再接続が必要です。</p>' +
      '<div id="mqConflict" hidden><p id="mqConflictSummary"></p></div>';
    Array.prototype.forEach.call(panel.querySelectorAll('input'), function (input) { input.style.cssText = 'display:block;width:100%;box-sizing:border-box;margin:6px 0 12px;padding:10px;border-radius:8px;'; });
    root.appendChild(panel); document.body.appendChild(root);
    if (config) { document.getElementById('mqUrl').value = config.url; document.getElementById('mqKey').value = config.key; }
    panel.querySelector('form').addEventListener('submit', async function (event) {
      event.preventDefault();
      if (busy) return;
      var submit = event.target.querySelector('button'); submit.disabled = true;
      var candidate;
      try {
        var next = {url:document.getElementById('mqUrl').value.trim().replace(/\/$/,''), key:document.getElementById('mqKey').value.trim()};
        if (config && (next.url !== config.url || next.key !== config.key)) throw new Error('設定先の変更');
        candidate = client || newClient(next);
        var auth = await candidate.auth.signInWithPassword({email:document.getElementById('mqEmail').value.trim(), password:document.getElementById('mqPassword').value});
        if (auth.error) throw auth.error;
        if (meta.userId && meta.userId !== auth.data.user.id) {
          await candidate.auth.signOut(); userId = null; throw new Error('別アカウント');
        }
        backup(state, 'before-connect');
        config = next; localStorage.setItem(CONFIG, JSON.stringify(config));
        client = candidate; userId = auth.data.user.id;
        await sync();
        if (!conflict) panel.hidden = true;
      } catch (_) { say('☁️ 接続できません。設定・メール・パスワードを確認してください。同じ家族用アカウントを使ってください。'); }
      finally { document.getElementById('mqPassword').value = ''; submit.disabled = false; }
    });
    var conflictBox = document.getElementById('mqConflict');
    conflictBox.appendChild(button('クラウドの記録を使う', function () {
      if (!conflict || busy || !confirm('この端末の記録は控えに保存して、クラウドの記録へ切り替えますか？')) return;
      applyRemote(conflict); conflict = null; conflictBox.hidden = true; schedule();
    }));
    conflictBox.appendChild(button('この端末の記録を使う', function () {
      if (!conflict || busy || !confirm('クラウドの記録は控えに保存して、この端末の記録で更新しますか？')) return;
      meta = {userId:userId, revision:conflict.revision, base:conflict.state, dirty:true}; persistMeta();
      conflict = null; conflictBox.hidden = true; schedule();
    }));
    conflictBox.appendChild(button('端末側の控えを取り出す', function () { downloadRecovery('conflict-local'); }));
    conflictBox.appendChild(button('クラウド側の控えを取り出す', function () { downloadRecovery('conflict-remote'); }));
    panel.appendChild(button('前回の競合・端末側の控え', function () { downloadRecovery('conflict-local'); }));
    panel.appendChild(button('前回の競合・クラウド側の控え', function () { downloadRecovery('conflict-remote'); }));
    panel.appendChild(button('復元前の控えを取り出す', function () { var raw = localStorage.getItem('mqBeforeRestore'); if(raw) showBackupModal(raw); }));
    panel.appendChild(button('リセット前の控えを取り出す', function () { var raw = localStorage.getItem('mqBeforeReset'); if(raw) showBackupModal(raw); }));
    panel.appendChild(button('接続前の控えを取り出す', function () { downloadRecovery('before-connect'); }));
    start();
    setInterval(sync, 15000);
    window.addEventListener('online', sync);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') sync(); });
    window.addEventListener('storage', function (event) { if (event.key === STORAGE_KEY && event.newValue) {
      try { state = normalize(JSON.parse(event.newValue)); fingerprint = stableStringify(state);
        meta = read(META) || meta;
        renderTasks(); renderBag(); renderProgress(); renderRewards(); renderGoals();
      } catch (_) { say('☁️ 別タブの記録を読み込めません'); }
    }
    if (event.key === STORAGE_KEY || event.key === META) schedule(); });
  }
  mount();
})();
