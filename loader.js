(function() {
  'use strict';

  try {
    const savedTheme = localStorage.getItem('theme');
    if (savedTheme === 'dark' || savedTheme === 'light') {
      document.documentElement.dataset.theme = savedTheme;
    }
  } catch {
  }

  const scripts = [
    'vendor/pdf-lib.min.js',
    'core.js',
    'app.js'
  ];

  let current = 0;

  function loadNext() {
    if (current >= scripts.length) {
      return;
    }

    const src = scripts[current];
    const script = document.createElement('script');
    script.src = src;
    script.onload = function() {
      current++;
      loadNext();
    };
    script.onerror = function() {
      const statusText = document.querySelector('#status-text');
      if (statusText) {
        statusText.textContent = `Ошибка: не удалось загрузить ${src}`;
      }
    };
    document.body.appendChild(script);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadNext);
  } else {
    loadNext();
  }
})();