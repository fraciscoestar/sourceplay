function safeGetTheme(): string | null {
  try {
    return localStorage.getItem('sourceplay-theme');
  } catch {
    return null;
  }
}

function safeSetTheme(value: string): void {
  try {
    localStorage.setItem('sourceplay-theme', value);
  } catch {
    // Ignore storage access errors in sandboxed contexts
  }
}

function getPrefersDark(): boolean {
  try {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  } catch {
    return false;
  }
}

export function initTheme(): void {
  try {
    const params = new URLSearchParams(window.location.search);
    const themeParam = params.get('theme');
    if (themeParam === 'dark' || themeParam === 'light') {
      safeSetTheme(themeParam);
    }
  } catch (e) {
    // Ignore URL parsing errors
  }

  const savedTheme = safeGetTheme();
  let isDark = false;
  if (savedTheme === 'dark') {
    isDark = true;
  } else if (savedTheme === 'light') {
    isDark = false;
  } else {
    // Auto-detect based on system preferences
    isDark = getPrefersDark();
  }

  if (isDark) {
    document.documentElement.classList.add('dark-theme');
    document.documentElement.classList.remove('light-theme');
    document.documentElement.style.colorScheme = 'dark';
  } else {
    document.documentElement.classList.add('light-theme');
    document.documentElement.classList.remove('dark-theme');
    document.documentElement.style.colorScheme = 'light';
  }

  // Listen to changes in system theme dynamically
  try {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
      if (!safeGetTheme()) {
        const dark = e.matches;
        if (dark) {
          document.documentElement.classList.add('dark-theme');
          document.documentElement.classList.remove('light-theme');
          document.documentElement.style.colorScheme = 'dark';
        } else {
          document.documentElement.classList.add('light-theme');
          document.documentElement.classList.remove('dark-theme');
          document.documentElement.style.colorScheme = 'light';
        }
      }
    });
  } catch {
    // Ignore unsupported matchMedia listener environments
  }

  // Remove no-transition class after rendering has stabilized
  const removeTransitionsClass = () => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document.documentElement.classList.remove('sp-no-transition');
      });
    });
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', removeTransitionsClass);
  } else {
    removeTransitionsClass();
  }
}

export function toggleTheme(): void {
  const isDark = document.documentElement.classList.contains('dark-theme');
  if (isDark) {
    document.documentElement.classList.remove('dark-theme');
    document.documentElement.classList.add('light-theme');
    document.documentElement.style.colorScheme = 'light';
    safeSetTheme('light');
  } else {
    document.documentElement.classList.remove('light-theme');
    document.documentElement.classList.add('dark-theme');
    document.documentElement.style.colorScheme = 'dark';
    safeSetTheme('dark');
  }
}
