/* ==========================================================================
   Language switch — RU by default, EN from data-en attributes.
   The Russian text lives in the HTML; the English text sits next to it in
   data-en / data-en-html / data-en-* attributes, so the page still shows
   the full Russian version with JavaScript off.
   ========================================================================== */
(function () {
  'use strict';

  var root = document.documentElement;
  var state = { lang: 'ru' };
  var META = {
    ru: {
      title: 'Егор Остап — Python / AI Software Engineer',
      description: 'Егор Остап — Python / AI Software Engineer. С 2020 года: бэкенд, Telegram-боты, AI-сервисы и автоматизация. О себе, чем занимаюсь, проекты, принципы и контакты.',
      ogTitle: 'Егор Остап — Python / AI Software Engineer',
      ogDescription: 'Бэкенд, Telegram-боты, AI-сервисы и автоматизация. Проекты, принципы и контакты.'
    },
    en: {
      title: 'Egor Ostap — Python / AI Software Engineer',
      description: 'Egor Ostap — Python / AI Software Engineer. Since 2020: backends, Telegram bots, AI services and automation. About, what I do, projects, principles and contacts.',
      ogTitle: 'Egor Ostap — Python / AI Software Engineer',
      ogDescription: 'Backends, Telegram bots, AI services and automation. Projects, principles and contacts.'
    }
  };

  function readInitial() {
    var param = '';
    try { param = new URLSearchParams(window.location.search).get('lang') || ''; } catch (e) { /* file:// */ }
    var stored = '';
    try { stored = window.localStorage.getItem('egor-lang') || ''; } catch (e) { /* private mode */ }
    if (param === 'en' || param === 'ru') return param;
    return stored === 'en' ? 'en' : 'ru';
  }

  function each(sel, fn) {
    Array.prototype.forEach.call(document.querySelectorAll(sel), fn);
  }

  function setAttr(el, attr, value) {
    if (value == null) return;
    el.setAttribute(attr, value);
  }

  function apply(lang) {
    state.lang = lang === 'en' ? 'en' : 'ru';
    root.lang = state.lang;

    var meta = META[state.lang];
    document.title = meta.title;
    var desc = document.querySelector('meta[name="description"]');
    if (desc) desc.setAttribute('content', meta.description);
    var ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', meta.ogTitle);
    var ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc) ogDesc.setAttribute('content', meta.ogDescription);

    each('[data-en]', function (el) {
      if (!el.hasAttribute('data-ru-text')) el.setAttribute('data-ru-text', el.textContent);
      el.textContent = state.lang === 'en' ? el.getAttribute('data-en') : el.getAttribute('data-ru-text');
    });

    each('[data-en-html]', function (el) {
      if (!el.hasAttribute('data-ru-html')) el.setAttribute('data-ru-html', el.innerHTML);
      el.innerHTML = state.lang === 'en' ? el.getAttribute('data-en-html') : el.getAttribute('data-ru-html');
    });

    ['placeholder', 'aria-label', 'title', 'alt'].forEach(function (attr) {
      each('[data-en-' + attr + ']', function (el) {
        var value = el.getAttribute('data-en-' + attr);
        var store = 'data-ru-' + attr;
        if (!el.hasAttribute(store)) el.setAttribute(store, el.getAttribute(attr) || '');
        setAttr(el, attr, state.lang === 'en' ? value : el.getAttribute(store));
      });
    });

    each('[data-lang-toggle]', function (btn) {
      btn.textContent = state.lang === 'en' ? 'RU' : 'EN';
      btn.setAttribute('aria-label', state.lang === 'en' ? 'Переключить на русский' : 'Switch to English');
    });

    try {
      window.localStorage.setItem('egor-lang', state.lang);
    } catch (e) { /* private mode */ }

    try {
      var url = new URL(window.location.href);
      if (state.lang === 'en') url.searchParams.set('lang', 'en');
      else url.searchParams.delete('lang');
      window.history.replaceState(null, '', url.toString());
    } catch (e) { /* file:// without history */ }

    document.dispatchEvent(new CustomEvent('site:lang', { detail: { lang: state.lang } }));
  }

  function toggle() {
    apply(state.lang === 'en' ? 'ru' : 'en');
  }

  document.addEventListener('DOMContentLoaded', function () {
    each('[data-lang-toggle]', function (btn) { btn.addEventListener('click', toggle); });
    apply(readInitial());
  });

  window.SiteI18N = {
    get lang() { return state.lang; },
    set: apply,
    apply: apply,
    toggle: toggle
  };
})();
