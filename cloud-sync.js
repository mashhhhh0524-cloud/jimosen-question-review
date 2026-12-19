/*
 * Cloud sync for JIMOSEN Question Review Lab (Supabase Auth + PostgreSQL).
 *
 * - Disabled (app stays local-only) unless /api/config returns a Supabase URL and publishable key.
 * - Sign-in: e-mail one-time code (works inside an iPhone home-screen app, unlike magic links).
 * - New accounts are never created from the app (shouldCreateUser:false); create the user in Supabase.
 * - Every change is queued in an outbox (localStorage) and pushed through the sync_reviews RPC,
 *   which is idempotent and last-write-wins by edit time. Failed pushes are retried automatically.
 * - The first time a device links to an account, local reviews are shown in a preview and only
 *   uploaded after confirmation. A full local copy is kept in localStorage and in review_imports.
 */
(() => {
  const App = window.JimosenApp;
  const Merge = window.JimosenMerge;
  if (!App || !Merge) return;

  const OUTBOX_KEY = 'jimosen-cloud-outbox-v1';
  const LINK_KEY = 'jimosen-cloud-link-v1';
  const DEVICE_KEY = 'jimosen-device-id-v1';
  const $ = (id) => document.getElementById(id);

  let client = null;
  let user = null;
  let pendingEmail = '';
  let flushTimer = null;
  let retryTimer = null;
  let retryDelay = 3000;
  let flushing = null;
  let pulling = null;
  let lastSyncedAt = null;
  let lastError = '';
  let linking = false;

  const readJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const deviceId = () => {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) { id = 'dev-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36); localStorage.setItem(DEVICE_KEY, id); }
    return id;
  };
  const outbox = () => readJson(OUTBOX_KEY, []);
  const setOutbox = (ids) => localStorage.setItem(OUTBOX_KEY, JSON.stringify([...new Set(ids)]));
  const isLinked = () => !!user && localStorage.getItem(LINK_KEY) === user.id;

  // ---------------------------------------------------------------- status UI
  function setStatus() {
    const chip = $('syncChip');
    const text = $('cloudStatusText');
    let label, tone, detail;
    const pending = outbox().length;
    if (!client) { label = 'ローカル保存'; tone = 'local'; detail = 'クラウド同期は未設定です。評価はこの端末のブラウザ内に保存されます。'; }
    else if (!user) { label = '未ログイン'; tone = 'local'; detail = 'ログインすると、評価をクラウドに保存し、スマートフォンとPCで同期できます。ログインしなくても、これまでどおりこの端末で使えます。'; }
    else if (!isLinked()) { label = '移行待ち'; tone = 'warn'; detail = 'この端末の評価はまだクラウドと連携していません。「この端末の評価をクラウドへ移行」から内容を確認して連携してください。'; }
    else if (!navigator.onLine) { label = pending ? `オフライン・未同期${pending}件` : 'オフライン'; tone = 'warn'; detail = '通信が戻ると自動で送信します。'; }
    else if (lastError && pending) { label = `未同期${pending}件`; tone = 'error'; detail = `送信に失敗しました（${lastError}）。自動で再送します。`; }
    else if (pending) { label = `同期中（${pending}件）`; tone = 'warn'; detail = '送信しています。'; }
    else { label = '同期済み'; tone = 'ok'; detail = lastSyncedAt ? `最終同期：${lastSyncedAt.toLocaleString('ja-JP')}` : 'クラウドと同期しています。'; }
    if (chip) { chip.textContent = '☁ ' + label; chip.dataset.tone = tone; chip.classList.remove('hidden'); }
    if (text) text.textContent = detail;
    $('cloudSignedOut')?.classList.toggle('hidden', !client || !!user);
    $('cloudSignedIn')?.classList.toggle('hidden', !user);
    $('cloudUnconfigured')?.classList.toggle('hidden', !!client);
    if (user) $('cloudUserEmail').textContent = user.email || '';
    $('cloudLinkButton')?.classList.toggle('hidden', !user || isLinked());
    $('cloudSyncButton')?.classList.toggle('hidden', !isLinked());
  }

  // ---------------------------------------------------------------- data mapping
  function snapshotFor(id) {
    const q = App.findQuestion(id);
    if (!q) return null;
    const { id: qid, subject, difficulty, grade, topic, problem, student, question, goal, aiGenerated, approvedAt } = q;
    return { id: qid, subject, difficulty, grade, topic, problem, student, question, goal, aiGenerated: !!aiGenerated, approvedAt: approvedAt || null };
  }
  function itemFor(id) {
    const s = App.getState();
    const r = s.reviews[id];
    if (r) {
      const n = Merge.normalize(r);
      return { question_id: id, judgement: n.judgement, reason: n.reason, note: n.note, revised_question: n.revisedQuestion,
        reviewed_at: n.timestamp, updated_at: n.updatedAt, deleted: false, question_snapshot: snapshotFor(id) };
    }
    const del = Merge.toIso(s.tombstones[id]);
    // A deletion: the judgement value is irrelevant once deleted_at is set, but the column requires one.
    if (del) return { question_id: id, judgement: '保留', deleted: true, reviewed_at: del, updated_at: del, question_snapshot: null };
    return null;
  }
  const rowToReview = (row) => ({ judgement: row.judgement, reason: row.reason || '', note: row.note || '',
    revisedQuestion: row.revised_question || '', timestamp: Merge.toIso(row.reviewed_at), updatedAt: Merge.toIso(row.updated_at) });

  async function fetchCloud() {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await client.from('question_reviews')
        .select('question_id,judgement,reason,note,revised_question,reviewed_at,updated_at,deleted_at,question_snapshot')
        .eq('user_id', user.id).order('question_id').range(from, from + 999);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) break;
    }
    return rows;
  }

  // ---------------------------------------------------------------- push
  async function rpcSync(ids, source, importId) {
    const items = [];
    for (const id of ids) {
      const it = itemFor(id);
      if (it) items.push(it);
    }
    const totals = { inserted: 0, updated: 0, unchanged: 0, kept_cloud: 0 };
    const sent = new Map(items.map((it) => [it.question_id, it.updated_at]));
    for (let i = 0; i < items.length; i += 200) {
      const chunk = items.slice(i, i + 200);
      const { data, error } = await client.rpc('sync_reviews', { items: chunk, p_source: source, p_device_id: deviceId() });
      if (error) throw error;
      for (const k of Object.keys(totals)) totals[k] += data.counts[k] || 0;
    }
    if (importId) {
      await client.from('review_imports').update({ result: totals }).eq('id', importId);
    }
    // Remove from the outbox only what has not been edited again since it was sent.
    const s = App.getState();
    setOutbox(outbox().filter((id) => {
      if (!sent.has(id)) return !!(s.reviews[id] || s.tombstones[id]);
      const it = itemFor(id);
      return it && it.updated_at !== sent.get(id);
    }));
    return totals;
  }

  function scheduleFlush(delay = 700) {
    clearTimeout(flushTimer);
    flushTimer = setTimeout(() => { flush().catch(() => {}); }, delay);
  }
  async function flush() {
    if (!isLinked() || !navigator.onLine) { setStatus(); return; }
    if (flushing) return flushing;
    const ids = outbox();
    if (!ids.length) { setStatus(); return; }
    flushing = (async () => {
      try {
        const res = await rpcSync(ids, 'app');
        lastError = ''; retryDelay = 3000; lastSyncedAt = new Date();
        if (res.kept_cloud) await pull();
      } catch (e) {
        lastError = describe(e);
        clearTimeout(retryTimer);
        retryTimer = setTimeout(() => flush().catch(() => {}), retryDelay);
        retryDelay = Math.min(retryDelay * 2, 60000);
        throw e;
      } finally { flushing = null; setStatus(); }
    })();
    return flushing;
  }

  // ---------------------------------------------------------------- pull / merge
  async function pull() {
    if (!isLinked()) return;
    if (pulling) return pulling;
    pulling = (async () => {
      try {
        const rows = await fetchCloud();
        mergeRows(rows);
        lastSyncedAt = new Date(); lastError = '';
      } finally { pulling = null; setStatus(); }
    })();
    return pulling;
  }
  function mergeRows(rows) {
    const s = App.getState();
    const changes = [];
    const queue = [];
    const seen = new Set();
    for (const row of rows) {
      const id = row.question_id;
      seen.add(id);
      if (!App.findQuestion(id) && row.question_snapshot && row.question_snapshot.question) App.ensureQuestion({ ...row.question_snapshot, id });
      const cloudTime = Merge.toIso(row.updated_at);
      const local = s.reviews[id];
      const localTime = local ? Merge.editTime(local) : (s.tombstones[id] ? Merge.toIso(s.tombstones[id]) : null);
      const cloudDeleted = !!row.deleted_at;
      if (local && !cloudDeleted && Merge.sameContent(local, rowToReview(row))) continue;
      if (!local && cloudDeleted) continue;
      if (!localTime || cloudTime > localTime) {
        changes.push(cloudDeleted ? { id, review: null, deletedAt: cloudTime } : { id, review: rowToReview(row) });
      } else if (cloudTime < localTime) {
        queue.push(id);
      }
    }
    // Local reviews the cloud has never seen.
    for (const id of Object.keys(s.reviews)) if (!seen.has(id)) queue.push(id);
    App.applyRemote(changes);
    if (queue.length) { setOutbox([...outbox(), ...queue]); scheduleFlush(100); }
    return { applied: changes.length, queued: queue.length };
  }

  // ---------------------------------------------------------------- linking a device
  async function linkDevice({ interactive }) {
    if (linking) return;
    linking = true;
    try {
      const rows = await fetchCloud();
      const cloudReviews = {}; const cloudTombs = {};
      rows.forEach((r) => { if (r.deleted_at) cloudTombs[r.question_id] = r.updated_at; else cloudReviews[r.question_id] = rowToReview(r); });
      const s = App.getState();
      const preview = Merge.classify(s.reviews, cloudReviews, cloudTombs, (id) => !!App.findQuestion(id));
      const toUpload = preview.added.length + preview.incomingNewer.length;
      if (toUpload) {
        if (!interactive) { setStatus(); return; }
        const choice = await App.openMergePreview({
          title: 'この端末の評価をクラウドへ移行',
          description: `この端末に保存されている評価${Object.keys(s.reviews).length}件と、クラウドの評価${Object.keys(cloudReviews).length}件を照合しました。移行前の端末データはこの端末にもクラウドにもバックアップとして残します。`,
          preview, incoming: { reviews: s.reviews, questions: {} }, confirmLabel: 'クラウドへ移行する',
          sides: { incoming: 'この端末', base: 'クラウド' },
        });
        if (!choice.confirmed) { App.showToast('移行を中止しました。この端末の評価はそのまま残っています'); setStatus(); return; }
        App.snapshotLocal();
        const { data: imp, error } = await client.from('review_imports').insert({
          kind: 'local_migration', raw: { reviews: s.reviews, tombstones: s.tombstones, exported_at: new Date().toISOString() },
          preview, source_device_id: deviceId(),
        }).select('id').single();
        if (error) throw error;
        const ids = [...preview.added, ...(choice.overwrite ? preview.incomingNewer : [])];
        const res = await rpcSync(ids, 'local_migration', imp.id);
        localStorage.setItem(LINK_KEY, user.id);
        // Where the user chose not to overwrite, the cloud version wins on this device too
        // (the previous local version stays in the backups made above).
        if (!choice.overwrite) App.applyRemote(preview.incomingNewer.map((id) => ({ id, review: cloudReviews[id] })));
        mergeRows(await fetchCloud());
        App.showResult(`クラウドへの移行が完了しました。\n追加${res.inserted}件・更新${res.updated}件・重複${preview.identical.length + res.unchanged}件・既存を保持${preview.baseNewer.length + (choice.overwrite ? 0 : preview.incomingNewer.length) + res.kept_cloud}件\n移行前のデータはこの端末とクラウドの両方にバックアップしました。`);
      } else {
        if (Object.keys(s.reviews).length) App.snapshotLocal();
        localStorage.setItem(LINK_KEY, user.id);
        const r = mergeRows(rows);
        if (r.applied) App.showToast(`クラウドから${r.applied}件の評価を反映しました`);
      }
      lastSyncedAt = new Date(); lastError = '';
    } catch (e) {
      lastError = describe(e);
      App.showToast('クラウドとの照合に失敗しました：' + lastError);
    } finally { linking = false; setStatus(); }
  }

  // ---------------------------------------------------------------- auth
  async function onSignedIn(sessionUser) {
    const changedUser = !user || user.id !== sessionUser.id;
    user = sessionUser;
    setStatus();
    if (!changedUser) return;
    if (isLinked()) { await pull().catch((e) => { lastError = describe(e); }); flush().catch(() => {}); }
    else await linkDevice({ interactive: true });
  }
  async function sendCode() {
    const email = $('cloudEmail').value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return App.showToast('メールアドレスを確認してください');
    const btn = $('cloudSendCode'); btn.disabled = true;
    try {
      const { error } = await client.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
      if (error) throw error;
      pendingEmail = email;
      $('cloudCodeStep').classList.remove('hidden');
      $('cloudCode').focus();
      App.showToast('ログインコードをメールで送信しました');
    } catch (e) { App.showToast('コードを送信できませんでした：' + describe(e)); }
    finally { btn.disabled = false; }
  }
  async function verifyCode() {
    const token = $('cloudCode').value.replace(/\s/g, '');
    if (!/^\d{6,10}$/.test(token)) return App.showToast('メールに届いた数字のコードを入力してください');
    const btn = $('cloudVerify'); btn.disabled = true;
    try {
      const { data, error } = await client.auth.verifyOtp({ email: pendingEmail, token, type: 'email' });
      if (error) throw error;
      $('cloudCode').value = ''; $('cloudCodeStep').classList.add('hidden');
      await onSignedIn(data.user);
    } catch (e) { App.showToast('ログインできませんでした：' + describe(e)); }
    finally { btn.disabled = false; }
  }
  async function signOut() {
    const pending = outbox().length;
    if (pending && !confirm(`クラウドに未送信の評価が${pending}件あります。ログアウトしても端末内には残り、次回ログイン時に送信されます。ログアウトしますか？`)) return;
    await client.auth.signOut().catch(() => {});
    user = null; setStatus();
    App.showToast('ログアウトしました。評価はこの端末に残っています');
  }
  function describe(e) {
    const m = (e && (e.message || e.error_description || e.msg)) || String(e || '');
    if (/fetch|network|Failed to/i.test(m)) return '通信エラー';
    if (/Signups not allowed|not found|Invalid login/i.test(m)) return '登録されていないメールアドレスです';
    if (/expired|invalid/i.test(m) && /token|otp/i.test(m)) return 'コードが無効か期限切れです';
    return m.slice(0, 80);
  }

  // ---------------------------------------------------------------- public API for app.js
  window.JimosenCloud = {
    isLinked,
    pullNow: () => pull(),
    async backupImport({ kind, fileName, raw, preview }) {
      const { data, error } = await client.from('review_imports').insert({
        kind, file_name: fileName || null, raw, preview, source_device_id: deviceId(),
      }).select('id').single();
      if (error) throw error;
      return data.id;
    },
    async pushIds(ids, source, importId) {
      const res = await rpcSync(ids, source, importId);
      lastSyncedAt = new Date(); setStatus();
      return res;
    },
  };

  // ---------------------------------------------------------------- boot
  async function init() {
    wireUi();
    let cfg = null;
    try {
      const r = await fetch('/api/config', { cache: 'no-store' });
      if (r.ok) cfg = await r.json();
    } catch { /* offline or local file: stay local */ }
    if (!cfg || !cfg.supabaseUrl || !cfg.supabasePublishableKey || !window.supabase) { setStatus(); return; }
    client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'jimosen-auth' },
    });
    client.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') { user = null; setStatus(); }
      else if (session?.user && event === 'TOKEN_REFRESHED') { user = session.user; }
    });
    const { data } = await client.auth.getSession();
    if (data.session?.user) await onSignedIn(data.session.user);
    else setStatus();
  }
  function wireUi() {
    window.addEventListener('jimosen:reviews-changed', (e) => {
      setOutbox([...outbox(), ...(e.detail?.ids || [])]);
      setStatus();
      scheduleFlush();
    });
    window.addEventListener('online', () => { setStatus(); if (isLinked()) pull().then(() => flush()).catch(() => {}); });
    window.addEventListener('offline', setStatus);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && isLinked()) pull().then(() => flush()).catch(() => {});
    });
    $('syncChip')?.addEventListener('click', () => App.showView('dataView'));
    $('cloudSendCode')?.addEventListener('click', sendCode);
    $('cloudVerify')?.addEventListener('click', verifyCode);
    $('cloudCode')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') verifyCode(); });
    $('cloudEmail')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendCode(); });
    $('cloudSignOut')?.addEventListener('click', signOut);
    $('cloudLinkButton')?.addEventListener('click', () => linkDevice({ interactive: true }));
    $('cloudSyncButton')?.addEventListener('click', async () => {
      try { await pull(); await flush(); App.showToast('同期しました'); }
      catch (e) { App.showToast('同期できませんでした：' + describe(e)); }
    });
  }

  init().catch((e) => { lastError = describe(e); setStatus(); });
})();
