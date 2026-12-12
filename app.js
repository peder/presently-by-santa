/* Santa's Delivery Scheduler
 * Vanilla JS, no build step, no backend. Persistence = cookies (mirrored to localStorage
 * so it also works when opened from file://). The address the parent types is NEVER stored.
 */
(() => {
  'use strict';

  /* =====================================================================
   * CONFIG — tweak these first
   * ===================================================================== */
  const CONFIG = {
    cookiePrefix: 'santa_',
    cookieDays: 60,
    leadHours: 2,            // a slot is bookable only if it starts >= this many hours from now
    maxKids: 8,
    maxNameLength: 24,
    defaultDaysBefore: 7,    // parent-configurable (hidden settings)
    defaultDaysAfter: 2,
    gateHoldMs: 1500         // press-and-hold on the logo to open the parent gate
  };

  const HOUR = 3600e3;
  const DAY = 864e5;

  // Delivery windows. startH/endH are local 24h hours.
  const SLOTS = [
    { id: 'morning',   label: 'Morning',   icon: '🌅', startH: 6,  endH: 12, range: '6 AM – 12 PM', tagline: 'Wake up to a sleigh-sized surprise' },
    { id: 'afternoon', label: 'Afternoon', icon: '☕', startH: 12, endH: 17, range: '12 – 5 PM',    tagline: 'Cocoa-time delivery' },
    { id: 'evening',   label: 'Evening',   icon: '🌙', startH: 17, endH: 21, range: '5 – 9 PM',     tagline: 'Under the starry sky' }
  ];

  // Tracker stages. `startsAt(w)` returns the epoch ms when the stage begins.
  // w = { S: window opens, E: window closes, M: midpoint (presents "delivered") }.
  const STAGES = [
    { id: 'received', icon: '📜', title: 'Order received',
      hero: n => `Santa has your order, ${n}!`,
      detail: 'Your delivery day is stamped and filed at the North Pole.',
      startsAt: () => -Infinity },
    { id: 'wrapping', icon: '🎁', title: 'Elves are wrapping',
      hero: n => `The elves are wrapping presents for ${n}!`,
      detail: 'Tape, ribbons and a lot of cookies. The workshop is humming.',
      startsAt: w => w.S - 72 * HOUR },
    { id: 'inspect', icon: '🔍', title: 'Head Elf inspection',
      hero: () => 'The Head Elf is checking every bow and tag.',
      detail: 'Every gift gets a final look: name spelled right, ribbon perfect.',
      startsAt: w => w.S - 36 * HOUR },
    { id: 'sleigh', icon: '🛷', title: 'Sleigh loaded',
      hero: () => 'The sleigh is loaded up!',
      detail: 'Presents are packed in. Santa’s sack has never been so full.',
      startsAt: w => w.S - 12 * HOUR },
    { id: 'reindeer', icon: '🦌', title: 'Reindeer harnessed',
      hero: () => 'The reindeer are suited up!',
      detail: 'Dasher, Dancer, Prancer, Vixen, Comet, Cupid, Donner and Blitzen are ready. Rudolph’s nose: glowing.',
      startsAt: w => w.S - 4 * HOUR },
    { id: 'flight', icon: '🌠', title: 'Sleigh in flight',
      hero: () => 'Santa is on his way to your house!',
      detail: 'Look up! The sleigh just crossed the last time zone.',
      startsAt: w => w.S - 1 * HOUR },
    { id: 'landed', icon: '🏠', title: 'Landed on your roof',
      hero: () => 'Santa has landed! Shhh…',
      detail: 'Presents are being placed with extra-quiet elf footsteps.',
      startsAt: w => w.S },
    { id: 'delivered', icon: '🎄', title: 'Delivered!',
      hero: n => `Merry Christmas, ${n}! Your presents are here.`,
      detail: 'Look around — something magical happened while you weren’t looking.',
      startsAt: w => w.M }
  ];
  const LAST_STAGE = STAGES.length - 1;

  const VERIFY_MS = 900; // time per fake-verification step

  /* =====================================================================
   * Helpers
   * ===================================================================== */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseISO = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const randInt = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];
  const prefersReduced = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fmtDay = d => d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const fmtDayShort = d => d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const fmtStamp = ms => new Date(ms).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const clampInt = (v, min, max, def) => { v = parseInt(v, 10); return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def; };
  const slotById = id => SLOTS.find(s => s.id === id);
  const makeOrderId = () => 'NP-' + Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[randInt(0, 31)]).join('');
  const wait = (fn, ms) => setTimeout(fn, ms);

  /* =====================================================================
   * Storage — cookies primary (per spec), localStorage mirror as a fallback
   * ===================================================================== */
  const Store = (() => {
    const path = location.pathname.replace(/[^/]*$/, '') || '/';
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    const readCookie = key => {
      const hit = document.cookie.split('; ').find(c => c.startsWith(key + '='));
      return hit ? decodeURIComponent(hit.slice(key.length + 1)) : null;
    };
    return {
      get(name) {
        const key = CONFIG.cookiePrefix + name;
        let raw = null;
        try { raw = readCookie(key); } catch (e) { /* ignore */ }
        if (raw == null) { try { raw = localStorage.getItem(key); } catch (e) { /* ignore */ } }
        if (raw == null) return null;
        try { return JSON.parse(raw); } catch (e) { return null; }
      },
      set(name, value) {
        const key = CONFIG.cookiePrefix + name;
        const json = JSON.stringify(value);
        try {
          const exp = new Date(Date.now() + CONFIG.cookieDays * DAY).toUTCString();
          document.cookie = `${key}=${encodeURIComponent(json)}; expires=${exp}; path=${path}; SameSite=Lax${secure}`;
        } catch (e) { /* ignore */ }
        try { localStorage.setItem(key, json); } catch (e) { /* ignore */ }
      },
      remove(name) {
        const key = CONFIG.cookiePrefix + name;
        try { document.cookie = `${key}=; Max-Age=0; path=${path}; SameSite=Lax${secure}`; } catch (e) { /* ignore */ }
        try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
      }
    };
  })();

  /* =====================================================================
   * State
   * ===================================================================== */
  function loadCfg() {
    const base = { configured: false, kids: [], daysBefore: CONFIG.defaultDaysBefore, daysAfter: CONFIG.defaultDaysAfter };
    const c = Store.get('cfg');
    if (!c || typeof c !== 'object') return base;
    return {
      configured: !!c.configured,
      kids: Array.isArray(c.kids) ? c.kids.filter(k => typeof k === 'string' && k.trim()).slice(0, CONFIG.maxKids) : [],
      daysBefore: clampInt(c.daysBefore, 0, 30, base.daysBefore),
      daysAfter: clampInt(c.daysAfter, 0, 14, base.daysAfter)
    };
  }
  function loadOrder() {
    const o = Store.get('order');
    if (!o || typeof o !== 'object') return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(o.date || '') || !slotById(o.slot)) return null;
    return { id: o.id || makeOrderId(), date: o.date, slot: o.slot, confirmedAt: o.confirmedAt || Date.now(), changes: o.changes || 0 };
  }
  function loadOffset() {
    const c = Store.get('clock');
    return c && typeof c.offset === 'number' ? c.offset : 0;
  }

  const state = {
    cfg: loadCfg(),
    order: loadOrder(),
    clockOffset: loadOffset(),   // time-travel: simulated now = Date.now() + offset
    screen: null,
    returnTo: null,
    address: '',                 // memory only; never persisted
    pick: { date: null, slot: null, month: 0 },
    rescheduling: false,
    runId: 0,
    tick: null,
    celebrated: false,
    lastStage: -1
  };

  const now = () => Date.now() + state.clockOffset;
  const app = () => $('#app');

  function namesText() {
    const k = state.cfg.kids;
    if (!k.length) return 'everyone';
    if (k.length === 1) return k[0];
    return k.slice(0, -1).join(', ') + ' & ' + k[k.length - 1];
  }

  /* ---------- Date range / windows ---------- */
  function rangeFor(before, after) {
    const n = new Date(now());
    let y = n.getFullYear();
    if (n >= addDays(new Date(y, 11, 25), after + 1)) y += 1; // this year's window is over → next Christmas
    const xmas = new Date(y, 11, 25);
    return { xmas, start: addDays(xmas, -before), end: addDays(xmas, after) };
  }
  const range = () => rangeFor(state.cfg.daysBefore, state.cfg.daysAfter);

  const slotStart = (date, slot) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), slot.startH).getTime();
  const slotEnd = (date, slot) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), slot.endH).getTime();
  const slotAvailable = (date, slot) => slotStart(date, slot) - now() >= CONFIG.leadHours * HOUR;

  function windowFor(order) {
    const slot = slotById(order.slot);
    const d = parseISO(order.date);
    const S = slotStart(d, slot), E = slotEnd(d, slot);
    return { S, E, M: (S + E) / 2, slot, date: d };
  }
  function stageIndex(w, t) {
    let idx = 0;
    STAGES.forEach((st, i) => { if (t >= st.startsAt(w)) idx = i; });
    return idx;
  }
  // 0..1 progress of the sleigh along the sky strip
  function overallProgress(w, t, idx) {
    if (idx >= LAST_STAGE) return 1;
    if (idx === 0) return 0;
    const a = STAGES[idx].startsAt(w), b = STAGES[idx + 1].startsAt(w);
    const f = Math.min(1, Math.max(0, (t - a) / (b - a)));
    return (idx + f) / LAST_STAGE;
  }
  function dayFlavor(dateISO) {
    const d = parseISO(dateISO);
    const diff = Math.round((d - new Date(d.getFullYear(), 11, 25)) / DAY);
    if (diff === 0) return 'A classic Christmas Day delivery, just like the stories! 🎄';
    if (diff === -1) return 'A Christmas Eve delivery, on the sleigh’s busiest night! 🌟';
    if (diff < -1) return `An early delivery, ${-diff} days before Christmas. Santa’s getting a head start! 🎅`;
    return `A special after-Christmas trip, ${diff} day${diff > 1 ? 's' : ''} after Christmas. Santa saved a sleigh-load just for you! 🛷`;
  }

  /* =====================================================================
   * Navigation
   * ===================================================================== */
  const SCREENS = {};
  function go(screen) {
    clearInterval(state.tick); state.tick = null;
    state.runId++;
    state.screen = screen;
    hideModal();
    SCREENS[screen]();
    window.scrollTo(0, 0);
    const h = $('#app h1');
    if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
  }
  function route() {
    if (!state.cfg.configured) return go('setup');
    return go(state.order ? 'tracker' : 'welcome');
  }

  /* =====================================================================
   * Screen: SETUP (first run + hidden parent settings)
   * ===================================================================== */
  SCREENS.setup = function () {
    const first = !state.cfg.configured;
    const kids = state.cfg.kids.length ? state.cfg.kids : [''];
    const r = state.order ? windowFor(state.order) : null;

    app().innerHTML = `
      <section class="card setup">
        <p class="eyebrow">Grown-ups only</p>
        <h1>${first ? 'Parent Setup' : 'Parent Settings'}</h1>
        <p class="lede">${first
          ? 'Do this part before the kids are watching! After you save, this screen disappears. To return, <strong>press and hold the 🎅 logo</strong> (or press Alt+Shift+S) and answer the grown-up question.'
          : 'Changes apply right away. Kids don’t know this screen exists. Shh. 🤫'}</p>
        <form id="setup-form" novalidate>
          <fieldset>
            <legend>Kids’ names</legend>
            <div id="kid-list">${kids.map(kidRow).join('')}</div>
            <button type="button" class="btn ghost small" id="add-kid">+ Add a child</button>
          </fieldset>
          <fieldset>
            <legend>Delivery window</legend>
            <div class="steppers">
              <div class="field"><label for="before">Days before Christmas</label>
                <input id="before" type="number" inputmode="numeric" min="0" max="30" value="${state.cfg.daysBefore}"></div>
              <div class="field"><label for="after">Days after Christmas</label>
                <input id="after" type="number" inputmode="numeric" min="0" max="14" value="${state.cfg.daysAfter}"></div>
            </div>
            <div class="preview" id="range-preview"></div>
          </fieldset>
          ${first ? '' : `
          <details class="adv">
            <summary>Advanced &amp; testing</summary>
            <div class="adv-block">
              <h3>Time travel</h3>
              <p>Pretend it’s a different date/time to preview the tracker. A blue banner shows while it’s on.</p>
              <input id="tt-input" type="datetime-local" value="${toLocalInput(now())}">
              <div class="jump-grid">
                <button type="button" class="btn ghost small" id="tt-apply">Set simulated time</button>
                <button type="button" class="btn ghost small" id="tt-real">Back to real time</button>
              </div>
              ${r ? `<p style="margin-top:10px">Jump straight to a tracker stage for the current order:</p>
              <div class="jump-grid">${STAGES.map((s, i) => `<button type="button" class="btn ghost small" data-jump="${i}">${s.icon} ${esc(s.title)}</button>`).join('')}</div>` : ''}
            </div>
            <div class="adv-block">
              <h3>Delivery choice</h3>
              <p>${state.order ? `Currently: ${esc(fmtDayShort(parseISO(state.order.date)))} · ${esc(slotById(state.order.slot).label)}.` : 'No delivery has been chosen yet.'}</p>
              ${state.order ? '<button type="button" class="btn danger small" id="clear-order">Clear delivery choice</button>' : ''}
            </div>
            <div class="adv-block">
              <h3>Reset everything</h3>
              <button type="button" class="btn danger small" id="reset-all">Erase all saved data</button>
            </div>
          </details>`}
          <div class="actions">
            <button class="btn primary" type="submit">${first ? 'Save &amp; start' : 'Save'}</button>
            ${first ? '' : '<button class="btn ghost" type="button" id="cancel">Cancel</button>'}
          </div>
        </form>
      </section>`;

    const list = $('#kid-list');
    const updatePreview = () => {
      const b = clampInt($('#before').value, 0, 30, 0), a = clampInt($('#after').value, 0, 14, 0);
      const rg = rangeFor(b, a);
      const fmt = d => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      const today = new Date(now()); today.setHours(0, 0, 0, 0);
      $('#range-preview').innerHTML =
        `🎄 ${fmt(rg.start)} – ${fmt(rg.end)}, ${rg.xmas.getFullYear()} · ${b + a + 1} possible days` +
        (rg.start < today && rg.end >= today ? '<span class="warn">Some of these days have already passed. They’ll be greyed out for the kids.</span>' : '');
    };
    updatePreview();
    $('#before').addEventListener('input', updatePreview);
    $('#after').addEventListener('input', updatePreview);

    $('#add-kid').addEventListener('click', () => {
      if ($$('.kid-row', list).length >= CONFIG.maxKids) return;
      list.insertAdjacentHTML('beforeend', kidRow(''));
      $$('.kid-input', list).pop().focus();
    });
    list.addEventListener('click', e => {
      const rm = e.target.closest('.remove');
      if (rm && $$('.kid-row', list).length > 1) rm.closest('.kid-row').remove();
    });

    $('#setup-form').addEventListener('submit', e => {
      e.preventDefault();
      const seen = new Set();
      const kidsOut = $$('.kid-input', list).map(i => i.value.trim().slice(0, CONFIG.maxNameLength)).filter(n => {
        const k = n.toLowerCase(); if (!n || seen.has(k)) return false; seen.add(k); return true;
      });
      state.cfg = {
        configured: true, kids: kidsOut,
        daysBefore: clampInt($('#before').value, 0, 30, CONFIG.defaultDaysBefore),
        daysAfter: clampInt($('#after').value, 0, 14, CONFIG.defaultDaysAfter)
      };
      Store.set('cfg', state.cfg);
      go(first ? 'welcome' : (state.returnTo || (state.order ? 'tracker' : 'welcome')));
    });

    if (!first) {
      $('#cancel').addEventListener('click', () => go(state.returnTo || (state.order ? 'tracker' : 'welcome')));
      $('#tt-apply').addEventListener('click', () => {
        const v = $('#tt-input').value; if (!v) return;
        setOffset(new Date(v).getTime() - Date.now()); updatePreview();
        toast('Time travel on 🕒');
      });
      $('#tt-real').addEventListener('click', () => { setOffset(0); $('#tt-input').value = toLocalInput(now()); updatePreview(); toast('Back to real time'); });
      $$('[data-jump]').forEach(b => b.addEventListener('click', () => {
        const w = windowFor(state.order); const i = +b.dataset.jump;
        const target = i === 0 ? w.S - 100 * HOUR : STAGES[i].startsAt(w) + 60e3;
        setOffset(target - Date.now()); $('#tt-input').value = toLocalInput(now()); updatePreview();
        toast(`Jumped to “${STAGES[i].title}”`);
      }));
      const co = $('#clear-order');
      if (co) co.addEventListener('click', () => {
        if (!confirm('Clear the chosen delivery day?')) return;
        Store.remove('order'); state.order = null; go('setup');
      });
      $('#reset-all').addEventListener('click', () => {
        if (!confirm('Erase ALL saved data (kids, dates, delivery, time travel)?')) return;
        ['cfg', 'order', 'clock'].forEach(Store.remove);
        state.cfg = loadCfg(); state.order = null; state.clockOffset = 0; state.address = '';
        go('setup');
      });
    }
  };
  function kidRow(name) {
    return `<div class="kid-row">
      <input class="kid-input" type="text" maxlength="${CONFIG.maxNameLength}" placeholder="Child’s name" aria-label="Child’s name" autocomplete="off" value="${esc(name)}">
      <button type="button" class="btn ghost remove" aria-label="Remove this child">✕</button>
    </div>`;
  }
  function toLocalInput(ms) {
    const d = new Date(ms);
    return `${iso(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function setOffset(off) {
    state.clockOffset = off;
    if (off === 0) Store.remove('clock'); else Store.set('clock', { offset: off });
    state.celebrated = false;
  }

  /* =====================================================================
   * Screen: WELCOME (address entry)
   * ===================================================================== */
  SCREENS.welcome = function () {
    app().innerHTML = `
      <section class="card">
        <div class="hero-emoji" aria-hidden="true">🛷🎅🎁</div>
        <h1>Presently by Santa</h1>
        <p class="lede"><strong>Delivered when you’re ready.</strong> Going to be away on Christmas Day? Santa’s North Pole Logistics Division can deliver your presents on the day <em>and</em> time that works for your family.</p>
        <form id="addr-form">
          <div class="field">
            <label for="addr">Where should Santa deliver?</label>
            <input id="addr" type="text" required minlength="3" autocomplete="off" autocapitalize="words" autocorrect="off" spellcheck="false" placeholder="e.g. 123 Candy Cane Lane">
          </div>
          <button class="btn primary wide" type="submit">Verify my address 🎄</button>
        </form>
        <p class="fine">🔒 Santa’s elves never keep addresses. They just check them against the Nice List.</p>
      </section>`;
    const input = $('#addr');
    $('#addr-form').addEventListener('submit', e => {
      e.preventDefault();
      const v = input.value.trim();
      if (v.length < 3) { input.focus(); return; }
      state.address = v;
      go('verify');
    });
  };

  /* =====================================================================
   * Screen: VERIFY (fake address check + personalized greeting)
   * ===================================================================== */
  SCREENS.verify = function () {
    const addr = state.address || 'your address';
    const steps = [
      'Contacting the North Pole Postal Registry…',
      `Locating “${addr}” on the Nice List map…`,
      'Checking chimney clearance…',
      'Scanning for a cookies-and-milk landing zone…',
      'Syncing with the reindeer GPS…'
    ];
    app().innerHTML = `
      <section class="card">
        <p class="eyebrow">Step 1 of 2</p>
        <h1>Verifying address…</h1>
        <ul class="verify-list" id="vlist">
          ${steps.map(s => `<li><span class="mark"></span><span>${esc(s)}</span></li>`).join('')}
        </ul>
        <div id="vresult"></div>
      </section>`;
    const run = state.runId;
    const items = $$('#vlist li');
    let i = 0;
    const next = () => {
      if (run !== state.runId) return;
      if (i > 0) { items[i - 1].classList.replace('active', 'done'); $('.mark', items[i - 1]).textContent = '✅'; }
      if (i >= items.length) return finish();
      items[i].classList.add('active');
      $('.mark', items[i]).innerHTML = '<span class="spin"></span>';
      i++;
      wait(next, VERIFY_MS + randInt(-200, 300));
    };
    const finish = () => {
      const kids = state.cfg.kids;
      const lines = kids.length ? kids : ['everyone'];
      $('#vresult').innerHTML = `
        <div class="success">
          <div class="big-check" aria-hidden="true">🏠✨</div>
          <h2>Address confirmed!</h2>
          <ul class="greetings">${lines.map((n, k) => `<li style="animation-delay:${0.3 + k * 0.7}s">Ho, ho, ho, Merry Christmas, ${esc(n)}! 🎄</li>`).join('')}</ul>
          <button class="btn primary wide" id="to-pick" style="margin-top:12px">Choose our delivery day →</button>
        </div>`;
      $('#to-pick').addEventListener('click', () => startPick(false));
      $('#to-pick').scrollIntoView({ block: 'nearest', behavior: prefersReduced() ? 'auto' : 'smooth' });
      celebrateSmall();
    };
    next();
  };

  /* =====================================================================
   * Screen: PICK (calendar + time slot)
   * ===================================================================== */
  function monthsInRange(r) {
    const out = []; let y = r.start.getFullYear(), m = r.start.getMonth();
    const ey = r.end.getFullYear(), em = r.end.getMonth();
    while (y < ey || (y === ey && m <= em)) { out.push({ y, m }); if (++m > 11) { m = 0; y++; } }
    return out;
  }
  function startPick(resched) {
    state.rescheduling = resched;
    const o = resched ? state.order : null;
    state.pick = { date: o ? o.date : null, slot: o ? o.slot : null, month: 0 };
    const months = monthsInRange(range());
    const target = o ? parseISO(o.date) : range().xmas;
    const i = months.findIndex(mm => mm.y === target.getFullYear() && mm.m === target.getMonth());
    state.pick.month = i >= 0 ? i : 0;
    go('pick');
  }

  SCREENS.pick = function () {
    const resched = state.rescheduling && state.order;
    const cur = resched ? windowFor(state.order) : null;
    app().innerHTML = `
      <form id="pick-form" aria-labelledby="pick-title" novalidate>
        <section class="card">
          <p class="eyebrow">${resched ? 'Change delivery' : 'Step 2 of 2'}</p>
          <h1 id="pick-title">Sleigh When?</h1>
          <p class="lede">${resched ? 'Pick a new day and time for Santa.' : `Hi ${esc(namesText())}!`} Talk it over as a family 🎄 then a grown-up taps to choose.</p>
          ${resched ? `<div class="banner">Currently scheduled: ${esc(fmtDayShort(cur.date))} · ${esc(cur.slot.label)}</div>` : ''}
          <h2 class="sub first">Which day?</h2>
          <div id="cal"></div>
          <h2 class="sub">What time of day?</h2>
          <div id="slots"></div>
        </section>
      </form>
      <div class="sticky-bar" id="bar"></div>
      ${resched ? '<p class="fine" style="color:#fff8ecbb"><button class="link" id="keep" style="color:#fff">Never mind, keep my current delivery</button></p>' : ''}`;

    $('#cal').addEventListener('click', e => {
      const nav = e.target.closest('[data-nav]');
      if (nav) {
        const max = monthsInRange(range()).length - 1;
        state.pick.month = Math.min(max, Math.max(0, state.pick.month + (+nav.dataset.nav)));
        return updatePick();
      }
      const b = e.target.closest('[data-date]');
      if (b && !b.disabled) {
        state.pick.date = b.dataset.date;
        const sl = state.pick.slot && slotById(state.pick.slot);
        if (sl && !slotAvailable(parseISO(b.dataset.date), sl)) state.pick.slot = null;
        updatePick(b.dataset.date);
        $('#slots').scrollIntoView({ block: 'nearest', behavior: prefersReduced() ? 'auto' : 'smooth' });
      }
    });
    $('#slots').addEventListener('click', e => {
      const b = e.target.closest('[data-slot]');
      if (b && !b.disabled) { state.pick.slot = b.dataset.slot; updatePick(null, b.dataset.slot); }
    });
    // The picker is a real <form>; the sticky bar's submit button is tied to it via form="pick-form".
    $('#pick-form').addEventListener('submit', e => {
      e.preventDefault();
      const same = state.order && state.rescheduling && state.pick.date === state.order.date && state.pick.slot === state.order.slot;
      if (state.pick.date && state.pick.slot && !same) confirmOrder();
    });
    const keep = $('#keep'); if (keep) keep.addEventListener('click', () => go('tracker'));
    updatePick();
  };

  function updatePick(focusDate, focusSlot) {
    const r = range(); const months = monthsInRange(r);
    const { y, m } = months[state.pick.month] || months[0];
    const first = new Date(y, m, 1), dim = new Date(y, m + 1, 0).getDate();
    const title = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const today = new Date(now()); today.setHours(0, 0, 0, 0);
    const curISO = state.rescheduling && state.order ? state.order.date : null;

    const cells = [];
    for (let i = 0; i < first.getDay(); i++) cells.push('<span class="day empty" aria-hidden="true"></span>');
    for (let d = 1; d <= dim; d++) {
      const date = new Date(y, m, d), id = iso(date);
      const inRange = date >= r.start && date <= r.end;
      const avail = inRange && date >= today && SLOTS.some(s => slotAvailable(date, s));
      const isX = date.getMonth() === 11 && d === 25, isEve = date.getMonth() === 11 && d === 24;
      const cls = ['day', isX ? 'xmas' : '', id === state.pick.date ? 'selected' : ''].join(' ').trim();
      const badge = isX ? '<span class="badge">🎄</span>' : isEve ? '<span class="badge">🌟</span>' : (id === curISO ? '<span class="badge">📍</span>' : '');
      const label = `${fmtDay(date)}${isX ? ', Christmas Day' : ''}${avail ? '' : ', not available'}`;
      cells.push(`<button type="button" class="${cls}" data-date="${id}" ${avail ? '' : 'disabled'} aria-pressed="${id === state.pick.date}" aria-label="${esc(label)}"><span>${d}</span>${badge}</button>`);
    }
    $('#cal').innerHTML = `
      <div class="cal-head">
        <button type="button" class="btn ghost cal-nav" data-nav="-1" aria-label="Previous month" ${state.pick.month === 0 ? 'hidden' : ''}>‹</button>
        <div class="cal-title">${esc(title)}</div>
        <button type="button" class="btn ghost cal-nav" data-nav="1" aria-label="Next month" ${state.pick.month >= months.length - 1 ? 'hidden' : ''}>›</button>
      </div>
      <div class="cal-grid" role="group" aria-label="Delivery days">
        ${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(x => `<div class="dow" aria-hidden="true">${x}</div>`).join('')}
        ${cells.join('')}
      </div>
      <div class="legend"><span>🎄 Christmas Day</span><span>🌟 Christmas Eve</span>${curISO ? '<span>📍 Current</span>' : ''}</div>`;

    // Slots
    const sel = state.pick.date ? parseISO(state.pick.date) : null;
    $('#slots').innerHTML = sel
      ? `<div class="slots">${SLOTS.map(s => {
          const ok = slotAvailable(sel, s);
          return `<button type="button" class="slot ${state.pick.slot === s.id ? 'selected' : ''}" data-slot="${s.id}" ${ok ? '' : 'disabled'} aria-pressed="${state.pick.slot === s.id}">
            <span class="ico" aria-hidden="true">${s.icon}</span>
            <span><strong>${s.label}</strong><small>${s.range}</small><small>${ok ? s.tagline : 'The elves need more time for this one'}</small></span>
          </button>`;
        }).join('')}</div>`
      : '<div class="slots-placeholder">☝️ Pick a day first</div>';

    // Sticky bar
    const same = state.order && state.rescheduling && state.pick.date === state.order.date && state.pick.slot === state.order.slot;
    const ready = !!(state.pick.date && state.pick.slot) && !same;
    const sl = state.pick.slot && slotById(state.pick.slot);
    $('#bar').innerHTML = `
      <div class="summary">${sel && sl ? `${esc(fmtDayShort(sel))}<small>${esc(sl.label)} · ${esc(sl.range)}</small>` : sel ? `${esc(fmtDayShort(sel))}<small>Now pick a time</small>` : 'Choose a day &amp; time ✨'}</div>
      <button type="submit" form="pick-form" class="btn primary" id="confirm" ${ready ? '' : 'disabled'}>${same ? 'Already set' : (state.rescheduling ? 'Update delivery' : 'Confirm delivery')}</button>`;

    if (focusDate) { const el = $(`[data-date="${focusDate}"]`); if (el) el.focus({ preventScroll: true }); }
    if (focusSlot) { const el = $(`[data-slot="${focusSlot}"]`); if (el) el.focus({ preventScroll: true }); }
  }

  /* ---------- Confirm (fake “saving” theater) ---------- */
  function confirmOrder() {
    const { date, slot } = state.pick;
    if (!date || !slot) return;
    const prev = state.order;
    const msgs = prev
      ? ['Telling the elves about the change…', 'Elf Logistics is rerouting the sleigh…', 'The reindeer are stretching for the new route…', 'Updating Santa’s master list…']
      : ['Sending your pick to the North Pole…', 'Elf Logistics is plotting the sleigh route…', 'Rudolph is double-checking the map…', 'Stamping your order with the official seal…'];
    const stepMs = 950, total = msgs.length * stepMs;
    const run = state.runId;

    showModal(`
      <div class="modal-card" role="alertdialog" aria-busy="true" aria-labelledby="sv-title">
        <div class="spinner-emoji" aria-hidden="true">🛷</div>
        <h2 id="sv-title">${prev ? 'Updating your delivery…' : 'Saving your delivery…'}</h2>
        <p id="sv-msg" aria-live="polite">${esc(msgs[0])}</p>
        <div class="progress"><div class="fill" id="sv-fill"></div></div>
      </div>`);
    const fill = $('#sv-fill');
    requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.transitionDuration = total + 'ms'; fill.style.width = '100%'; }));
    msgs.slice(1).forEach((m, i) => wait(() => { if (run === state.runId && $('#sv-msg')) $('#sv-msg').textContent = m; }, (i + 1) * stepMs));
    wait(() => {
      if (run !== state.runId) return;
      state.order = { id: prev ? prev.id : makeOrderId(), date, slot, confirmedAt: Date.now(), changes: prev ? (prev.changes || 0) + 1 : 0 };
      Store.set('order', state.order);
      state.celebrated = false;
      state.lastConfirmWasChange = !!prev;
      go('confirmed');
      celebrate();
    }, total + 200);
  }

  /* =====================================================================
   * Screen: CONFIRMED (payoff)
   * ===================================================================== */
  SCREENS.confirmed = function () {
    const o = state.order; const w = windowFor(o);
    const changed = !!state.lastConfirmWasChange;
    app().innerHTML = `
      <section class="card">
        <span class="stamp">${changed ? 'ROUTE UPDATED' : 'CONFIRMED'}</span>
        <h1>${changed ? 'Sleigh rerouted!' : `It’s official, ${esc(namesText())}!`}</h1>
        <p class="lede">${esc(dayFlavor(o.date))}</p>
        <div class="ticket">
          <div class="row"><span>Delivery day</span><strong>${esc(fmtDay(w.date))}</strong></div>
          <div class="row"><span>Time of day</span><strong>${w.slot.icon} ${w.slot.label} · ${w.slot.range}</strong></div>
          ${state.address ? `<div class="row"><span>Deliver to</span><strong>${esc(state.address)}</strong></div>` : ''}
          <div class="row"><span>Order #</span><strong>${esc(o.id)}</strong></div>
        </div>
        <p class="fine">Plans change! You can reschedule anytime from the tracker.</p>
        <div class="actions"><button class="btn primary" id="track">Track Santa’s delivery 🛷</button></div>
      </section>`;
    $('#track').addEventListener('click', () => go('tracker'));
  };

  /* =====================================================================
   * Screen: TRACKER (pizza-tracker style)
   * ===================================================================== */
  SCREENS.tracker = function () {
    const o = state.order;
    if (!o) return go('welcome');
    const w = windowFor(o);
    app().innerHTML = `
      <section class="card tracker">
        <p class="eyebrow">Order ${esc(o.id)}</p>
        <h1>Hi ${esc(namesText())}!</h1>
        <div class="eta">
          <span class="label">Estimated delivery</span>
          <strong>${esc(fmtDayShort(w.date))} · ${w.slot.label}</strong>
          <span class="window">${w.slot.range}</span>
        </div>
        <div class="countdown" id="countdown"></div>
        <div class="hero-status" id="hero"></div>
        <div class="sky" aria-hidden="true"><span class="from">🏔️</span><span class="sleigh" id="sleigh">🛷</span><span class="to">🏠</span></div>
        <ol class="segments" id="segments" aria-hidden="true"></ol>
        <ol class="stages" id="stages"></ol>
        <div class="actions" id="tracker-actions"></div>
        ${state.clockOffset ? `<div class="clock-banner" id="clock-banner">🕒 Time travel is ON (parents only). Simulated time: <span id="clock-now"></span></div>` : ''}
      </section>`;
    state.lastStage = -1;
    updateTracker();
    state.tick = setInterval(updateTracker, 1000);
  };

  function updateTracker() {
    const o = state.order; if (!o || state.screen !== 'tracker') return;
    const w = windowFor(o); const t = now();
    const idx = stageIndex(w, t);
    const names = namesText();

    // countdown (every tick)
    const cd = $('#countdown');
    if (t < w.S) {
      let s = Math.max(0, Math.floor((w.S - t) / 1000));
      const dd = Math.floor(s / 86400); s -= dd * 86400;
      const hh = Math.floor(s / 3600); s -= hh * 3600;
      const mm = Math.floor(s / 60); s -= mm * 60;
      const box = (n, l) => `<div class="cd-box"><b>${pad(n)}</b><span>${l}</span></div>`;
      cd.innerHTML = `<div class="cd-label">Santa’s sleigh arrives in</div><div class="cd-boxes" role="timer">${box(dd, 'days')}${box(hh, 'hrs')}${box(mm, 'min')}${box(s, 'sec')}</div>`;
    } else if (idx < LAST_STAGE) {
      cd.innerHTML = '<div class="cd-msg">Santa is at your house right now! 🎅</div>';
    } else {
      cd.innerHTML = '<div class="cd-msg">Delivered! 🎁</div>';
    }

    // sleigh position (every tick)
    const p = overallProgress(w, t, idx);
    $('#sleigh').style.left = (10 + p * 80) + '%';

    const cb = $('#clock-now'); if (cb) cb.textContent = fmtStamp(t);

    // stage-dependent parts (only when the stage changes)
    if (idx !== state.lastStage) {
      state.lastStage = idx;
      const st = STAGES[idx];
      $('#hero').innerHTML = `<div class="hero-ico" aria-hidden="true">${st.icon}</div><h2>${esc(st.hero(names))}</h2><p>${esc(st.detail)}</p>`;
      $('#segments').innerHTML = STAGES.map((s, i) => `<li class="${i < idx || idx === LAST_STAGE ? 'done' : i === idx ? 'current' : ''}"></li>`).join('');
      $('#stages').innerHTML = STAGES.map((s, i) => {
        const done = i < idx || idx === LAST_STAGE;
        const cls = done ? 'done' : i === idx ? 'current' : 'upcoming';
        const at = s.startsAt(w);
        const when = !done && i !== idx && Number.isFinite(at) ? `<small class="when">Around ${esc(fmtStamp(at))}</small>` : '';
        return `<li class="${cls}"><span class="stage-ico" aria-hidden="true">${s.icon}</span>
          <span class="stage-body"><strong>${esc(s.title)}${i === idx && idx !== LAST_STAGE ? ' · now' : ''}</strong><small>${esc(s.detail)}</small>${when}</span></li>`;
      }).join('');
      $('#tracker-actions').innerHTML = idx === LAST_STAGE
        ? '<p class="fine" style="margin:0">🎄 This delivery is complete. Merry Christmas!</p>'
        : '<button class="btn ghost" id="resched">Change delivery day 📅</button>';
      const rs = $('#resched'); if (rs) rs.addEventListener('click', () => startPick(true));
      if (idx === LAST_STAGE && !state.celebrated) { state.celebrated = true; celebrate(); }
    }
  }

  /* =====================================================================
   * Modals: generic + parent gate + toast
   * ===================================================================== */
  function showModal(html) { $('#modal-root').innerHTML = `<div class="modal">${html}</div>`; }
  function hideModal() { $('#modal-root').innerHTML = ''; }
  function toast(msg) {
    const t = document.createElement('div');
    t.textContent = msg;
    t.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#0a3d2a;color:#fff;padding:10px 18px;border-radius:999px;border:2px solid #f5c04a;z-index:90;font-weight:800';
    document.body.appendChild(t); wait(() => t.remove(), 1800);
  }

  function openGate() {
    if ($('.modal') || state.screen === 'setup') return;
    const a = randInt(12, 19), b = randInt(3, 9);
    showModal(`
      <form class="modal-card" id="gate" aria-labelledby="gate-title">
        <div style="font-size:2.6rem" aria-hidden="true">🔒</div>
        <h2 id="gate-title">A quick question for grown-ups</h2>
        <p>What’s <strong>${a} × ${b}</strong>?</p>
        <input id="gate-input" class="gate-input" type="text" inputmode="numeric" autocomplete="off" aria-label="Answer">
        <div class="modal-actions">
          <button type="button" class="btn ghost" id="gate-cancel">Cancel</button>
          <button type="submit" class="btn primary">Open</button>
        </div>
      </form>`);
    const input = $('#gate-input'); input.focus();
    const close = () => hideModal();
    $('#gate-cancel').addEventListener('click', close);
    $('.modal').addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    $('#gate').addEventListener('submit', e => {
      e.preventDefault();
      if (parseInt(input.value, 10) === a * b) { state.returnTo = state.screen; hideModal(); go('setup'); }
      else { const card = $('#gate'); card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake'); input.value = ''; input.focus(); }
    });
  }
  function setupGate() {
    const logo = $('#logo'); let timer = null;
    const start = () => { clearTimeout(timer); logo.classList.add('holding'); timer = setTimeout(() => { logo.classList.remove('holding'); openGate(); }, CONFIG.gateHoldMs); };
    const stop = () => { clearTimeout(timer); logo.classList.remove('holding'); };
    logo.addEventListener('pointerdown', start);
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => logo.addEventListener(ev, stop));
    logo.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('keydown', e => { if (e.altKey && e.shiftKey && e.code === 'KeyS') { e.preventDefault(); openGate(); } });
  }

  /* =====================================================================
   * Eye candy: lights, snow, confetti
   * ===================================================================== */
  function buildLights() {
    const colors = ['#ff3b3b', '#ffd23f', '#3bd16f', '#4aa8ff'];
    const n = Math.max(8, Math.ceil(innerWidth / 38));
    $('.lights').innerHTML = Array.from({ length: n }, (_, i) => `<i style="--c:${colors[i % 4]};--d:${((i * 7) % 11) * 0.15}s"></i>`).join('');
  }

  function startSnow() {
    const c = $('#snow'), ctx = c.getContext('2d');
    let w, h, dpr, flakes = [];
    const make = () => ({ x: Math.random() * w, y: Math.random() * h, r: (Math.random() * 2.4 + 0.8) * dpr, v: (Math.random() * 0.8 + 0.4) * dpr, ph: Math.random() * 6.28 });
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = c.width = Math.floor(innerWidth * dpr); h = c.height = Math.floor(innerHeight * dpr);
      const n = Math.min(110, Math.max(40, Math.round(innerWidth / 12)));
      flakes = Array.from({ length: n }, make);
      if (prefersReduced()) draw(true);
    };
    const draw = still => {
      ctx.clearRect(0, 0, w, h); ctx.fillStyle = 'rgba(255,255,255,.85)';
      for (const f of flakes) {
        if (!still) { f.y += f.v; f.ph += 0.01; f.x += Math.sin(f.ph) * 0.4 * dpr; if (f.y > h + 5) { f.y = -5; f.x = Math.random() * w; } }
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fill();
      }
    };
    const loop = () => { if (!document.hidden) draw(false); requestAnimationFrame(loop); };
    addEventListener('resize', () => { resize(); buildLights(); });
    resize();
    if (!prefersReduced()) loop();
  }

  let confettiRun = 0;
  function celebrate(ms = 3200) { fireConfetti(150, ms); }
  function celebrateSmall() { fireConfetti(60, 1800); }
  function fireConfetti(count, ms) {
    if (prefersReduced()) return;
    const c = $('#confetti'), ctx = c.getContext('2d'); const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = c.width = Math.floor(innerWidth * dpr), h = c.height = Math.floor(innerHeight * dpr);
    const colors = ['#c4161c', '#f5c04a', '#0f9d58', '#ffffff', '#4aa8ff'];
    const run = ++confettiRun, t0 = performance.now();
    const pieces = Array.from({ length: count }, () => ({
      x: Math.random() * w, y: -Math.random() * h * 0.5, r: (4 + Math.random() * 6) * dpr,
      vx: (Math.random() - 0.5) * 2.4 * dpr, vy: (2 + Math.random() * 3.4) * dpr,
      rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, color: pick(colors),
      emoji: Math.random() < 0.18 ? pick(['🎄', '⭐', '🎁', '❄️', '🔔']) : null
    }));
    const frame = t => {
      if (run !== confettiRun) return;
      ctx.clearRect(0, 0, w, h);
      const fade = t - t0 > ms - 600 ? Math.max(0, (ms - (t - t0)) / 600) : 1;
      ctx.globalAlpha = fade;
      for (const p of pieces) {
        p.x += p.vx; p.y += p.vy; p.rot += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        if (p.emoji) { ctx.font = `${p.r * 3}px serif`; ctx.fillText(p.emoji, 0, 0); }
        else { ctx.fillStyle = p.color; ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); }
        ctx.restore();
      }
      if (t - t0 < ms) requestAnimationFrame(frame); else ctx.clearRect(0, 0, w, h);
    };
    requestAnimationFrame(frame);
  }

  /* =====================================================================
   * Boot
   * ===================================================================== */
  function init() {
    buildLights();
    startSnow();
    setupGate();
    route();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
