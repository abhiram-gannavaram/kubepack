(() => {
  try {
    const saved = localStorage.getItem('kubepack-theme');
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    if (saved === 'dark' || (!saved && prefersDark)) {
      document.documentElement.classList.add('dark');
    }
  } catch {
    // Ignore storage access errors
  }

  document.addEventListener('DOMContentLoaded', () => {
    const btn = document.getElementById('kp-theme-toggle');
    if (!btn) return;
    const syncLabel = () => {
      const isDark = document.documentElement.classList.contains('dark');
      btn.textContent = isDark ? 'Light' : 'Dark';
      btn.setAttribute('aria-pressed', String(isDark));
    };
    syncLabel();
    btn.addEventListener('click', () => {
      const isDark = document.documentElement.classList.toggle('dark');
      try {
        localStorage.setItem('kubepack-theme', isDark ? 'dark' : 'light');
      } catch {
        // Ignore storage errors
      }
      syncLabel();
    });
  });
})();
