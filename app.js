'use strict';

const client = window.supabase.createClient(
  'https://unbxlowjviunqflgevtt.supabase.co',
  'sb_publishable_IOqNxD5XpulIEQH3HjhkOQ_2Laq6yU1'
);
const $ = id => document.getElementById(id);
const LOCAL_DB = 'medicine-days-local-v1';
const LAST_USER = 'medicine-days-last-user';
let userId = null;
let profile = null;
let entries = [];
let offlineOnly = false;

const localDb = new Promise((resolve, reject) => {
  const req = indexedDB.open(LOCAL_DB, 1);
  req.onupgradeneeded = () => {
    if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv');
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
function idbGet(key) {
  return localDb.then(db => new Promise((resolve, reject) => {
    const req = db.transaction('kv', 'readonly').objectStore('kv').get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}
function idbPut(key, value) {
  return localDb.then(db => new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Local save cancelled'));
  }));
}
function idbDelete(key) {
  return localDb.then(db => new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  }));
}
const cacheKey = () => 'cache:' + userId;
const queueKey = () => 'queue:' + userId;
async function getCache() {
  try { return await idbGet(cacheKey()) || { profile: null, entries: [] }; }
  catch { return { profile: null, entries: [] }; }
}
async function putCache() {
  await idbPut(cacheKey(), { profile, entries });
}
async function getQueue() {
  try { return await idbGet(queueKey()) || { profile: null, entries: {} }; }
  catch { return { profile: null, entries: {} }; }
}
async function putQueue(queue) { await idbPut(queueKey(), queue); }
const dayKey = d => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
const today = dayKey(new Date());
const mg = n => Number(n || 0).toLocaleString() + ' mg';
function setMessage(text) { $('message').textContent = text || ''; }
function setStatus(text) { $('syncStatus').textContent = text || ''; }
function pendingCount(q) { return (q.profile ? 1 : 0) + Object.keys(q.entries || {}).length; }
function applyQueuedEntries(base, queued) {
  const byDate = new Map((base || []).map(e => [e.taken_on, e]));
  for (const [date, op] of Object.entries(queued || {})) {
    if (op.deleted) byDate.delete(date);
    else byDate.set(date, { taken_on: date, dosage: op.dosage, user_id: userId });
  }
  return [...byDate.values()].sort((a, b) => b.taken_on.localeCompare(a.taken_on));
}
async function syncPending() {
  if (!navigator.onLine || !userId || offlineOnly) return;
  let q = await getQueue();
  if (q.profile) {
    try {
      const { data, error } = await client.from('medicine_trackers')
        .upsert(q.profile, { onConflict: 'user_id' }).select('*').maybeSingle();
      if (error) throw error;
      if (data) profile = data;
      q.profile = null;
      await putQueue(q);
      await putCache();
    } catch (error) {
      setStatus('Not synced yet. Your changes are saved on this phone. ' + error.message);
      return;
    }
  }
  for (const [date, op] of Object.entries(q.entries || {})) {
    try {
      let result;
      if (op.deleted) {
        result = await client.from('medicine_entries').delete()
          .eq('user_id', userId).eq('taken_on', date);
      } else {
        result = await client.from('medicine_entries').upsert(
          { user_id: userId, taken_on: date, dosage: Number(op.dosage) },
          { onConflict: 'user_id,taken_on' }
        );
      }
      if (result.error) throw result.error;
      delete q.entries[date];
      await putQueue(q);
    } catch (error) {
      setStatus('Not synced yet. Your changes are saved on this phone. ' + error.message);
      return;
    }
  }
}
function render() {
  $('auth').hidden = !!userId;
  $('app').hidden = !userId;
  if (!userId) return;
  $('setup').hidden = !!profile;
  $('tracker').hidden = !profile;
  if (!profile) {
    setStatus(navigator.onLine ? 'Connected. Start a tracker to save it to your account.' :
      'Offline. Start tracking while online first, then use it offline.');
    return;
  }
  $('title').textContent = profile.medicine_name || 'Medicine tracker';
  $('current').textContent = 'Current: ' + mg(profile.current_dosage) +
    (profile.goal_dosage ? ' · Goal: ' + mg(profile.goal_dosage) : '');
  $('today').checked = entries.some(e => e.taken_on === today);
  const total = entries.reduce((sum, e) => sum + Number(e.dosage || 0), 0);
  $('total').textContent = entries.length + ' days · ' + mg(total) +
    (profile.goal_dosage ? ' · ' + mg(Math.max(Number(profile.goal_dosage) - total, 0)) + ' remaining' : '');
  $('list').replaceChildren(...entries.map(e => {
    const row = document.createElement('div');
    row.className = 'row';
    row.textContent = e.taken_on + ' — ' + mg(e.dosage);
    return row;
  }));
  getQueue().then(q => {
    const count = pendingCount(q);
    if (!navigator.onLine) setStatus('Offline · saved on this phone' + (count ? ' · ' + count + ' change(s) waiting to sync' : ''));
    else if (count) setStatus(count + ' change(s) saved on this phone, waiting to sync.');
    else setStatus('Synced to your account. Offline access is ready on this phone.');
  });
}
async function refreshData() {
  if (!userId) return;
  if (navigator.onLine && !offlineOnly) await syncPending();
  const q = await getQueue();
  let cache = await getCache();
  if (navigator.onLine && !offlineOnly) {
    try {
      const result = await client.from('medicine_trackers').select('*')
        .eq('user_id', userId).maybeSingle();
      if (result.error) throw result.error;
      profile = q.profile || result.data || null;
      if (result.data || !profile) {
        const entryResult = await client.from('medicine_entries').select('*')
          .eq('user_id', userId).order('taken_on', { ascending: false });
        if (entryResult.error) throw entryResult.error;
        entries = applyQueuedEntries(entryResult.data || [], q.entries);
      } else {
        entries = applyQueuedEntries(cache.entries, q.entries);
      }
    } catch (error) {
      profile = q.profile || cache.profile || null;
      entries = applyQueuedEntries(cache.entries, q.entries);
      if (profile || entries.length) setStatus('Using this phone’s saved copy. Sync will retry when online.');
      else setStatus('Could not load your account data: ' + error.message);
    }
  } else {
    profile = q.profile || cache.profile || null;
    entries = applyQueuedEntries(cache.entries, q.entries);
  }
  try { await putCache(); } catch { setStatus('This browser could not save an offline copy.'); }
  render();
}
async function openApp() {
  let user = null;
  try {
    const result = await client.auth.getSession();
    user = result.data.session && result.data.session.user;
  } catch {}
  if (user) {
    userId = user.id;
    offlineOnly = false;
    try { localStorage.setItem(LAST_USER, userId); } catch {}
    $('auth').hidden = true;
    $('app').hidden = false;
    await refreshData();
    return;
  }
  if (!navigator.onLine) {
    let previous = '';
    try { previous = localStorage.getItem(LAST_USER) || ''; } catch {}
    if (previous) {
      userId = previous;
      offlineOnly = true;
      $('auth').hidden = true;
      $('app').hidden = false;
      await refreshData();
      return;
    }
    setMessage('Sign in once while online to enable offline access on this phone.');
  }
  userId = null;
  offlineOnly = false;
  $('auth').hidden = false;
  $('app').hidden = true;
}
async function saveProfile(next) {
  profile = next;
  const q = await getQueue();
  q.profile = next;
  await putQueue(q);
  await putCache();
  await refreshData();
}
async function saveDose(date, dosage) {
  const byDate = new Map(entries.map(e => [e.taken_on, e]));
  const q = await getQueue();
  if (dosage == null) {
    byDate.delete(date);
    q.entries[date] = { deleted: true };
  } else {
    const dose = Number(dosage);
    byDate.set(date, { taken_on: date, dosage: dose, user_id: userId });
    q.entries[date] = { dosage: dose };
  }
  entries = [...byDate.values()].sort((a, b) => b.taken_on.localeCompare(a.taken_on));
  await putQueue(q);
  await putCache();
  await refreshData();
}
function validEmail(email) { return !!email && email.includes('@') && !!email.split('@')[1]?.includes('.'); }
function credentials() {
  const email = $('email').value.trim();
  const password = $('password').value;
  if (!validEmail(email)) { setMessage('Enter a valid email address.'); return null; }
  if (password.length < 6) { setMessage('Enter a password with at least 6 characters.'); return null; }
  return { email, password };
}
$('signup').onclick = async () => {
  const c = credentials();
  if (!c) return;
  setMessage('Creating account…');
  const { error } = await client.auth.signUp({
    email: c.email, password: c.password,
    options: { emailRedirectTo: location.origin + location.pathname }
  });
  setMessage(error ? error.message : 'Check your email for a confirmation link, then return here to sign in.');
};
$('resend').onclick = async () => {
  const email = $('email').value.trim();
  if (!validEmail(email)) { setMessage('Enter the email address you used to create your account.'); return; }
  setMessage('Sending confirmation email…');
  const { error } = await client.auth.resend({
    type: 'signup', email,
    options: { emailRedirectTo: location.origin + location.pathname }
  });
  setMessage(error ? error.message : 'Check your email for a new confirmation link, then return here to sign in.');
};
$('signin').onclick = async () => {
  const c = credentials();
  if (!c) return;
  setMessage('Signing in…');
  const { data, error } = await client.auth.signInWithPassword(c);
  if (error) { setMessage(error.message); return; }
  userId = data.user.id;
  offlineOnly = false;
  try { localStorage.setItem(LAST_USER, userId); } catch {}
  setMessage('');
  await openApp();
};
$('signout').onclick = async () => {
  if (!navigator.onLine) { setStatus('Connect to the internet before signing out so saved changes are not lost.'); return; }
  await syncPending();
  const q = await getQueue();
  if (pendingCount(q)) { setStatus('Connect reliably and let sync finish before signing out.'); return; }
  const oldId = userId;
  await client.auth.signOut();
  try { localStorage.removeItem(LAST_USER); } catch {}
  try { await idbDelete('cache:' + oldId); await idbDelete('queue:' + oldId); } catch {}
  userId = null; profile = null; entries = []; offlineOnly = false;
  $('auth').hidden = false; $('app').hidden = true;
  setMessage('Signed out. Your synced account data remains in Supabase.');
};
$('save').onclick = async () => {
  if (!userId) return;
  const name = $('medicine').value.trim();
  const dose = Number($('dose').value);
  const goal = Number($('goal').value) || null;
  if (!name || !(dose > 0)) { setStatus('Enter a medicine name and a daily dose greater than 0.'); return; }
  const next = {
    id: profile && profile.id || crypto.randomUUID(),
    user_id: userId,
    medicine_name: name,
    current_dosage: dose,
    goal_dosage: goal
  };
  try { await saveProfile(next); }
  catch (error) { setStatus('Saved to your account could not be prepared locally: ' + error.message); }
};
$('change').onclick = async () => {
  const value = prompt('Current daily dosage in mg:', profile.current_dosage);
  if (value !== null && Number(value) > 0) await saveProfile({ ...profile, current_dosage: Number(value), user_id: userId });
};
$('setGoal').onclick = async () => {
  const value = prompt('Goal dosage in mg (leave blank to remove):', profile.goal_dosage || '');
  if (value !== null) await saveProfile({ ...profile, goal_dosage: Number(value) || null, user_id: userId });
};
$('today').onchange = async event => {
  await saveDose(today, event.target.checked ? profile.current_dosage : null);
};
$('past').onclick = () => {
  $('pastDate').max = today;
  $('pastDate').value = today;
  $('pastDose').value = profile.current_dosage;
  $('pastDialog').showModal();
};
$('cancelPast').onclick = () => $('pastDialog').close();
$('savePast').onclick = async () => {
  const date = $('pastDate').value;
  const dose = Number($('pastDose').value);
  if (date && date <= today && dose > 0) {
    await saveDose(date, dose);
    $('pastDialog').close();
  } else setStatus('Choose a date up to today and enter a dose greater than 0.');
};
window.addEventListener('online', () => { offlineOnly = false; openApp(); });
window.addEventListener('offline', () => { setStatus('Offline · changes will save on this phone and sync when internet returns.'); });
openApp();