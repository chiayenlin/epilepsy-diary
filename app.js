'use strict';
/*
 * 癲癇日記（原型 v0.1）
 * 原則：資料只存在使用者自己的瀏覽器（localStorage），不連任何伺服器；
 *       只做「記錄與整理」，不做偵測、診斷、預測或用藥建議。
 */

// 網址帶 ?test 時改用獨立的測試資料區，自動測試不會碰到正式紀錄
const TEST_MODE = new URLSearchParams(location.search).has('test');
const KEY = TEST_MODE ? 'epdiary.v1.test' : 'epdiary.v1';
const BACKUP_REMIND_DAYS = 30;
const SLOTS = ['早上', '中午', '晚上', '睡前'];
const ER = '叫救護車 / 急診';

// 選項：[儲存值, 顯示文字] 或單一字串（儲存值＝顯示文字）
const OPT = {
  dur: [['<1m', '不到 1 分鐘'], ['1-2m', '1–2 分鐘'], ['2-5m', '2–5 分鐘'], ['5m+', '超過 5 分鐘'], ['unk', '不清楚']],
  // ILAE 2025：consciousness = responsiveness（反應）＋ awareness（事後記得）；分開問，由醫師判讀
  respond: [['yes', '有反應'], ['slow', '反應變慢或答非所問'], ['no', '叫不回應'], ['unk', '沒人叫他 / 不確定']],
  recall: [['full', '記得'], ['part', '只記得一部分'], ['none', '完全不記得'], ['unk', '不確定']],
  // 舊版單一題目，只用來顯示舊紀錄
  aware: [['clear', '清楚，事後記得'], ['partial', '有點模糊'], ['lost', '叫不回應 / 完全不記得'], ['unk', '不確定']],
  moves: ['全身抽搐', '單側手腳抽動', '身體僵硬', '發呆、愣住', '嘴巴咂動或手摸東西', '突然跌倒', '眼睛或頭轉向一邊', '說不出話', '沒有明顯動作'],
  side: ['左邊', '右邊', '兩邊都有', '不確定'],
  aura: ['沒有預感', '胃往上衝', '聞到怪味', '似曾相識感', '突然害怕或不安', '手腳發麻', '看到閃光或影像', '頭暈'],
  triggers: ['睡眠不足', '忘記吃藥', '壓力大', '生病發燒', '喝酒', '月經期間', '閃爍的光', '不確定'],
  after: ['很快恢復', '很累想睡', '頭痛', '意識混亂', '說話不清', '單側無力', '肌肉痠痛'],
  events: ['咬到舌頭', '尿失禁', '跌倒受傷', ER],
  yesno: [['yes', '有'], ['no', '沒有']],
  daily: ['睡不好', '生病', '壓力大', '喝酒'],
};
// 選了這些就清掉同組其他選項（反之亦然）
const EXCL = new Set(['沒有預感', '沒有明顯動作', '不確定']);

// 發作型態：由病人與醫師一起設定，app 不自行判定。嚴重度愈高，圖上顏色愈深
const SEV = [[3, '嚴重'], [2, '中等'], [1, '輕微']];
const TYPE_PRESETS = [['只有預感、意識清楚', 1], ['發呆、叫不回應', 2], ['單側抽動', 2], ['全身抽搐', 3]];
// ILAE 2025 發作分類（Beniczky et al., Epilepsia 2025;66:1804–1823）：給醫師填「醫師的寫法」時挑選
const ILAE2025 = [
  ['FPC', 'Focal preserved consciousness seizure'],
  ['FIC', 'Focal impaired consciousness seizure'],
  ['FBTC', 'Focal-to-bilateral tonic-clonic seizure'],
  ['PC', 'Unknown whether focal or generalized – preserved consciousness seizure'],
  ['IC', 'Unknown whether focal or generalized – impaired consciousness seizure'],
  ['BTC', 'Unknown whether focal or generalized – bilateral tonic-clonic seizure'],
  ['TA', 'Typical absence seizure'],
  ['AA', 'Atypical absence seizure'],
  ['MA', 'Myoclonic absence seizure'],
  ['EMA', 'Eyelid myoclonia with / without absence'],
  ['GTC', 'Generalized tonic-clonic seizure'],
  ['GM', 'Generalized myoclonic seizure'],
  ['GC', 'Generalized clonic seizure'],
  ['GNM', 'Generalized negative myoclonic seizure'],
  ['GES', 'Generalized epileptic spasms'],
  ['GT', 'Generalized tonic seizure'],
  ['GA', 'Generalized atonic seizure'],
  ['GMA', 'Generalized myoclonic-atonic seizure'],
];
// 2017 → 2025 可直接對應的縮寫（impaired awareness 必屬 impaired consciousness）
const LEGACY_SAFE = [[/\bFIAS\b/g, 'FIC'], [/\bFBTCS\b/g, 'FBTC'], [/\bGTCS\b/g, 'GTC']];
// 無法直接對應：2017 FAS 若反應受損，在 2025 屬 FIC，須由醫師重新判斷
const LEGACY_REVIEW = /\b(FAS|FAwS)\b/;
const ilaeFull = abbr => (ILAE2025.find(([a]) => a === abbr) || [])[1] || '';
const RAMP = ['#0b3f3b', '#0f766e', '#2a9d8f', '#5fbfb2', '#a8ddd5'];
const NOTYPE = '#c9d1d6';

/* ---------- 小工具 ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const pad = n => String(n).padStart(2, '0');
const dkey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const sod = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const toLocalInput = d => `${dkey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const WD = '日一二三四五六';
const fmtDT = ts => { const d = new Date(ts); return `${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtDate = d => `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
const lab = (g, k) => { const o = OPT[g].find(x => Array.isArray(x) ? x[0] === k : x === k); return o ? (Array.isArray(o) ? o[1] : o) : ''; };
const cnt = s => Math.max(1, Number(s.cluster) || 1);
const byTimeDesc = () => [...S.seizures].sort((a, b) => b.ts.localeCompare(a.ts));
// 依嚴重度由高到低排序（同嚴重度維持建立順序）
const sortedTypes = () => [...S.types].sort((a, b) => b.sev - a.sev);
const typeOf = id => S.types.find(t => t.id === id) || null;
function typeColor(id) {
  const list = sortedTypes(), i = list.findIndex(t => t.id === id), n = list.length;
  if (i < 0) return NOTYPE;
  // 依型態數平均分散在深→淺色階上，相鄰型態才看得出差別
  const idx = n <= 1 ? 0 : n <= RAMP.length ? Math.round(i * (RAMP.length - 1) / (n - 1)) : Math.min(i, RAMP.length - 1);
  return RAMP[idx];
}
const sevLabel = v => (SEV.find(x => x[0] === v) || [0, ''])[1];
const dot = c => `<i class="dot" style="background:${c}"></i>`;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}

/* ---------- 儲存 ---------- */
function blank() {
  return { version: 1, types: [], seizures: [], meds: [], doses: {}, daily: {}, settings: { nickname: '', menses: false, agreed: false, lastBackup: null } };
}
// 舊資料的 2017 縮寫自動換成 2025（只換可確定對應的），原文留在 clinOld 供查
function migrateTypes(state) {
  (state.types || []).forEach(t => {
    if (!t.clin) return;
    let c = t.clin;
    LEGACY_SAFE.forEach(([re, to]) => { c = c.replace(re, to); });
    if (c !== t.clin) { t.clinOld = t.clinOld || t.clin; t.clin = c; }
  });
  return state;
}
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.version === 1) return migrateTypes(Object.assign(blank(), s, { settings: Object.assign(blank().settings, s.settings) }));
  } catch (e) { /* 讀不到就用空白資料 */ }
  return blank();
}
let S = load();
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); return true; }
  catch (e) { toast('儲存失敗：瀏覽器空間不足或被限制'); return false; }
}

