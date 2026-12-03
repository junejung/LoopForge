// Apply the language before paint; boot-theme.js owns the theme.
// i18n.js replaces this. Boot must still render if that script fails to load.
// English is the default; Chinese is used only after the user picks it (loopforge.lang = 'zh').
(() => {
  const root = document.documentElement;
  let lang = 'en';
  try {
    lang = localStorage.getItem('loopforge.lang') === 'zh' ? 'zh' : 'en';
  } catch (_) { /* Restricted storage still permits the default interface. */ }
  root.dataset.lang = lang;
  root.lang = lang === 'zh' ? 'zh-CN' : 'en';
  window.lfT = window.lfT || ((zh, en) => (lang === 'zh' || en === undefined ? zh : en));
  try {
    if (sessionStorage.getItem('loopforge.lang.motion') === 'in') {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) sessionStorage.removeItem('loopforge.lang.motion');
      else root.classList.add('lang-enter');
    }
  } catch (_) { /* Enter animation is optional when storage is blocked. */ }
})();
