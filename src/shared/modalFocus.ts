const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const previousFocusMap = new WeakMap<HTMLElement, HTMLElement | null>();
let activeModal: HTMLElement | null = null;

function getFocusable(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement
  );
}

function handleTrapKeydown(e: KeyboardEvent): void {
  if (!activeModal || e.key !== 'Tab') return;
  const focusables = getFocusable(activeModal);
  if (focusables.length === 0) return;

  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const current = document.activeElement as HTMLElement | null;

  if (e.shiftKey) {
    if (!current || current === first || !activeModal.contains(current)) {
      e.preventDefault();
      last.focus();
    }
  } else {
    if (!current || current === last || !activeModal.contains(current)) {
      e.preventDefault();
      first.focus();
    }
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('keydown', handleTrapKeydown);
}

export function openManagedModal(modal: HTMLElement | null): void {
  if (!modal) return;
  const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (!previousFocusMap.has(modal)) {
    previousFocusMap.set(modal, trigger);
  }
  modal.classList.add('is-open');
  modal.setAttribute('aria-hidden', 'false');
  activeModal = modal;

  const focusables = getFocusable(modal);
  if (focusables.length > 0) {
    window.setTimeout(() => {
      if (activeModal === modal) {
        focusables[0].focus();
      }
    }, 30);
  }
}

export function closeManagedModal(modal: HTMLElement | null): void {
  if (!modal) return;
  modal.classList.remove('is-open');
  modal.setAttribute('aria-hidden', 'true');
  if (activeModal === modal) {
    activeModal = null;
  }
  const prev = previousFocusMap.get(modal);
  previousFocusMap.delete(modal);
  if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
    prev.focus();
  }
}

/**
 * Wires WAI-ARIA roving tabindex and ArrowLeft/ArrowRight/Home/End keyboard navigation
 * for a role="tablist" container.
 */
export function wireRovingTablist(tablist: HTMLElement | null): void {
  if (!tablist) return;
  tablist.addEventListener('keydown', (e: KeyboardEvent) => {
    const tabs = Array.from(tablist.querySelectorAll<HTMLElement>('[role="tab"]'));
    if (!tabs.length) return;
    const currentIdx = tabs.findIndex((t) => t === document.activeElement);
    if (currentIdx === -1) return;

    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    if (nextIdx === -1) return;

    e.preventDefault();
    tabs.forEach((t, idx) => t.setAttribute('tabindex', idx === nextIdx ? '0' : '-1'));
    tabs[nextIdx].focus();
    tabs[nextIdx].click();
  });
}

export function syncTablistRoving(tablist: HTMLElement | null): void {
  if (!tablist) return;
  const tabs = Array.from(tablist.querySelectorAll<HTMLElement>('[role="tab"]'));
  tabs.forEach((t) => {
    const selected = t.getAttribute('aria-selected') === 'true';
    t.setAttribute('tabindex', selected ? '0' : '-1');
  });
}
