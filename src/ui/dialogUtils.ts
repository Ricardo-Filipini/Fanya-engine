import { useEffect, useRef, type CSSProperties, type RefObject } from 'react';

let cachedSupportsDisplayTransition: boolean | undefined;

function canTransitionDisplay(): boolean {
  if (cachedSupportsDisplayTransition !== undefined) return cachedSupportsDisplayTransition;
  if (
    typeof window === 'undefined' ||
    !window.CSS?.supports?.('transition-behavior', 'allow-discrete') ||
    !document.body
  ) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  cachedSupportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return cachedSupportsDisplayTransition;
}

function supportsTopLayerExit(): boolean {
  return typeof window !== 'undefined' && Boolean(window.CSS?.supports?.('overlay', 'auto')) && canTransitionDisplay();
}

/** Closes a native modal <dialog>, gracefully animating exit on browsers without `overlay` or discrete display transitions. */
export async function closeDialogSmoothly(dialog: HTMLDialogElement): Promise<void> {
  if (!dialog.open) return;
  if (!supportsTopLayerExit()) {
    dialog.setAttribute('data-closing', '');
    const animations = dialog.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 400)),
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }
  if (dialog.open) {
    dialog.close();
  }
}

/**
 * Coordinates a native `<dialog>` opened via `.showModal()` with:
 * - `closedby="any"` progressive enhancement (`pointerdown`/`pointerup` outside-rect fallback)
 * - `returnValue = ''` reset on `close`
 * - Smooth exit fallback for browsers lacking `overlay` / discrete display transitions
 */
export function useNativeModalDialog(
  open: boolean,
  onClose: () => void,
): RefObject<HTMLDialogElement | null> {
  const ref = useRef<HTMLDialogElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;

    const handleClose = () => {
      // Reset returnValue so stale button values never leak after Esc / light-dismiss
      dialog.returnValue = '';
      dialog.removeAttribute('data-closing');
      onCloseRef.current();
    };

    const handleCancel = (e: Event) => {
      if (!supportsTopLayerExit()) {
        e.preventDefault();
        void closeDialogSmoothly(dialog);
      }
    };

    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('cancel', handleCancel);

    let cleanupOutsideFallback: (() => void) | undefined;
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      const onPointerDown = (e: PointerEvent) => {
        if (dialog.getAttribute('closedby') !== 'any') return;
        pressedOutside = isOutside(e);
      };
      const onPointerUp = (e: PointerEvent) => {
        if (dialog.getAttribute('closedby') !== 'any') return;
        if (pressedOutside && isOutside(e)) {
          void closeDialogSmoothly(dialog);
        }
        pressedOutside = false;
      };
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      cleanupOutsideFallback = () => {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('cancel', handleCancel);
      cleanupOutsideFallback?.();
    };
  }, []);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.removeAttribute('data-closing');
      dialog.showModal();
    } else if (!open && dialog.open) {
      void closeDialogSmoothly(dialog);
    }
  }, [open]);

  return ref;
}

/** Positions a popover next to its trigger on browsers lacking CSS Anchor Positioning (`position-area`). */
export function attachPopoverAnchorFallback(
  popoverEl: HTMLElement | null,
  triggerEl: HTMLElement | null,
  alignEnd = false,
): () => void {
  if (!popoverEl || !triggerEl) return () => undefined;
  if (typeof window !== 'undefined' && window.CSS?.supports?.('position-area: bottom')) {
    return () => undefined;
  }

  const onBeforeToggle = (e: Event) => {
    const te = e as ToggleEvent;
    if (te.newState !== 'open') return;
    const rect = triggerEl.getBoundingClientRect();
    popoverEl.style.position = 'fixed';
    popoverEl.style.top = `${Math.round(rect.bottom + 6)}px`;
    if (alignEnd) {
      const rightOffset = Math.max(8, window.innerWidth - rect.right);
      popoverEl.style.left = 'auto';
      popoverEl.style.right = `${Math.round(rightOffset)}px`;
    } else {
      const leftOffset = Math.max(8, Math.min(window.innerWidth - 230, rect.left));
      popoverEl.style.right = 'auto';
      popoverEl.style.left = `${Math.round(leftOffset)}px`;
    }
  };

  popoverEl.addEventListener('beforetoggle', onBeforeToggle);
  return () => popoverEl.removeEventListener('beforetoggle', onBeforeToggle);
}

/** Computes CSS custom properties for brand-consistent native range sliders. */
export function sliderVars(value: number, min: number, max: number): CSSProperties {
  return {
    '--attr-min': String(min),
    '--attr-max': String(max),
    '--control-value': String(value),
  } as CSSProperties;
}

/** Formats seconds into MM:SS monospace timer. */
export function formatCountdown(sec?: number): string {
  if (sec === undefined || !Number.isFinite(sec)) return '--:--';
  const clamped = Math.max(0, Math.floor(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Formats bytes cleanly for GLB diagnostics. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
