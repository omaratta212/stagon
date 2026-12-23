(() => {
  'use strict';
  const root = document.documentElement;
  const media = matchMedia('(prefers-color-scheme: dark)');
  const key = 'stagon-theme-v1';
  let preference = null;
  try { const saved = localStorage.getItem(key); if (saved === 'dark' || saved === 'light') preference = saved; } catch {}
  function apply() {
    const mode = preference || (media.matches ? 'dark' : 'light');
    root.dataset.theme = mode;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = mode === 'dark' ? '#191e18' : '#f0eee6';
    for (const button of document.querySelectorAll('[data-theme-toggle]')) {
      const label = mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
      button.setAttribute('aria-label', label);
      button.title = label;
      button.querySelector('[data-sun]').toggleAttribute('hidden', mode !== 'dark');
      button.querySelector('[data-moon]').toggleAttribute('hidden', mode === 'dark');
    }
  }
  apply();
  document.addEventListener('DOMContentLoaded', () => {
    apply();
    for (const button of document.querySelectorAll('[data-theme-toggle]')) button.addEventListener('click', () => {
      preference = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(key, preference); } catch {}
      apply();
    });
  });
  media.addEventListener?.('change', () => { if (!preference) apply(); });
  window.addEventListener('storage', event => {
    if (event.key !== key) return;
    preference = ['dark','light'].includes(event.newValue) ? event.newValue : null;
    apply();
  });
})();