/* ---------- 防止資料被瀏覽器清掉 ---------- */
// 請瀏覽器把這個網站的資料標成「長期保存」（不保證每支手機都同意）
async function requestPersist() {
  try {
    if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch (e) { /* 不支援就略過 */ }
}
async function persistStatus() {
  try {
    if (!navigator.storage || !navigator.storage.persisted) return 'unknown';
    return (await navigator.storage.persisted()) ? 'yes' : 'no';
  } catch (e) { return 'unknown'; }
}
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function daysSinceBackup() {
  const b = S.settings.lastBackup;
  return b ? Math.floor((sod(new Date()) - sod(parseKey(b))) / 864e5) : null;
}
function needBackup() {
  if (!S.seizures.length) return false;
  const d = daysSinceBackup();
  return d === null || d >= BACKUP_REMIND_DAYS;
}
// 備份：手機上優先用「分享」，可以直接存到雲端硬碟、檔案 app 或傳給自己；不支援再改成下載
async function backup() {
  const name = `癲癇日記備份_${dkey(new Date())}.json`;
  const text = JSON.stringify(S, null, 2);
  let done = false;
  try {
    const file = new File([text], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: '癲癇日記備份' });
      done = true;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return; // 使用者自己取消分享
  }
  if (!done) download(name, text, 'application/json');
  S.settings.lastBackup = dkey(new Date());
  save();
  toast('已備份');
  render();
}

