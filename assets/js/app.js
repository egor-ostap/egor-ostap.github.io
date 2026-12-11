/* ==========================================================================
   Егор Остап — interface behaviour
   Classic script: the site has to run from file:// with no build step.
   Owns sections, paint-in transitions, the capability list, project
   plates, the scope wall, the stack cards and the language-aware dynamic
   copy. scene.js owns the 3D.
   ========================================================================== */
(function () {
  'use strict';

  var doc = document;
  var root = doc.documentElement;
  root.classList.add('js');

  var $ = function (sel, ctx) { return (ctx || doc).querySelector(sel); };
  var $$ = function (sel, ctx) { return Array.prototype.slice.call((ctx || doc).querySelectorAll(sel)); };
  var clamp = function (v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; };
  var el = function (tag, cls, text) {
    var e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  var store = {
    get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  };
  var mq = function (q) { return window.matchMedia ? window.matchMedia(q) : { matches: false }; };
  var mqReduce = mq('(prefers-reduced-motion: reduce)');

  var state = {
    motion: true,
    webgl: true,
    webglOK: false,
    vw: window.innerWidth,
    vh: window.innerHeight,
    scrollY: window.scrollY || 0,
    time: 0,
    pointer: { x: 0.5, y: 0.4 },
    active: 'hero',
    activeIdx: 0,
    phase: 'land',
    capability: 0,
    project: 0,
    projectPoke: [0, 0, 0],
    stack: 0,
    wall: { p: 0, extras: 5, popSerial: 0, popIndex: -1 },
    caretKey: '',
    caretJump: false,
    menuOpen: false,
    lang: 'ru'
  };

  var storedMotion = store.get('egor-motion');
  state.motion = storedMotion ? storedMotion === 'on' : !mqReduce.matches;
  state.webgl = store.get('egor-3d') !== 'off';

  /* ---------- copy for the capability panel ---------- */
  var CAPABILITIES = [
    {
      ru: {
        text: 'Встраиваю LLM в продукты: агенты, RAG, structured outputs, streaming.',
        tags: 'OpenAI · Anthropic · prompt engineering · function calling · embeddings',
        eg: 'Lexica — AI-агенты и автоматизация внутренних процессов.'
      },
      en: {
        text: 'I put LLMs inside products: agents, RAG, structured outputs, streaming.',
        tags: 'OpenAI · Anthropic · prompt engineering · function calling · embeddings',
        eg: 'Lexica — AI agents and automation of internal processes.'
      }
    },
    {
      ru: {
        text: 'Сервисы, которые выдерживают реальную нагрузку и остаются понятными.',
        tags: 'Python · FastAPI · Flask · Node.js · PostgreSQL · Redis · REST · WebSocket',
        eg: 'Национальная база генетической информации — API для классификации и валидации данных.'
      },
      en: {
        text: 'Services that hold up under real load and stay understandable.',
        tags: 'Python · FastAPI · Flask · Node.js · PostgreSQL · Redis · REST · WebSocket',
        eg: 'National genetic information database — APIs for data classification and validation.'
      }
    },
    {
      ru: {
        text: 'Боты, которыми пользуются каждый день: от HR-процессов до клиентской поддержки.',
        tags: 'aiogram · Telethon · Telegram Bot API · Web Apps · Rasa NLU',
        eg: 'АльфаСтрахование-Жизнь — чат-бот поддержки; NDA — боты для обращений граждан.'
      },
      en: {
        text: 'Bots people use every day: from HR processes to customer support.',
        tags: 'aiogram · Telethon · Telegram Bot API · Web Apps · Rasa NLU',
        eg: 'AlfaStrakhovanie-Life — a support chatbot; an NDA project — bots for citizen appeals.'
      }
    },
    {
      ru: {
        text: 'Убираю ручную рутину: отчёты, парсинг, согласования, внутренние процессы.',
        tags: 'n8n · APScheduler · Jira · Google Sheets · ClickUp · parsing',
        eg: 'Lexica — HR Assistant Bot, Offer Generator Bot, Jira Task Bot, Scraper Bot.'
      },
      en: {
        text: 'I remove manual routine: reports, parsing, approvals, internal processes.',
        tags: 'n8n · APScheduler · Jira · Google Sheets · ClickUp · parsing',
        eg: 'Lexica — HR Assistant Bot, Offer Generator Bot, Jira Task Bot, Scraper Bot.'
      }
    },
    {
      ru: {
        text: 'Связываю системы, которые не были знакомы друг с другом.',
        tags: 'REST · SOAP · RabbitMQ · Kafka · Redis Pub/Sub · Supabase · event-driven',
        eg: 'Jira, Google Sheets, ClickUp, Supabase — в одном рабочем контуре.'
      },
      en: {
        text: 'I connect systems that did not know each other.',
        tags: 'REST · SOAP · RabbitMQ · Kafka · Redis Pub/Sub · Supabase · event-driven',
        eg: 'Jira, Google Sheets, ClickUp, Supabase — in one working loop.'
      }
    },
    {
      ru: {
        text: 'Собираю данные в понятные ответы, а не в очередную таблицу.',
        tags: 'SQL · PostgreSQL · MS SQL · MySQL · MongoDB · pandas · NumPy · Superset · Metabase',
        eg: 'NDA — дашборды для мониторинга ключевых показателей региона.'
      },
      en: {
        text: 'I turn data into clear answers, not another spreadsheet.',
        tags: 'SQL · PostgreSQL · MS SQL · MySQL · MongoDB · pandas · NumPy · Superset · Metabase',
        eg: 'An NDA project — dashboards for monitoring key regional indicators.'
      }
    }
  ];

  /* ---------- reveal: split headings into words, measure typed kickers ---------- */
  function splitWords(heading) {
    if (heading.__split) return;
    heading.__split = true;
    var wi = 0;
    function walk(node) {
      Array.prototype.slice.call(node.childNodes).forEach(function (child) {
        if (child.nodeType === 3) {
          var text = child.nodeValue;
          if (!text || !text.trim()) return;
          var frag = doc.createDocumentFragment();
          text.split(/(\s+)/).forEach(function (part) {
            if (!part) return;
            if (/^\s+$/.test(part)) { frag.appendChild(doc.createTextNode(' ')); return; }
            var w = el('span', 'w');
            var inner = el('span', 'w__i', part);
            inner.style.setProperty('--wi', wi++);
            w.appendChild(inner);
            frag.appendChild(w);
          });
          node.replaceChild(frag, child);
        } else if (child.nodeType === 1) {
          if (child.classList.contains('caret-slot') || child.classList.contains('w') || child.classList.contains('w__i')) return;
          walk(child);
        }
      });
    }
    walk(heading);
  }
  function resplitHeadings() {
    $$('[data-rv="words"]').forEach(function (h) {
      h.__split = false;
      splitWords(h);
    });
  }
  resplitHeadings();

  var kickers = $$('[data-rv="type"]');
  function measureKickers() {
    kickers.forEach(function (k) {
      k.style.setProperty('--n', k.textContent.length);
      k.style.setProperty('--w', k.scrollWidth + 'px');
    });
  }
  measureKickers();

  /* ---------- sections ---------- */
  var workEls = {
    about: $('.about__grid'),
    build: $('#cap-list'),
    projects: $('#plates'),
    why: $('[data-stage="wall"]'),
    stack: $('#stack-grid'),
  };
  var secs = $$('.sec').map(function (node, i) {
    var id = node.getAttribute('data-sec');
    return {
      i: i, id: id, el: node, paint: $('.sec__paint', node), slot: $('#slot-' + id),
      work: workEls[id] || null,
      top: 0, h: 0, left: 0, width: 0, workTop: 0, stageTop: 0,
      p: 0, target: 0, delay: 0, revealAt: null, rmax: 1, ox: 0, oy: 0, isIn: false, dirty: true
    };
  });
  var byId = {};
  secs.forEach(function (s) { byId[s.id] = s; });
  var footer = { el: $('#footer'), top: 0, h: 0 };

  // The word reveal moves the glyphs, but the line stays put. Subtract the
  // reveal's translate so the caret slot is measured where the line will be.
  function transformY(node) {
    var tf = window.getComputedStyle(node).transform;
    if (!tf || tf === 'none') return 0;
    var m = tf.match(/matrix\(([^)]+)\)/);
    if (!m) return 0;
    var p = m[1].split(',');
    return p.length === 6 ? parseFloat(p[5]) || 0 : 0;
  }
  function lastTextRect(node) {
    if (!node) return null;
    var range = doc.createRange();
    range.selectNodeContents(node);
    var rects = range.getClientRects();
    var r = rects.length ? rects[rects.length - 1] : null;
    if (!r) return null;
    var inners = node.querySelectorAll ? node.querySelectorAll('.w__i') : [];
    var ty = inners.length ? transformY(inners[inners.length - 1]) : 0;
    if (!ty) return r;
    return { top: r.top - ty, bottom: r.bottom - ty, height: r.height, left: r.left, right: r.right, width: r.width };
  }
  function fixSlot(slot) {
    var host = slot.parentElement;
    if (!host) return;
    var text = host.querySelector('[data-en]') || host;
    var r = lastTextRect(text);
    if (!r) return;
    var hr = host.getBoundingClientRect();
    var sh = slot.offsetHeight || parseFloat(window.getComputedStyle(slot).height) || 0;
    slot.style.position = 'absolute';
    var gap = host.classList.contains('plate__title') ? 28 : 10;
    slot.style.left = (r.right - hr.left + gap) + 'px';
    slot.style.top = (r.top - hr.top + Math.max(0, (r.height - sh) / 2)) + 'px';
  }
  function fixHeadingSlots() {
    $$('.h1 > .caret-slot, .h2 > .caret-slot, .plate__title > .caret-slot, .svc__name > .caret-slot').forEach(fixSlot);
  }

  function measure() {
    var sy = window.scrollY || window.pageYOffset || 0;
    state.vw = window.innerWidth;
    state.vh = window.innerHeight;
    state.scrollY = sy;
    secs.forEach(function (s) {
      var r = s.el.getBoundingClientRect();
      s.top = r.top + sy; s.h = r.height; s.left = r.left; s.width = r.width;
      if (s.work) s.workTop = s.work.getBoundingClientRect().top + sy;
      s.stageTop = s.work ? s.workTop : s.top;
      if (s.id === 'why') {
        var side = $('.why__side');
        s.sideTop = side.parentNode.getBoundingClientRect().top + sy - s.top;
        s.sideH = side.offsetHeight;
        s.stickyTop = parseFloat(window.getComputedStyle(side).top) || 0;
      }
      s.rmax = Math.max(
        Math.hypot(s.ox, s.oy), Math.hypot(s.width - s.ox, s.oy),
        Math.hypot(s.ox, s.h - s.oy), Math.hypot(s.width - s.ox, s.h - s.oy)
      ) + 12;
    });
    footer.top = footer.el.getBoundingClientRect().top + sy;
    footer.h = footer.el.offsetHeight;
  }

  function setOrigin(s) {
    if (!s.slot) return;
    var r = s.slot.getBoundingClientRect();
    var sx = window.scrollX || window.pageXOffset || 0;
    var sy = window.scrollY || window.pageYOffset || 0;
    s.ox = r.left + r.width / 2 + sx - s.left;
    s.oy = r.top + r.height / 2 + sy - s.top;
    s.rmax = Math.max(
      Math.hypot(s.ox, s.oy), Math.hypot(s.width - s.ox, s.oy),
      Math.hypot(s.ox, s.h - s.oy), Math.hypot(s.width - s.ox, s.h - s.oy)
    ) + 12;
  }

  function setActive(i, instant) {
    var prev = state.activeIdx;
    state.activeIdx = i;
    state.active = secs[i].id;
    state.phase = 'land';
    secs.forEach(function (s, j) {
      var want = j <= i ? 1 : 0;
      if (want === 1 && s.target === 0) {
        setOrigin(s);
        s.delay = instant ? 0 : (state.motion ? 0.36 : 0);
        s.revealAt = instant ? 0 : state.time + s.delay + (state.motion ? 0.22 : 0);
        var off = s.top > state.scrollY + state.vh || s.top + s.h < state.scrollY;
        if (instant || (j < i && off)) { s.p = 1; s.revealAt = 0; }
      }
      if (want === 0 && s.target === 1) {
        s.isIn = false;
        s.el.classList.remove('is-in');
      }
      s.target = want;
      s.dirty = true;
    });
    if (prev !== i) updateNav();
  }

  function updateActive() {
    var vh = state.vh, sy = state.scrollY, line = vh * 0.62, cur = state.activeIdx, cand = 0;
    for (var i = 0; i < secs.length; i++) if (secs[i].top - sy <= line) cand = i;
    if (cand > cur) setActive(cand);
    else if (cand < cur && secs[cur].top - sy > line + vh * 0.07) setActive(cand);

    var ft = footer.top - sy;
    if (state.active !== 'footer' && ft <= vh * 0.72) {
      state.active = 'footer';
      updateNav();
    } else if (state.active === 'footer' && ft > vh * 0.8) {
      state.active = secs[state.activeIdx].id;
      updateNav();
    }

    var s = secs[state.activeIdx];
    if (state.active === 'footer' || state.active === 'hero') state.phase = 'work';
    else if (s.work) {
      var wt = s.workTop - sy, workLine = (s.id === 'why' ? 0.62 : 0.84) * vh;
      if (state.phase === 'land' && wt <= workLine) state.phase = 'work';
      else if (state.phase === 'work' && wt > workLine + vh * 0.06) state.phase = 'land';
    }
  }

  function updatePaint(dt) {
    var fast = state.motion ? 1 : 400;
    secs.forEach(function (s) {
      if (s.delay > 0) { s.delay -= dt; if (s.delay > 0) return; }
      var prev = s.p;
      if (s.p < s.target) s.p = Math.min(s.target, s.p + dt * fast / 0.85);
      else if (s.p > s.target) s.p = Math.max(s.target, s.p - dt * fast / 0.45);
      if (s.p !== prev || s.dirty) {
        s.dirty = false;
        var r;
        if (s.p >= 1) s.paint.style.clipPath = 'none';
        else {
          var e = s.target === 1 ? 1 - Math.pow(1 - s.p, 3) : s.p * s.p;
          r = s.rmax * e;
          s.paint.style.clipPath = 'circle(' + r.toFixed(1) + 'px at ' + s.ox.toFixed(1) + 'px ' + s.oy.toFixed(1) + 'px)';
        }
      }
      if (!s.isIn && s.revealAt != null && state.time >= s.revealAt) {
        s.isIn = true;
        s.el.classList.add('is-in');
      }
    });
  }

  /* ---------- nav ---------- */
  var navLinks = $$('[data-nav]');
  var menuLinks = $$('[data-menu]');
  var marker = $('.nav__marker');
  var nav = $('#nav');
  function updateNav() {
    var id = state.active, any = false;
    nav.classList.toggle('nav--light', id === 'projects' || id === 'footer');
    navLinks.forEach(function (a) {
      var on = a.getAttribute('data-nav') === id;
      a.classList.toggle('is-on', on);
      if (on) {
        any = true;
        marker.style.left = a.offsetLeft + 'px';
        marker.style.width = a.offsetWidth + 'px';
      }
    });
    marker.classList.toggle('is-on', any);
    menuLinks.forEach(function (a) { a.classList.toggle('is-on', a.getAttribute('data-menu') === id); });
  }

  var menuToggle = $('#menu-toggle');
  var menu = $('#menu');
  var menuLabel = $('.nav__menu-label');
  function syncMenuLabel() {
    var open = state.menuOpen;
    if (menuLabel) menuLabel.textContent = open
      ? (state.lang === 'en' ? 'Close' : 'Закрыть')
      : (state.lang === 'en' ? 'Menu' : 'Меню');
    menuToggle.setAttribute('aria-label', open
      ? (state.lang === 'en' ? 'Close menu' : 'Закрыть меню')
      : (state.lang === 'en' ? 'Menu' : 'Меню'));
  }
  function setMenu(open) {
    state.menuOpen = open;
    menu.classList.toggle('is-open', open);
    menu.setAttribute('aria-hidden', open ? 'false' : 'true');
    menuToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    syncMenuLabel();
    var behind = [$('#main'), $('#footer')];
    behind.forEach(function (n) { if (n) { if (open) n.setAttribute('inert', ''); else n.removeAttribute('inert'); } });
    if (open && menuLinks[0]) menuLinks[0].focus({ preventScroll: true });
  }
  menuToggle.addEventListener('click', function () { setMenu(!state.menuOpen); });
  menuLinks.forEach(function (a) { a.addEventListener('click', function () { setMenu(false); }); });
  doc.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.menuOpen) { setMenu(false); menuToggle.focus(); }
  });

  /* ---------- 02 what I do ---------- */
  var capRows = $$('.svc', $('#cap-list'));
  var capList = $('#cap-list');
  var capDetail = $('#cap-detail');
  var capHover = false, capLock = 0;

  function setCapability(i) {
    state.capability = i;
    capRows.forEach(function (r, j) {
      r.classList.toggle('is-on', j === i);
      r.setAttribute('aria-pressed', j === i ? 'true' : 'false');
    });
    var d = CAPABILITIES[i][state.lang] || CAPABILITIES[i].ru;
    $('#cap-text').textContent = d.text;
    $('#cap-tags').textContent = d.tags;
    $('#cap-example').textContent = d.eg;
    if (state.motion) {
      capDetail.classList.remove('swap');
      void capDetail.offsetWidth;
      capDetail.classList.add('swap');
    }
  }
  capRows.forEach(function (r, i) {
    r.addEventListener('mouseenter', function () { capHover = true; capLock = state.time + 1.5; setCapability(i); });
    r.addEventListener('focus', function () { capLock = state.time + 1.5; setCapability(i); });
    r.addEventListener('click', function () { capLock = state.time + 1.5; setCapability(i); });
  });
  capList.addEventListener('mouseleave', function () { capHover = false; });

  function panelBottom(sel) {
    if (state.vw > 960) return 0;
    var r = $(sel).getBoundingClientRect();
    return r.bottom > 0 && r.bottom < state.vh ? r.bottom : 0;
  }
  function nearestToMid(els, mid, minTop) {
    var best = -1, bd = Infinity;
    for (var i = 0; i < els.length; i++) {
      var r = els[i].getBoundingClientRect();
      if (r.bottom < 0 || r.top > state.vh || r.top < (minTop || 0) - 8) continue;
      var d = Math.abs(r.top + r.height / 2 - mid);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  function updateCapabilities() {
    if (capHover || state.time < capLock) return;
    if (state.active !== 'build') return;
    var pb = panelBottom('.build__side');
    var i = nearestToMid(capRows, pb + (state.vh - pb) * 0.4, pb);
    if (i >= 0 && i !== state.capability) setCapability(i);
  }

  /* ---------- 03 projects ---------- */
  var plateEls = $$('.plate');
  var plateSlots = plateEls.map(function (p) { return $('.caret-slot', p); });
  function setProject(i) {
    state.project = i;
    plateEls.forEach(function (p, j) { if (j <= i) p.classList.add('is-on'); });
  }
  function updateProjects() {
    if (state.active !== 'projects') return;
    var i = nearestToMid(plateEls, state.vh * 0.5);
    if (i >= 0 && i !== state.project) setProject(i);
  }
  setProject(0);
  $$('.plate__frame').forEach(function (f, i) {
    f.addEventListener('click', function () {
      state.projectPoke[i] = (state.projectPoke[i] || 0) + 1;
    });
  });

  /* ---------- 05 principles: the scope wall ---------- */
  var scopeEl = $('#scope');
  var delItems = $$('#scope-del li');
  var scrollDel = delItems.slice(0, delItems.length - 5);
  var extraItems = delItems.slice(delItems.length - 5);
  var hintEl = $('#scope-hint');
  var lastP = -1, lastExtras = -1;

  function updateWall() {
    var s = byId.why, vh = state.vh;
    if (!s) return;
    var start, end;
    if (state.vw <= 960) {
      var scopeTop = scopeEl.getBoundingClientRect().top + state.scrollY;
      start = scopeTop - vh * 0.85;
      end = scopeTop - vh * 0.25;
    } else {
      start = s.stageTop - vh * 0.3;
      end = Math.min(s.top + s.h - vh, s.top + s.sideTop + s.sideH - s.stickyTop - vh * 0.1);
    }
    state.wall.p = end > start + 1 ? clamp((state.scrollY - start) / (end - start), 0, 1) : (state.scrollY >= start ? 1 : 0);
    var p = state.wall.p, ex = state.wall.extras;
    if (p === lastP && ex === lastExtras) return;
    lastP = p; lastExtras = ex;
    scrollDel.forEach(function (li, i) { li.classList.toggle('is-out', p >= 0.14 + (i / scrollDel.length) * 0.66); });
    extraItems.forEach(function (li, i) { li.classList.toggle('is-out', i < 5 - ex); });
    scopeEl.classList.toggle('is-kept', p >= 0.9);
    var msg;
    if (ex === 0) {
      msg = state.lang === 'en' ? 'Clean. That is the product.' : 'Чисто. Это и есть продукт.';
    } else if (p >= 0.9) {
      msg = state.lang === 'en'
        ? '<span class="hint-key">Almost clean. Press <kbd>Backspace</kbd> to delete the rest (' + ex + ' left).</span><span class="hint-tap">Almost clean. Tap here to delete the rest (' + ex + ' left).</span>'
        : '<span class="hint-key">Почти чисто. Нажмите <kbd>Backspace</kbd>, чтобы удалить остальное (' + ex + ' осталось).</span><span class="hint-tap">Почти чисто. Нажмите здесь, чтобы удалить остальное (' + ex + ' осталось).</span>';
    } else {
      msg = state.lang === 'en'
        ? '<span class="hint-key">Keep scrolling. Or press <kbd>Backspace</kbd> to delete the nice-to-haves yourself.</span><span class="hint-tap">Keep scrolling. Or tap here to delete the nice-to-haves yourself.</span>'
        : '<span class="hint-key">Крутите дальше. Или нажмите <kbd>Backspace</kbd>, чтобы удалить последние пять самим.</span><span class="hint-tap">Крутите дальше. Или нажмите здесь, чтобы удалить последние пять.</span>';
    }
    if (hintEl.__msg !== msg) { hintEl.__msg = msg; hintEl.innerHTML = msg; }
    hintEl.disabled = p < 0.9 || ex === 0;
  }

  function deleteExtra(force) {
    if (!force && state.active !== 'why') return false;
    if (state.wall.p < 0.9 || state.wall.extras <= 0) return false;
    state.wall.extras--;
    state.wall.popIndex = 5 - state.wall.extras - 1;
    state.wall.popSerial++;
    updateWall();
    return true;
  }
  hintEl.addEventListener('click', function () { deleteExtra(true); });

  doc.addEventListener('keydown', function (e) {
    if (e.key !== 'Backspace' || e.metaKey || e.ctrlKey || e.altKey) return;
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (deleteExtra()) e.preventDefault();
  });

  /* ---------- 06 stack ---------- */
  var stackCards = $$('#stack-grid .tier');
  var stackSlots = $$('#stack-grid [data-stack]');
  var stackHover = false, stackLock = 0;
  function setStack(i) {
    state.stack = i;
    stackCards.forEach(function (s, j) { s.classList.toggle('is-on', j === i); });
  }
  stackCards.forEach(function (s, i) {
    s.addEventListener('mouseenter', function () { stackHover = true; stackLock = state.time + 1.5; setStack(i); });
    s.addEventListener('mouseleave', function () { stackHover = false; });
    s.addEventListener('focusin', function () { stackLock = state.time + 1.5; setStack(i); });
  });
  setStack(0);
  function updateStacks() {
    if (stackHover || state.time < stackLock || state.vw > 960) return;
    if (state.active !== 'stack') return;
    var i = nearestToMid(stackCards, state.vh * 0.5);
    if (i >= 0 && i !== state.stack) setStack(i);
  }

  /* ---------- footer toggles ---------- */
  var motionBtn = $('#motion-toggle'), webglBtn = $('#webgl-toggle');
  function applyMotion() {
    root.classList.toggle('motion-off', !state.motion);
    motionBtn.setAttribute('aria-pressed', state.motion ? 'true' : 'false');
    var b = $('b', motionBtn);
    if (b) b.textContent = state.lang === 'en' ? (state.motion ? 'on' : 'off') : (state.motion ? 'вкл' : 'выкл');
  }
  function applyWebGL() {
    var on = state.webgl && state.webglOK;
    root.classList.toggle('no-webgl', !on);
    root.classList.toggle('webgl', on);
    webglBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    var b = $('b', webglBtn);
    if (b) b.textContent = !state.webglOK
      ? (state.lang === 'en' ? 'unavailable' : 'недоступно')
      : (state.webgl ? (state.lang === 'en' ? 'on' : 'вкл') : (state.lang === 'en' ? 'off' : 'выкл'));
    webglBtn.disabled = !state.webglOK;
  }
  motionBtn.addEventListener('click', function () {
    state.motion = !state.motion;
    store.set('egor-motion', state.motion ? 'on' : 'off');
    applyMotion();
  });
  webglBtn.addEventListener('click', function () {
    if (!state.webglOK) return;
    state.webgl = !state.webgl;
    store.set('egor-3d', state.webgl ? 'on' : 'off');
    applyWebGL();
  });
  if (mqReduce.addEventListener) {
    mqReduce.addEventListener('change', function (e) {
      if (store.get('egor-motion')) return;
      state.motion = !e.matches;
      applyMotion();
    });
  }

  /* ---------- where the caret belongs ---------- */
  function slotBox(slot) {
    if (!slot) return null;
    var r = slot.getBoundingClientRect();
    return {
      x: r.left, y: r.top, w: r.width, h: r.height,
      color: slot.getAttribute('data-caret') || 'sun',
      typing: false, blink: true,
      visible: r.width > 0
    };
  }
  var slots = {};
  ['hero', 'about', 'build', 'projects', 'why', 'stack', 'start', 'footer'].forEach(function (id) { slots[id] = $('#slot-' + id); });
  var capSlots = capRows.map(function (r) { return $('.caret-slot', r); });

  function caret() {
    var a = state.active;
    if (a === 'footer') return slotBox(slots.footer);
    if (a === 'hero') return slotBox(slots.hero);
    if (state.phase === 'land') return slotBox(slots[a]);
    switch (a) {
      case 'build': return slotBox(capSlots[state.capability]);
      case 'about': return slotBox(slots.about);
      case 'projects': return slotBox(plateSlots[state.project]);
      case 'why': return null;
      case 'stack': return slotBox(slots.stack);
      case 'start': return slotBox(slots.start);
    }
    return slotBox(slots.hero);
  }
  function caretKey() {
    var a = state.active;
    var sub = a === 'build' ? state.capability : a === 'projects' ? state.project : a === 'stack' ? state.stack : '';
    return a + '|' + state.phase + '|' + sub;
  }

  function rectOf(node) {
    if (!node) return { x: 0, y: 0, w: 0, h: 0 };
    var r = node.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  }
  var stageEls = {};
  $$('[data-stage]').forEach(function (n) { stageEls[n.getAttribute('data-stage')] = n; });

  /* ---------- language ---------- */
  function applyLanguage(lang) {
    state.lang = lang === 'en' ? 'en' : 'ru';
    resplitHeadings();
    measureKickers();
    measure();
    fixHeadingSlots();
    updateNav();
    applyMotion();
    applyWebGL();
    setCapability(state.capability);
    lastP = -1; lastExtras = -1;
    updateWall();
    syncMenuLabel();
  }
  doc.addEventListener('site:lang', function (e) { applyLanguage(e.detail.lang); });

  /* ---------- boot ---------- */
  window.addEventListener('pointermove', function (e) {
    state.pointer.x = clamp(e.clientX / state.vw, 0, 1);
    state.pointer.y = clamp(e.clientY / state.vh, 0, 1);
  }, { passive: true });
  var lastW = window.innerWidth;
  window.addEventListener('resize', function () {
    measure(); measureKickers(); updateNav();
    // Phone address bars resize only the height; the headings wrap by width.
    var w = window.innerWidth;
    if (w !== lastW) { lastW = w; fixHeadingSlots(); }
  });
  window.addEventListener('load', function () { measure(); fixHeadingSlots(); measureKickers(); });

  applyMotion();
  applyWebGL();
  measure();
  fixHeadingSlots();
  measureKickers();
  setCapability(0);
  if (window.SiteI18N) state.lang = window.SiteI18N.lang;
  if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(function () { measureKickers(); measure(); fixHeadingSlots(); });

  doc.addEventListener('DOMContentLoaded', function () {
    resplitHeadings();
    measureKickers();
    measure();
    fixHeadingSlots();
    if (window.SiteI18N) state.lang = window.SiteI18N.lang;
    applyMotion();
    applyWebGL();
    setCapability(state.capability);
    updateWall();
    updateNav();
  });

  (function () {
    var cand = 0;
    for (var i = 0; i < secs.length; i++) if (secs[i].top - state.scrollY <= state.vh * 0.62) cand = i;
    setActive(cand, true);
    secs[0].p = 1; secs[0].target = 1; secs[0].delay = 0;
    secs[0].revealAt = state.motion ? state.time + 0.12 : 0;
    updateNav();
  })();

  var lastT = 0, tick = 0;
  function frame(t) {
    var dt = Math.min(0.05, Math.max(0, (t - lastT) / 1000));
    lastT = t;
    state.time = t / 1000;
    if (++tick % 30 === 0) measure();
    state.scrollY = window.scrollY || window.pageYOffset || 0;

    updateActive();
    updateCapabilities();
    updateProjects();
    updateWall();
    updateStacks();
    updatePaint(dt);

    var key = caretKey();
    if (key !== state.caretKey) { state.caretKey = key; state.caretJump = true; }

    window.requestAnimationFrame(frame);
  }
  window.requestAnimationFrame(frame);

  window.CaretApp = {
    state: state,
    caret: caret,
    stage: function (name) { return rectOf(stageEls[name]); },
    frame: function (name) { return rectOf($('[data-frame="' + name + '"]')); },
    stack: function (i) { return rectOf(stackSlots[i]); },
    measure: measure,
    setWebGL: function (ok) {
      state.webglOK = !!ok;
      applyWebGL();
    },
    landed: function () {
      var s = secs[state.activeIdx];
      if (s && s.target === 1 && s.delay > 0.02) s.delay = 0.02;
    }
  };
})();
