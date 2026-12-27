export function escapeHtml(str: string): string {
  return str.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      case "'": return '&#39;';
      default: return ch;
    }
  });
}

export function formatTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function createToast(el: HTMLElement, durationMs: number = 2200): (msg: string) => void {
  let timeoutId: number | null = null;
  return (msg: string) => {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    el.textContent = msg;
    el.classList.add('show');
    timeoutId = window.setTimeout(() => {
      el.classList.remove('show');
      timeoutId = null;
    }, durationMs);
  };
}

export function bindModalDismiss(overlay: HTMLElement, onClose: () => void): void {
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) {
      onClose();
    }
  });
}

export function isAnyOverlayOpen(): boolean {
  return document.querySelector('.overlay.show') !== null;
}

export function safeGetStorage<T>(
  key: string,
  validate: (v: unknown) => v is T,
  fallback: T
): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    return validate(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function safeSetStorage(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function safeRemoveStorage(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore storage access errors
  }
}