/* ---------- 內建瀏覽器（Messenger、LINE、Instagram…）偵測 ---------- */
// 這些 App 內建的瀏覽器資料和 Safari／Chrome 分開存、容易被清掉，版面也常出問題
function inAppBrowser(ua = navigator.userAgent) {
  if (/MicroMessenger/i.test(ua)) return '微信';
  if (/\bLine\//i.test(ua)) return 'LINE';
  if (/Instagram/i.test(ua)) return 'Instagram';
  if (/FBAN|FBAV|FB_IAB|FBIOS|FB4A|Messenger/i.test(ua)) return 'Messenger／Facebook';
  return null;
}
function showInAppNotice() {
  const app = inAppBrowser(), el = $('#iab');
  if (!app || !el) return;
  let closed = false;
  try { closed = sessionStorage.getItem('iab-closed') === '1'; } catch (e) {}
  if (closed) return;
  const lineUrl = `${location.pathname}?openExternalBrowser=1${location.hash}`;
  el.innerHTML = `<h2>請改用 Safari 或 Chrome 開啟</h2>
    <p>你現在是在 <b>${esc(app)}</b> 裡面的瀏覽器。這裡存的紀錄和 Safari／Chrome 是分開的，關掉或更新 App 時可能會不見，畫面也可能顯示不完整。</p>
    <p>做法：點畫面右上或右下角的「⋯」，選「在 Safari 中開啟」或「以瀏覽器開啟」，然後加到主畫面。</p>
    <div class="row">
      ${app === 'LINE' ? `<a class="btn primary grow" href="${esc(lineUrl)}">用外部瀏覽器開啟</a>` : '<button type="button" class="btn primary grow" data-act="copy-url">複製網址</button>'}
      <button type="button" class="btn grow" data-act="iab-close">先繼續用</button>
    </div>`;
  el.hidden = false;
}

/* ---------- 吃藥相關計算 ---------- */
function medActiveOn(m, k) {
  return m.start <= k && (!m.stopped || k < m.stopped);
}
function doseStat(k) {
  // 回傳某天應吃幾次、實際打勾幾次
  const rec = S.doses[k] || {};
  let exp = 0, got = 0;
  for (const m of S.meds) {
    if (!medActiveOn(m, k)) continue;
    for (const sl of m.slots) { exp++; if (rec[`${m.id}|${sl}`]) got++; }
  }
  return { exp, got };
}

/* ---------- 共用片段 ---------- */
function doseList(k, onMedsPage = false) {
  const meds = S.meds.filter(m => medActiveOn(m, k));
  if (!meds.length) {
    if (onMedsPage) return `<p class="muted small">${S.meds.length ? '這一天沒有在吃的藥。' : '請先在下方新增要吃的藥。'}</p>`;
    return `<p class="muted small">還沒有設定要吃的藥。<a href="#meds">到「吃藥」頁新增</a></p>`;
  }
  const rec = S.doses[k] || {};
  let h = '<div class="dose-list">';
  for (const sl of SLOTS) for (const m of meds) {
    if (!m.slots.includes(sl)) continue;
    const key = `${m.id}|${sl}`, on = !!rec[key];
    h += `<button class="dose" type="button" data-dose="${esc(key)}" data-date="${k}" aria-pressed="${on}">
      <span class="box">${on ? '✓' : ''}</span><span><b>${esc(m.name)}</b> ${esc(m.dose)}</span><span class="slot">${sl}</span></button>`;
  }
  return h + '</div>';
}
function dailyOpts() { return OPT.daily.concat(S.settings.menses ? ['月經來潮'] : []); }
function dailyChips(k) {
  const on = S.daily[k] || [];
  return `<div class="chips">${dailyOpts().map(o =>
    `<button type="button" class="chip" data-daily="${esc(o)}" data-date="${k}" aria-pressed="${on.includes(o)}">${esc(o)}</button>`).join('')}</div>`;
}

/* ---------- 首頁 ---------- */
function viewHome() {
  const now = new Date(), today = dkey(now);
  const list = byTimeDesc();
  const last = list[0];
  const since = last ? Math.round((sod(now) - sod(new Date(last.ts))) / 864e5) : null;
  const from = addDays(sod(now), -29);
  const c30 = list.filter(s => new Date(s.ts) >= from).reduce((a, s) => a + cnt(s), 0);
  return `
  <a class="big-btn" href="#new">＋ 記錄一次發作</a>
  <div class="stats">
    <div class="stat"><div class="num">${since === null ? '—' : since}</div><div class="lbl">${since === null ? '還沒有發作紀錄' : '距離上次發作（天）'}</div></div>
    <div class="stat"><div class="num">${c30}</div><div class="lbl">最近 30 天發作次數</div></div>
  </div>
  ${needBackup() ? `<section class="card tip" id="backup-remind"><h2>記得備份你的紀錄</h2>
    <p class="small" style="margin:-4px 0 10px">${daysSinceBackup() === null ? '你還沒有備份過。' : `距離上次備份已經 ${daysSinceBackup()} 天。`}紀錄只存在這支手機，清除瀏覽器資料或換手機就會不見。</p>
    <button type="button" class="btn primary block" data-act="backup">現在備份</button></section>` : ''}
  <section class="card"><h2>今天的藥</h2>${doseList(today)}</section>
  <section class="card"><h2>今天的狀況</h2>
    <p class="small muted" style="margin:-4px 0 10px">有的話點一下，回診時比較看得出和發作的關係</p>${dailyChips(today)}</section>
  <section class="card tip"><h2>身旁的人看到發作時</h2><ul>
    <li>保持冷靜，看一下時間</li>
    <li>移開旁邊危險的東西，頭下面墊軟的</li>
    <li>讓他側躺；不要塞東西到嘴裡，不要用力壓住</li>
    <li><b>超過 5 分鐘，或一次接一次都沒醒來，請打 119</b></li>
    <li>方便的話，用手機錄下過程給醫師看</li>
  </ul></section>`;
}

/* ---------- 紀錄列表 ---------- */
function viewLog() {
  const list = byTimeDesc();
  if (!list.length) return `<h1>發作紀錄</h1><div class="empty">還沒有紀錄。<br><br><a class="btn primary" href="#new">＋ 記錄一次發作</a></div>`;
  let h = '<h1>發作紀錄</h1>', cur = '';
  for (const s of list) {
    const d = new Date(s.ts), m = `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`;
    if (m !== cur) { h += `<div class="month-h">${m}</div>`; cur = m; }
    const bits = [lab('dur', s.dur), ...(s.moves || [])].filter(Boolean).join('、');
    const ty = typeOf(s.type);
    const tags = [
      ty ? `<span class="tag">${dot(typeColor(ty.id))}${esc(ty.name)}</span>` : '',
      cnt(s) > 1 ? `<span class="tag">連續 ${cnt(s)} 次</span>` : '',
      s.dur === '5m+' ? '<span class="tag red">超過 5 分鐘</span>' : '',
      (s.events || []).includes(ER) ? '<span class="tag red">急診</span>' : '',
      s.video === 'yes' ? '<span class="tag">有錄影</span>' : '',
    ].join('');
    h += `<a class="entry" href="#edit/${s.id}"><div class="when">${fmtDT(s.ts)}</div>
      <div class="what">${esc(bits) || '（未填細節）'}</div>${tags ? `<div style="margin-top:6px">${tags}</div>` : ''}</a>`;
  }
  return h;
}

/* ---------- 發作紀錄表單 ---------- */
let draft = null;
function chipQ(title, g, opts, multi, hint = '') {
  const v = draft[g];
  const items = opts.map(o => {
    const [k, l] = Array.isArray(o) ? o : [o, o];
    const on = multi ? v.includes(k) : v === k;
    return `<button type="button" class="chip" data-chip="${g}" data-k="${esc(k)}" data-multi="${multi ? 1 : 0}" aria-pressed="${on}">${esc(l)}</button>`;
  }).join('');
  return `<div class="q"><span class="qt">${title}</span>${hint ? `<div class="qh">${hint}</div>` : ''}
    <div class="chips" role="group" aria-label="${esc(title)}">${items}</div></div>`;
}
function viewForm(id) {
  const ex = id ? S.seizures.find(s => s.id === id) : null;
  if (id && !ex) return `<div class="empty">找不到這筆紀錄。<br><a href="#log">回到紀錄</a></div>`;
  draft = ex ? JSON.parse(JSON.stringify(ex)) : {
    id: null, type: null, ts: toLocalInput(new Date()), dur: null, respond: null, recall: null, moves: [], side: null, aura: [],
    triggers: [], after: [], events: [], rescue: null, video: null, cluster: 1, note: '',
  };
  return `
  <h1>${ex ? '修改發作紀錄' : '記錄一次發作'}</h1>
  <p class="muted small" style="margin-top:-6px">不確定的可以先跳過，之後再補。家人或目擊者也可以幫忙填。</p>
  <div class="card">
    ${S.types.length
      ? chipQ('這次是哪一種發作？', 'type', sortedTypes().map(t => [t.id, t.name]), false, '依你和醫師一起設定的型態選；都不像就先跳過')
      : `<div class="q"><span class="qt">這次是哪一種發作？</span><div class="qh">還沒設定你的發作型態。<a href="#settings">到「設定」新增</a>，建議回診時請醫師一起設定。</div></div>`}
    <div class="q"><label class="qt" for="f-ts">什麼時候開始？</label><input type="datetime-local" id="f-ts" value="${esc(draft.ts)}"></div>
    ${chipQ('大概多久？', 'dur', OPT.dur, false)}
    <div class="q"><span class="qt">這次連續發作了幾次？</span>
      <div class="qh">中間沒有完全醒來、或很快又再發作，算在同一次</div>
      <div class="stepper"><button type="button" data-act="minus" aria-label="減少">−</button>
      <output id="f-cluster">${cnt(draft)}</output><button type="button" data-act="plus" aria-label="增加">＋</button><span>次</span></div></div>
  </div>
  <div class="card"><h2>發作時的樣子</h2>
    ${draft.aware ? `<div class="q"><span class="qt">意識（舊版題目）</span><div class="qh">這筆紀錄當時填的是「${esc(lab('aware', draft.aware))}」。可以照下面兩題重新填，比較精確。</div></div>` : ''}
    ${chipQ('發作時叫他，有沒有反應？', 'respond', OPT.respond, false, '旁人看到的：叫名字、拍肩膀時能不能回應')}
    ${chipQ('事後記得發作時發生的事嗎？', 'recall', OPT.recall, false, '本人回想：記不記得當時周圍發生什麼')}
    ${chipQ('看到哪些動作？', 'moves', OPT.moves, true, '可以複選')}
    ${chipQ('如果偏向一邊，是哪一邊？', 'side', OPT.side, false)}
    ${chipQ('發作前有沒有預感？', 'aura', OPT.aura, true, '可以複選')}
  </div>
  <div class="card"><h2>前後的狀況</h2>
    ${chipQ('可能的原因', 'triggers', OPT.triggers, true, '可以複選')}
    ${chipQ('發作後', 'after', OPT.after, true, '可以複選')}
    ${chipQ('有沒有發生這些事？', 'events', OPT.events, true, '可以複選')}
    ${chipQ('有用急救藥嗎？', 'rescue', OPT.yesno, false)}
    ${chipQ('有錄影嗎？', 'video', OPT.yesno, false, '影片留在手機相簿就好，回診時直接給醫師看')}
  </div>
  <div class="card"><div class="q" style="margin:0"><label class="qt" for="f-note">其他想跟醫師說的</label>
    <textarea id="f-note" placeholder="例如：當時在做什麼、誰看到的">${esc(draft.note)}</textarea></div></div>
  <div class="sticky-actions"><a class="btn" href="#${ex ? 'log' : 'home'}">取消</a><button type="button" class="btn primary" data-act="save">儲存</button></div>
  ${ex ? '<button type="button" class="btn danger block" data-act="del" style="margin-top:8px">刪除這筆紀錄</button>' : ''}`;
}
function onChip(btn) {
  const g = btn.dataset.chip, k = btn.dataset.k, multi = btn.dataset.multi === '1';
  if (multi) {
    let arr = draft[g];
    if (arr.includes(k)) arr = arr.filter(x => x !== k);
    else if (EXCL.has(k)) arr = [k];
    else arr = arr.filter(x => !EXCL.has(x)).concat(k);
    draft[g] = arr;
  } else {
    draft[g] = draft[g] === k ? null : k;
  }
  $$(`[data-chip="${g}"]`).forEach(b => {
    b.setAttribute('aria-pressed', String(multi ? draft[g].includes(b.dataset.k) : draft[g] === b.dataset.k));
  });
}
function saveSeizure() {
  const ts = $('#f-ts').value;
  if (!ts) { toast('請填發作時間'); $('#f-ts').focus(); return; }
  if (new Date(ts) > new Date(Date.now() + 10 * 60e3)) { toast('時間比現在還晚，請再確認'); return; }
  draft.ts = ts;
  draft.note = $('#f-note').value.trim();
  if (draft.id) {
    const i = S.seizures.findIndex(s => s.id === draft.id);
    S.seizures[i] = draft;
  } else {
    draft.id = uid();
    S.seizures.push(draft);
  }
  if (save()) { toast('已儲存'); requestPersist(); location.hash = '#log'; }
}

/* ---------- 吃藥 ---------- */
let medDraft = { id: null, name: '', dose: '', slots: [] };
let medsDate = null;
function viewMeds() {
  const today = dkey(new Date());
  const k = medsDate || today;
  const active = S.meds.filter(m => !m.stopped);
  const stopped = S.meds.filter(m => m.stopped);
  const medRow = m => `<div class="row" style="padding:10px 0;border-bottom:1px solid var(--line)">
      <div class="grow"><b>${esc(m.name)}</b> ${esc(m.dose)}<div class="small muted">${m.slots.join('、')}・${m.start.replace(/-/g, '/')} 開始${m.stopped ? `・${m.stopped.replace(/-/g, '/')} 停用` : ''}</div></div>
      ${m.stopped
        ? `<button type="button" class="btn" data-act="resume-med" data-id="${m.id}">恢復</button>`
        : `<button type="button" class="btn" data-act="edit-med" data-id="${m.id}">修改</button>
           <button type="button" class="btn" data-act="stop-med" data-id="${m.id}">停用</button>`}
    </div>`;
  // 最近 7 天打卡狀況
  const days = Array.from({ length: 7 }, (_, i) => addDays(sod(new Date()), i - 6));
  const week = active.length ? `<div class="table-wrap"><table style="font-size:14px"><tr><th></th>${days.map(d => `<th style="text-align:center;padding:6px 2px">${WD[d.getDay()]}<br>${d.getDate()}</th>`).join('')}</tr>
    ${active.map(m => `<tr><td>${esc(m.name)}</td>${days.map(d => {
      const dk = dkey(d);
      if (!medActiveOn(m, dk)) return '<td style="text-align:center" class="muted">·</td>';
      const rec = S.doses[dk] || {};
      const got = m.slots.filter(sl => rec[`${m.id}|${sl}`]).length;
      const ok = got === m.slots.length;
      return `<td style="text-align:center;padding:8px 2px;color:${ok ? 'var(--primary)' : 'var(--danger)'};font-weight:700">${got}/${m.slots.length}</td>`;
    }).join('')}</tr>`).join('')}</table></div>` : '<p class="muted small">新增藥物後會顯示</p>';

  return `
  <h1>吃藥</h1>
  <section class="card"><h2>打勾記錄</h2>
    <div class="q"><label class="qt small" for="m-date">日期（可以補記前幾天）</label>
      <input type="date" id="m-date" value="${k}" max="${today}"></div>
    ${doseList(k, true)}
  </section>
  <section class="card"><h2>最近 7 天</h2>${week}</section>
  <section class="card"><h2>${medDraft.id ? '修改藥物' : '新增藥物'}</h2>
    <div class="q"><label class="qt" for="m-name">藥名</label><input type="text" id="m-name" value="${esc(medDraft.name)}" placeholder="例如：Keppra（優閒）"></div>
    <div class="q"><label class="qt" for="m-dose">每次吃多少</label><input type="text" id="m-dose" value="${esc(medDraft.dose)}" placeholder="例如：500 mg 一顆"></div>
    <div class="q"><label class="qt" for="m-start">從哪一天開始吃</label><input type="date" id="m-start" value="${esc(medDraft.start || today)}" max="${today}"></div>
    <div class="q"><span class="qt">什麼時候吃？</span><div class="chips">${SLOTS.map(sl =>
      `<button type="button" class="chip" data-slot="${sl}" aria-pressed="${medDraft.slots.includes(sl)}">${sl}</button>`).join('')}</div></div>
    <div class="row">${medDraft.id ? '<button type="button" class="btn" data-act="cancel-med">取消</button>' : ''}
      <button type="button" class="btn primary grow" data-act="save-med">${medDraft.id ? '儲存修改' : '加入'}</button></div>
    <p class="small muted" style="margin:10px 0 0">醫師調整劑量時，建議把舊的「停用」、再新增一筆，回診時才看得出變化。</p>
  </section>
  <section class="card"><h2>目前在吃</h2>${active.length ? active.map(medRow).join('') : '<p class="muted small">還沒有</p>'}</section>
  ${stopped.length ? `<section class="card"><h2>已停用</h2>${stopped.map(medRow).join('')}</section>` : ''}`;
}
function saveMed() {
  const name = $('#m-name').value.trim(), dose = $('#m-dose').value.trim();
  if (!name) { toast('請填藥名'); $('#m-name').focus(); return; }
  if (!medDraft.slots.length) { toast('請選什麼時候吃'); return; }
  const today = dkey(new Date());
  const start = $('#m-start').value && $('#m-start').value <= today ? $('#m-start').value : today;
  const slots = SLOTS.filter(s => medDraft.slots.includes(s));
  if (medDraft.id) {
    const m = S.meds.find(x => x.id === medDraft.id);
    Object.assign(m, { name, dose, slots, start });
  } else {
    S.meds.push({ id: uid(), name, dose, slots, start, stopped: null });
  }
  medDraft = { id: null, name: '', dose: '', slots: [], start: null };
  if (save()) { toast('已儲存'); render(); }
}

/* ---------- 回診摘要 ---------- */
let range = 3; // 月
function tally(arrs) {
  const m = new Map();
  arrs.flat().filter(Boolean).forEach(k => m.set(k, (m.get(k) || 0) + 1));
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}
function tallyBlock(title, rows, unit = '次') {
  if (!rows.length) return '';
  return `<div style="margin-top:12px"><div class="small muted" style="font-weight:700">${title}</div>
    <div class="kv">${rows.map(([k, n]) => `<div>${esc(k)}</div><div>${n} ${unit}</div>`).join('')}</div></div>`;
}
function monthBars(start, end, list) {
  const months = [];
  for (let d = new Date(start.getFullYear(), start.getMonth(), 1); d <= end; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    months.push({ y: d.getFullYear(), m: d.getMonth(), n: 0, by: {} });
  }
  const NONE = '_none';
  const keyOf = s => (typeOf(s.type) ? s.type : NONE);
  list.forEach(s => {
    const x = new Date(s.ts), it = months.find(o => o.y === x.getFullYear() && o.m === x.getMonth());
    if (!it) return;
    it.n += cnt(s);
    it.by[keyOf(s)] = (it.by[keyOf(s)] || 0) + cnt(s);
  });
  // 疊加順序：最嚴重（最深色）在最底層，未指定型態在最上層
  const order = [...sortedTypes().map(t => t.id), NONE];
  const colorOf = k => (k === NONE ? NOTYPE : typeColor(k));
  const nameOf = k => (k === NONE ? '未指定型態' : typeOf(k).name);
  const max = Math.max(1, ...months.map(o => o.n));
  const bw = 34, gap = 14, H = 160, top = 22, bottom = 26, left = 8;
  const W = left * 2 + months.length * (bw + gap) - gap;
  let g = '';
  months.forEach((o, i) => {
    const x = left + i * (bw + gap);
    let y = H - bottom;
    for (const k of order) {
      const v = o.by[k];
      if (!v) continue;
      const h = (v / max) * (H - top - bottom);
      y -= h;
      g += `<rect x="${x}" y="${y}" width="${bw}" height="${h}" fill="${colorOf(k)}" stroke="#fff" stroke-width="1"><title>${o.m + 1} 月・${esc(nameOf(k))}：${v} 次</title></rect>`;
    }
    g += `<text x="${x + bw / 2}" y="${y - 6}" text-anchor="middle" font-size="13" font-weight="700" fill="#1c2830">${o.n}</text>
      <text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle" font-size="12" fill="#5d6b75">${o.m + 1}月</text>`;
  });
  g += `<line x1="0" x2="${W}" y1="${H - bottom}" y2="${H - bottom}" stroke="#d5dde2"/>`;
  // 圖例只列這段期間出現過的型態
  const present = order.filter(k => months.some(o => o.by[k]));
  const legend = present.length > 1 || (present[0] && present[0] !== NONE)
    ? `<div class="legend">${present.map(k => `<span><i style="background:${colorOf(k)}"></i>${esc(nameOf(k))}</span>`).join('')}</div>` : '';
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" style="max-width:${Math.round(W * 1.5)}px" role="img" aria-label="每月發作次數，依型態疊加">${g}</svg>${legend}`;
}
function heatmap(start, end, list) {
  const s0 = addDays(start, -start.getDay());
  const weeks = Math.ceil((Math.round((end - s0) / 864e5) + 1) / 7);
  const c = 13, gp = 3, left = 20, top = 18;
  const W = left + weeks * (c + gp) + 14, H = top + 7 * (c + gp);
  const EMPTY = '#eef2f4', NONE = '_none';
  // 每天：總次數＋當天最嚴重的型態（排序愈前愈嚴重，未指定型態最後）
  const rank = [...sortedTypes().map(t => t.id), NONE];
  const keyOf = s => (typeOf(s.type) ? s.type : NONE);
  const days = {};
  list.forEach(s => {
    const k = dkey(new Date(s.ts)), d = days[k] = days[k] || { n: 0, worst: NONE, names: [] };
    d.n += cnt(s);
    if (rank.indexOf(keyOf(s)) < rank.indexOf(d.worst)) d.worst = keyOf(s);
    d.names.push(typeOf(s.type) ? typeOf(s.type).name : '未指定型態');
  });
  const colorOf = k => (k === NONE ? NOTYPE : typeColor(k));
  // 深色格子配白字，淺色格子配深字
  const ink = hex => { const v = parseInt(hex.slice(1), 16); return (0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) < 150 ? '#fff' : '#1c2830'; };
  let g = '', lastW = -9;
  ['一', '三', '五'].forEach((t, i) => { g += `<text x="0" y="${top + (i * 2 + 1) * (c + gp) + 11}" font-size="11" fill="#5d6b75">${t}</text>`; });
  for (let w = 0; w < weeks; w++) {
    // 月份標籤：標在「含每月 1 號」的那一週；第一週標起始月；太擠就略過
    let lbl = null;
    for (let r = 0; r < 7; r++) {
      const d = addDays(s0, w * 7 + r);
      if (d >= start && d <= end && (d.getDate() === 1 || (w === 0 && lbl === null))) lbl = d.getMonth() + 1;
    }
    if (lbl !== null && w - lastW >= 3) {
      g += `<text x="${left + w * (c + gp)}" y="12" font-size="11" fill="#5d6b75">${lbl}月</text>`;
      lastW = w;
    }
    for (let r = 0; r < 7; r++) {
      const d = addDays(s0, w * 7 + r);
      if (d < start || d > end) continue;
      const day = days[dkey(d)], x = left + w * (c + gp), y = top + r * (c + gp);
      const fill = day ? colorOf(day.worst) : EMPTY;
      const tip = day ? `${fmtDate(d)}：${day.n} 次（${[...new Set(day.names)].join('、')}）` : `${fmtDate(d)}：沒有發作`;
      g += `<rect x="${x}" y="${y}" width="${c}" height="${c}" rx="3" fill="${fill}"><title>${esc(tip)}</title></rect>`;
      if (day && day.n > 1) {
        g += `<text x="${x + c / 2}" y="${y + 10}" text-anchor="middle" font-size="9" font-weight="700" fill="${ink(fill)}" pointer-events="none">${day.n > 9 ? '9+' : day.n}</text>`;
      }
    }
  }
  const present = rank.filter(k => Object.values(days).some(d => d.worst === k));
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" style="max-width:${Math.round(W * 1.6)}px" role="img" aria-label="每日發作月曆，依當天最嚴重的型態上色">${g}</svg>
    <div class="legend"><span><i style="background:${EMPTY}"></i>沒有發作</span>${present.map(k =>
      `<span><i style="background:${colorOf(k)}"></i>${esc(k === NONE ? '未指定型態' : typeOf(k).name)}</span>`).join('')}</div>
    <p class="small muted" style="margin:6px 0 0">一天有多種發作時，顯示最嚴重的那一種；格子裡的數字是當天次數（2 次以上才標）。</p>`;
}
function viewSummary() {
  const end = sod(new Date());
  const start = new Date(end.getFullYear(), end.getMonth() - range, end.getDate() + 1);
  const endX = addDays(end, 1);
  const list = S.seizures.filter(s => { const d = new Date(s.ts); return d >= start && d < endX; })
    .sort((a, b) => a.ts.localeCompare(b.ts));
  const total = list.reduce((a, s) => a + cnt(s), 0);
  const byDay = {};
  list.forEach(s => { const k = dkey(new Date(s.ts)); byDay[k] = (byDay[k] || 0) + cnt(s); });
  const nDays = Math.round((endX - start) / 864e5);

  // 最長無發作期間
  let prev = start, longest = 0;
  for (const k of Object.keys(byDay).sort()) { const d = parseKey(k); longest = Math.max(longest, Math.round((d - prev) / 864e5)); prev = addDays(d, 1); }
  longest = Math.max(longest, Math.round((endX - prev) / 864e5));

  // 服藥：只有在這段期間有打過勾才計算，避免沒用打卡功能被算成全漏
  let exp = 0, got = 0, used = false;
  for (let d = new Date(start); d < endX; d = addDays(d, 1)) {
    const k = dkey(d), st = doseStat(k);
    exp += st.exp; got += st.got;
    if (S.doses[k] && Object.values(S.doses[k]).some(Boolean)) used = true;
  }
  const seizureDays = Object.keys(byDay);
  const missedNear = used ? seizureDays.filter(k => {
    const d = parseKey(k);
    return [d, addDays(d, -1)].some(x => { const st = doseStat(dkey(x)); return st.got < st.exp; });
  }).length : null;
  const flagsNear = tally(seizureDays.map(k => {
    const d = parseKey(k);
    return [...new Set([...(S.daily[k] || []), ...(S.daily[dkey(addDays(d, -1))] || [])])];
  }));

  // 各型態次數（嚴重的在前）
  const typeRows = [...sortedTypes(), null].map(t => {
    const n = list.filter(s => (t ? s.type === t.id : !typeOf(s.type))).reduce((a, s) => a + cnt(s), 0);
    if (!n || (!t && !S.types.length)) return '';
    const label = t ? `${esc(t.name)}${t.clin ? `（${esc(t.clin)}）` : ''}` : '未指定型態';
    return `<div style="padding-left:12px">${dot(t ? typeColor(t.id) : NOTYPE)}${label}</div><div>${n} 次</div>`;
  }).join('');
  const long5 = list.filter(s => s.dur === '5m+').length;
  const er = list.filter(s => (s.events || []).includes(ER)).length;
  const rescue = list.filter(s => s.rescue === 'yes').length;
  const meds = S.meds.filter(m => m.start < dkey(endX) && (!m.stopped || m.stopped > dkey(start)));

  const rows = list.slice().reverse().map(s => {
    const ty = typeOf(s.type);
    const desc = [ty ? `【${ty.name}】` : '',
      s.respond ? `反應：${lab('respond', s.respond)}` : '', s.recall ? `事後：${lab('recall', s.recall)}` : '',
      s.aware && !s.respond && !s.recall ? lab('aware', s.aware) : '', ...(s.moves || []), s.side && s.side !== '不確定' ? `偏${s.side}` : ''].filter(Boolean).join('、');
    const extra = [...(s.aura || []).filter(x => x !== '沒有預感').map(x => `預感：${x}`), ...(s.events || []), s.rescue === 'yes' ? '用急救藥' : '', s.note].filter(Boolean).join('；');
    return `<tr><td style="white-space:nowrap">${fmtDT(s.ts)}${cnt(s) > 1 ? `<br><span class="tag">連續 ${cnt(s)} 次</span>` : ''}</td>
      <td style="white-space:nowrap">${esc(lab('dur', s.dur) || '—')}</td><td>${esc(desc || '—')}${extra ? `<div class="small muted">${esc(extra)}</div>` : ''}</td></tr>`;
  }).join('');

  return `
  <h1 class="no-print">回診摘要</h1>
  <div class="seg no-print">${[1, 3, 6, 12].map(n =>
    `<button type="button" class="chip" data-range="${n}" aria-pressed="${range === n}">近 ${n} 個月</button>`).join('')}</div>

  <section class="card">
    <h2>癲癇日記・回診摘要${S.settings.nickname ? `（${esc(S.settings.nickname)}）` : ''}</h2>
    <div class="small muted">期間 ${fmtDate(start)} – ${fmtDate(end)}（${nDays} 天）・產生於 ${fmtDate(new Date())}</div>
    <div class="kv" style="margin-top:12px">
      <div>發作總次數</div><div>${total} 次</div>
      ${typeRows}
      <div>有發作的天數</div><div>${seizureDays.length} 天</div>
      <div>最長沒有發作</div><div>${longest} 天</div>
      <div>超過 5 分鐘</div><div>${long5} 次</div>
      <div>用急救藥</div><div>${rescue} 次</div>
      <div>叫救護車 / 急診</div><div>${er} 次</div>
      <div>服藥打勾率</div><div>${used && exp ? Math.round(got / exp * 100) + '%' : '未使用打卡'}</div>
      ${missedNear !== null ? `<div>發作當天或前一天有漏藥</div><div>${missedNear} / ${seizureDays.length} 天</div>` : ''}
    </div>
  </section>

  <section class="card"><h2>每月次數</h2>${monthBars(start, end, list)}</section>
  <section class="card"><h2>每日月曆</h2>${heatmap(start, end, list)}</section>

  ${list.length ? `<section class="card"><h2>常見的樣子與誘因</h2>
    ${tallyBlock('叫他有沒有反應', tally(list.map(s => lab('respond', s.respond))))}
    ${tallyBlock('事後記不記得', tally(list.map(s => lab('recall', s.recall))))}
    ${tallyBlock('意識（舊版題目）', tally(list.filter(s => !s.respond && !s.recall).map(s => lab('aware', s.aware))))}
    ${tallyBlock('動作', tally(list.map(s => s.moves)))}
    ${tallyBlock('預感', tally(list.map(s => s.aura)))}
    ${tallyBlock('自己認為的原因', tally(list.map(s => s.triggers)))}
    ${tallyBlock('發作當天或前一天的狀況', flagsNear, '天')}
    ${tallyBlock('發作後', tally(list.map(s => s.after)))}
  </section>` : ''}

  <section class="card"><h2>這段期間的藥物</h2>${meds.length ? `<div class="table-wrap"><table><tr><th>藥名</th><th>劑量</th><th>時間</th><th>期間</th></tr>
    ${meds.map(m => `<tr><td>${esc(m.name)}</td><td>${esc(m.dose)}</td><td>${m.slots.join('、')}</td><td class="small">${m.start.replace(/-/g, '/')} 起${m.stopped ? `<br>${m.stopped.replace(/-/g, '/')} 停` : ''}</td></tr>`).join('')}</table></div>`
    : '<p class="muted small">沒有藥物紀錄</p>'}</section>

  <section class="card"><h2>每次發作明細</h2>${rows ? `<div class="table-wrap"><table><tr><th>時間</th><th>長度</th><th>樣子</th></tr>${rows}</table></div>` : '<p class="muted small">這段期間沒有發作紀錄</p>'}</section>

  ${(() => {
    // 摘要裡用到的 ILAE 2025 縮寫，附上全名，方便其他醫師閱讀
    const used = [...new Set(S.types.filter(t => list.some(s => s.type === t.id))
      .flatMap(t => (t.clin || '').split(/[^A-Za-z]+/)).filter(a => ilaeFull(a)))];
    return used.length ? `<p class="small muted">發作型態縮寫依 ILAE 2025 分類：${used.map(a => `${a} = ${esc(ilaeFull(a))}`).join('；')}。</p>` : '';
  })()}
  <p class="small muted">本摘要由病人或家屬自行記錄，僅供就診時參考，不是醫療診斷。</p>
  <div class="row no-print"><button type="button" class="btn primary grow" data-act="print">列印 / 存成 PDF</button></div>`;
}

/* ---------- 設定 ---------- */
let typeDraft = { id: null, name: '', clin: '', sev: 2 };
function typesCard() {
  const rows = sortedTypes().map(t => {
    const used = S.seizures.filter(s => s.type === t.id).length;
    return `<div class="row" style="padding:10px 0;border-bottom:1px solid var(--line)">
      <div class="grow">${dot(typeColor(t.id))}<b>${esc(t.name)}</b>${t.clin ? ` <span class="small muted">（${esc(t.clin)}）</span>` : ''}
        <div class="small muted">${sevLabel(t.sev)}・已記錄 ${used} 筆${t.clinOld ? `・原為 ${esc(t.clinOld)}，已更新為 ILAE 2025 用語` : ''}</div>
        ${LEGACY_REVIEW.test(t.clin || '') ? `<div class="small" style="color:var(--warn-ink)">「${esc(t.clin)}」是 2017 年的分類用語，請醫師依 ILAE 2025 重新判斷是 FPC 或 FIC</div>` : ''}</div>
      <button type="button" class="btn" data-act="edit-type" data-id="${t.id}">修改</button>
      <button type="button" class="btn danger" data-act="del-type" data-id="${t.id}">刪除</button></div>`;
  }).join('');
  const presets = TYPE_PRESETS.filter(([n]) => !S.types.some(t => t.name === n));
  return `<section class="card" id="types-card"><h2>我的發作型態</h2>
    <p class="small muted" style="margin-top:-4px">建議回診時和醫師一起設定。記錄時點一下是哪一種，回診摘要的長條圖會依型態疊加，愈嚴重的顏色愈深。</p>
    ${rows || '<p class="muted small">還沒有設定</p>'}
    <div style="margin-top:14px">
      ${!typeDraft.id && presets.length ? `<div class="q"><span class="qt small">常見的寫法（點一下帶入）</span><div class="chips">${presets.map(([n, v]) =>
        `<button type="button" class="chip" data-preset="${esc(n)}" data-sev="${v}">${esc(n)}</button>`).join('')}</div></div>` : ''}
      <div class="q"><label class="qt" for="t-name">型態名稱（用自己看得懂的話）</label>
        <input type="text" id="t-name" value="${esc(typeDraft.name)}" placeholder="例如：發呆、嘴巴咂動"></div>
      <div class="q"><label class="qt" for="t-clin">醫師的寫法（可留空）</label>
        <div class="qh">請醫師依 ILAE 2025 分類填寫，點欄位可從清單挑選</div>
        <input type="text" id="t-clin" list="ilae2025" autocomplete="off" autocapitalize="characters" value="${esc(typeDraft.clin)}" placeholder="例如：FIC、FBTC">
        <datalist id="ilae2025">${ILAE2025.map(([a, f]) => `<option value="${a}" label="${esc(f)}">${esc(f)}</option>`).join('')}</datalist></div>
      <div class="q"><span class="qt">嚴重程度</span><div class="chips">${SEV.map(([v, l]) =>
        `<button type="button" class="chip" data-tsev="${v}" aria-pressed="${typeDraft.sev === v}">${l}</button>`).join('')}</div></div>
      <div class="row">${typeDraft.id ? '<button type="button" class="btn" data-act="cancel-type">取消</button>' : ''}
        <button type="button" class="btn primary grow" data-act="save-type">${typeDraft.id ? '儲存修改' : '加入這個型態'}</button></div>
    </div></section>`;
}
function readTypeInputs() {
  typeDraft.name = $('#t-name').value;
  typeDraft.clin = $('#t-clin').value;
}
function saveType() {
  readTypeInputs();
  const name = typeDraft.name.trim(), clin = typeDraft.clin.trim();
  if (!name) { toast('請填型態名稱'); $('#t-name').focus(); return; }
  if (typeDraft.id) {
    const t = typeOf(typeDraft.id);
    if (t.clin !== clin) delete t.clinOld; // 醫師親自改過，就不再顯示自動轉換的註記
    Object.assign(t, { name, clin, sev: typeDraft.sev });
  }
  else S.types.push({ id: uid(), name, clin, sev: typeDraft.sev });
  typeDraft = { id: null, name: '', clin: '', sev: 2 };
  if (save()) { toast('已儲存'); render(); $('#types-card').scrollIntoView({ block: 'start' }); }
}
function viewSettings() {
  return `
  <h1>設定</h1>
  ${typesCard()}
  <section class="card"><h2>個人</h2>
    <div class="q"><label class="qt" for="s-nick">稱呼（只會出現在回診摘要上，可留空）</label>
      <input type="text" id="s-nick" value="${esc(S.settings.nickname)}" placeholder="例如：小明"></div>
    <div class="q" style="margin:0"><span class="qt">要記錄月經嗎？</span>
      <div class="qh">打開後，首頁「今天的狀況」會多一個「月經來潮」，可以看出發作和週期的關係</div>
      <div class="chips"><button type="button" class="chip" data-act="menses" aria-pressed="${S.settings.menses}">記錄月經</button></div></div>
  </section>
  <section class="card" id="protect-card"><h2>保護你的資料</h2>
    <p class="small" style="margin-top:-4px">紀錄只存在這支手機的瀏覽器裡，不在任何伺服器上。以下情況資料會不見，請特別注意：</p>
    <ul class="small" style="margin:0 0 10px;padding-left:22px">
      <li><b>清除瀏覽器資料</b>：例如 iPhone「設定 › Safari › 清除瀏覽紀錄和網站資料」，或 Chrome「清除瀏覽資料」勾選「Cookie 和網站資料」</li>
      <li><b>用無痕模式</b>開啟：關掉視窗就全部消失</li>
      <li><b>換手機、重灌</b>：新手機要用備份檔還原</li>
      <li><b>很久沒打開</b>：iPhone 的 Safari 可能自動清掉久未使用網站的資料</li>
    </ul>
    <p class="small" style="margin:0 0 6px"><b>建議做法</b></p>
    <ul class="small" style="margin:0 0 10px;padding-left:22px">
      <li>加到手機主畫面，從主畫面的圖示打開（iPhone：Safari 分享 › 加入主畫面；Android：Chrome 選單 › 安裝應用程式）</li>
      <li>每個月備份一次，存到自己的雲端硬碟、檔案 app，或傳給自己的 LINE Keep；超過 ${BACKUP_REMIND_DAYS} 天沒備份，首頁會提醒</li>
      <li>回診前印出回診摘要，紙本也是一份紀錄</li>
    </ul>
    <div class="kv small" style="margin-bottom:12px">
      <div>從主畫面開啟</div><div id="st-standalone">${isStandalone() ? '是' : '否'}</div>
      <div>瀏覽器同意長期保存</div><div id="st-persist">檢查中…</div>
      <div>上次備份</div><div id="st-backup">${S.settings.lastBackup ? S.settings.lastBackup.replace(/-/g, '/') : '還沒備份過'}</div>
    </div>
    <button type="button" class="btn primary block" data-act="backup">現在備份</button>
  </section>
  <section class="card"><h2>備份與匯出</h2>
    <p class="small muted" style="margin-top:-4px">備份檔可以在新手機用「從備份檔還原」放回去。Excel 表格是給醫師或自己整理用，無法還原。</p>
    <div class="row">
      <button type="button" class="btn grow" data-act="export-json">下載備份檔</button>
      <button type="button" class="btn grow" data-act="export-csv">匯出 Excel 用表格</button>
    </div>
    <div class="row" style="margin-top:10px">
      <label class="btn grow" for="s-import">從備份檔還原</label>
      <input type="file" id="s-import" accept="application/json,.json" hidden>
    </div>
  </section>
  <section class="card"><h2>關於這個工具</h2>
    <p class="small">這是幫助你記錄發作與吃藥情形的個人日記，回診時讓醫師更快了解你的狀況。</p>
    <p class="small">它<b>不會</b>判斷發作類型、不會偵測或預測發作，也不提供用藥建議；身體有任何狀況請以醫師的判斷為準。</p>
    <p class="small">你的資料<b>不會上傳</b>到任何地方，開發者也看不到。只有你自己選擇下載或列印時，資料才會離開這支手機。</p>
  </section>
  <section class="card"><h2>清除資料</h2>
    <button type="button" class="btn danger block" data-act="wipe">刪除這支手機上的全部紀錄</button>
  </section>
  <p class="small muted" style="text-align:center">原型 v0.1</p>`;
}
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportCSV() {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['開始時間', '型態', '醫師的寫法', '長度', '連續次數', '叫他有沒有反應', '事後記不記得', '意識（舊版題目）', '動作', '偏側', '預感', '可能原因', '發作後', '事件', '急救藥', '錄影', '備註'];
  const lines = [...S.seizures].sort((a, b) => a.ts.localeCompare(b.ts)).map(s => [
    s.ts.replace('T', ' '), (typeOf(s.type) || {}).name || '', (typeOf(s.type) || {}).clin || '', lab('dur', s.dur), cnt(s), lab('respond', s.respond), lab('recall', s.recall), lab('aware', s.aware), (s.moves || []).join('、'), s.side || '',
    (s.aura || []).join('、'), (s.triggers || []).join('、'), (s.after || []).join('、'), (s.events || []).join('、'),
    lab('yesno', s.rescue), lab('yesno', s.video), s.note,
  ].map(q).join(','));
  // 加 BOM，Excel 開中文才不會亂碼
  download(`癲癇日記_${dkey(new Date())}.csv`, '﻿' + [head.map(q).join(','), ...lines].join('\r\n'), 'text/csv;charset=utf-8');
}
function importJSON(file) {
  const r = new FileReader();
  r.onload = () => {
    try {
      const d = JSON.parse(r.result);
      if (!d || d.version !== 1 || !Array.isArray(d.seizures)) throw new Error('格式不符');
      if (!confirm(`備份檔有 ${d.seizures.length} 筆發作紀錄。\n還原會取代目前手機上的資料，確定嗎？`)) return;
      S = migrateTypes(Object.assign(blank(), d, { settings: Object.assign(blank().settings, d.settings, { agreed: true }) }));
      if (save()) { toast('已還原'); render(); }
    } catch (e) { toast('這不是有效的備份檔'); }
  };
  r.readAsText(file);
}

/* ---------- 首次使用說明 ---------- */
function welcome() {
  if (S.settings.agreed) return;
  const el = document.createElement('div');
  el.className = 'overlay';
  el.innerHTML = `<div class="card" role="dialog" aria-modal="true" aria-labelledby="w-t">
    <h2 id="w-t" style="font-size:22px">歡迎使用癲癇日記</h2>
    <p>用來記錄每次發作的樣子、吃藥情形，回診時一鍵整理給醫師看。</p>
    <p class="small"><b>資料只存在這支手機</b>，不會上傳，也不需要註冊。</p>
    <p class="small">這是記錄工具，不會判斷發作類型、不會預測發作，也不提供醫療建議。緊急狀況請打 119。</p>
    <p class="small"><b>為了不讓紀錄不見</b>：請把這個網頁加到手機主畫面、不要用無痕模式，並且每個月備份一次。詳細說明在「設定」頁。</p>
    <button type="button" class="btn primary block" data-act="agree">我了解，開始使用</button></div>`;
  document.body.appendChild(el);
}

/* ---------- 路由與事件 ---------- */
function render() {
  const [name, arg] = (location.hash.slice(1) || 'home').split('/');
  const views = { home: viewHome, log: viewLog, meds: viewMeds, summary: viewSummary, settings: viewSettings };
  const main = $('#main');
  main.innerHTML = (name === 'new' || name === 'edit') ? viewForm(name === 'edit' ? arg : null) : (views[name] || viewHome)();
  const navKey = name === 'edit' ? 'log' : name === 'new' ? 'home' : (views[name] ? name : 'home');
  $$('.nav a').forEach(a => a.classList.toggle('on', a.dataset.v === navKey));
  if (name === 'settings') {
    persistStatus().then(s => {
      const el = $('#st-persist');
      if (el) el.textContent = s === 'yes' ? '是' : s === 'no' ? '否（請加到主畫面並定期備份）' : '無法確認';
    });
  }
}
window.addEventListener('hashchange', () => {
  if (!location.hash.startsWith('#meds')) medDraft = { id: null, name: '', dose: '', slots: [] };
  if (!location.hash.startsWith('#settings')) typeDraft = { id: null, name: '', clin: '', sev: 2 };
  render();
  window.scrollTo(0, 0);
});

document.addEventListener('click', e => {
  const t = e.target.closest('button, [data-act]');
  if (!t) return;
  if (t.dataset.chip) return onChip(t);

  if (t.dataset.dose) {
    const k = t.dataset.date, rec = S.doses[k] = S.doses[k] || {};
    if (rec[t.dataset.dose]) delete rec[t.dataset.dose]; else rec[t.dataset.dose] = true;
    save();
    const on = !!rec[t.dataset.dose];
    t.setAttribute('aria-pressed', String(on));
    t.querySelector('.box').textContent = on ? '✓' : '';
    if (location.hash.startsWith('#meds')) render();
    return;
  }
  if (t.dataset.daily) {
    const k = t.dataset.date, v = t.dataset.daily, arr = S.daily[k] || [];
    S.daily[k] = arr.includes(v) ? arr.filter(x => x !== v) : arr.concat(v);
    if (!S.daily[k].length) delete S.daily[k];
    save();
    t.setAttribute('aria-pressed', String((S.daily[k] || []).includes(v)));
    return;
  }
  if (t.dataset.slot) {
    const sl = t.dataset.slot;
    medDraft.name = $('#m-name').value; medDraft.dose = $('#m-dose').value; medDraft.start = $('#m-start').value;
    medDraft.slots =medDraft.slots.includes(sl) ? medDraft.slots.filter(x => x !== sl) : medDraft.slots.concat(sl);
    t.setAttribute('aria-pressed', String(medDraft.slots.includes(sl)));
    return;
  }
  if (t.dataset.range) { range = Number(t.dataset.range); render(); return; }
  if (t.dataset.preset) {
    typeDraft = { id: null, name: t.dataset.preset, clin: $('#t-clin').value, sev: Number(t.dataset.sev) };
    render(); $('#t-name').scrollIntoView({ block: 'center' });
    return;
  }
  if (t.dataset.tsev) {
    typeDraft.sev = Number(t.dataset.tsev);
    $$('[data-tsev]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.tsev) === typeDraft.sev)));
    return;
  }

  const id = t.dataset.id;
  switch (t.dataset.act) {
    case 'plus': draft.cluster = Math.min(50, cnt(draft) + 1); $('#f-cluster').textContent = draft.cluster; break;
    case 'minus': draft.cluster = Math.max(1, cnt(draft) - 1); $('#f-cluster').textContent = draft.cluster; break;
    case 'save': saveSeizure(); break;
    case 'del':
      if (confirm('確定要刪除這筆發作紀錄嗎？刪除後無法復原。')) {
        S.seizures = S.seizures.filter(s => s.id !== draft.id); save(); toast('已刪除'); location.hash = '#log';
      }
      break;
    case 'save-med': saveMed(); break;
    case 'edit-med': { const m = S.meds.find(x => x.id === id); medDraft = { id, name: m.name, dose: m.dose, slots: [...m.slots], start: m.start }; render(); $('#m-name').scrollIntoView({ block: 'center' }); break; }
    case 'cancel-med': medDraft = { id: null, name: '', dose: '', slots: [] }; render(); break;
    case 'stop-med': {
      const m = S.meds.find(x => x.id === id);
      if (confirm(`停用「${m.name}」？\n過去的打卡紀錄會保留，之後不會再出現在打勾清單。`)) {
        // 今天才新增又停用，視為輸入錯誤直接移除
        if (m.start === dkey(new Date())) S.meds = S.meds.filter(x => x.id !== id);
        else m.stopped = dkey(new Date());
        save(); render();
      }
      break;
    }
    case 'save-type': saveType(); break;
    case 'edit-type': { const ty = typeOf(id); typeDraft = { id, name: ty.name, clin: ty.clin || '', sev: ty.sev }; render(); $('#t-name').scrollIntoView({ block: 'center' }); break; }
    case 'cancel-type': typeDraft = { id: null, name: '', clin: '', sev: 2 }; render(); break;
    case 'del-type': {
      const ty = typeOf(id), used = S.seizures.filter(s => s.type === id).length;
      const msg = used ? `刪除「${ty.name}」？\n已經有 ${used} 筆紀錄用這個型態，刪除後這些紀錄會變成「未指定型態」（其他內容不變）。` : `刪除「${ty.name}」？`;
      if (confirm(msg)) {
        S.types = S.types.filter(x => x.id !== id);
        S.seizures.forEach(s => { if (s.type === id) s.type = null; });
        save(); render();
      }
      break;
    }
    case 'resume-med': { const m = S.meds.find(x => x.id === id); m.stopped = null; save(); render(); break; }
    case 'print': window.print(); break;
    case 'menses': S.settings.menses = !S.settings.menses; save(); t.setAttribute('aria-pressed', String(S.settings.menses)); break;
    case 'backup': backup(); break;
    case 'copy-url': {
      const url = location.origin + location.pathname;
      const done = () => toast('已複製網址，請貼到 Safari 或 Chrome');
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, () => toast(url));
      else toast(url);
      break;
    }
    case 'iab-close':
      try { sessionStorage.setItem('iab-closed', '1'); } catch (e) {}
      $('#iab').hidden = true;
      break;
    case 'export-json':
      download(`癲癇日記備份_${dkey(new Date())}.json`, JSON.stringify(S, null, 2), 'application/json');
      S.settings.lastBackup = dkey(new Date()); save(); toast('已下載備份檔'); render();
      break;
    case 'export-csv': exportCSV(); break;
    case 'wipe':
      if (confirm('確定要刪除這支手機上的全部紀錄嗎？') && confirm('再確認一次：刪除後無法復原。建議先下載備份檔。')) {
        S = blank(); S.settings.agreed = true; save(); toast('已全部刪除'); location.hash = '#home'; render();
      }
      break;
    case 'agree': S.settings.agreed = true; save(); t.closest('.overlay').remove(); requestPersist(); break;
  }
});
document.addEventListener('change', e => {
  if (e.target.id === 'm-date') {
    medsDate = e.target.value || null;
    Object.assign(medDraft, { name: $('#m-name').value, dose: $('#m-dose').value, start: $('#m-start').value });
    render();
  }
  if (e.target.id === 's-nick') { S.settings.nickname = e.target.value.trim(); save(); toast('已儲存'); }
  if (e.target.id === 's-import' && e.target.files[0]) { importJSON(e.target.files[0]); e.target.value = ''; }
});

render();
showInAppNotice();
welcome();
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
