export interface InputStateSnapshot {
  moveX: number;
  moveZ: number;
  jump: boolean;
  boost: boolean;
  descend: boolean;
  attackHeld: boolean;
  cameraDeltaYaw: number;
  cameraDeltaPitch: number;
  wheelDelta: number;
}

export interface InputActionCallbacks {
  isGameplayActive?: () => boolean;
  onAttack?: () => void;
  onAbilitySlot?: (slotIndex: number) => void;
  onDashSpecial?: () => void;
  onMountToggle?: () => void;
  onPossessNext?: () => void;
  onCraft?: () => void;
  onObserverToggle?: () => void;
}

function isEditableOrInteractive(target: EventTarget | null): { editable: boolean; interactive: boolean } {
  if (!(target instanceof HTMLElement)) return { editable: false, interactive: false };
  const tag = target.tagName;
  const editable =
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable ||
    Boolean(target.closest('[contenteditable="true"], [contenteditable=""]'));
  const interactive = editable || tag === 'BUTTON' || tag === 'A' || Boolean(target.closest('button, a, [role="button"]'));
  return { editable, interactive };
}

/**
 * Unified keyboard, mouse orbit/zoom, and mobile virtual touch input manager.
 * Ignores keyboard shortcuts while typing inside form inputs or contenteditable regions.
 */
export class InputMap {
  private keys = new Set<string>();
  private touchMoveX = 0;
  private touchMoveZ = 0;
  private touchJump = false;
  private touchBoost = false;
  private touchAttack = false;
  private dragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private dragDist = 0;
  private pointerDown = false;
  private cameraDeltaYaw = 0;
  private cameraDeltaPitch = 0;
  private wheelDelta = 0;
  private attachedEl: HTMLElement | null = null;
  private callbacks: InputActionCallbacks;

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    const { editable, interactive } = isEditableOrInteractive(e.target);
    if (editable) return;
    if (typeof document !== 'undefined' && document.querySelector('dialog[open]')) return;
    const gameplayActive = this.callbacks.isGameplayActive ? this.callbacks.isGameplayActive() : true;
    const code = e.code;

    // Only prevent default navigation/focus keys during active gameplay on non-interactive elements
    if (
      gameplayActive &&
      !interactive &&
      (code === 'Space' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight' ||
        code === 'Tab')
    ) {
      e.preventDefault();
    }

    if (!gameplayActive) return;

    const firstPress = !this.keys.has(code);
    this.keys.add(code);
    if (!firstPress) return;

    switch (code) {
      case 'KeyF':
        this.callbacks.onAttack?.();
        break;
      case 'Digit1':
        this.callbacks.onAbilitySlot?.(0);
        break;
      case 'Digit2':
        this.callbacks.onAbilitySlot?.(1);
        break;
      case 'Digit3':
        this.callbacks.onAbilitySlot?.(2);
        break;
      case 'Digit4':
        this.callbacks.onAbilitySlot?.(3);
        break;
      case 'KeyQ':
        this.callbacks.onDashSpecial?.();
        break;
      case 'KeyE':
        this.callbacks.onMountToggle?.();
        break;
      case 'Tab':
        if (!interactive) this.callbacks.onPossessNext?.();
        break;
      case 'KeyC':
        this.callbacks.onCraft?.();
        break;
      case 'KeyV':
        this.callbacks.onObserverToggle?.();
        break;
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly handleBlur = (): void => {
    this.keys.clear();
    this.touchMoveX = 0;
    this.touchMoveZ = 0;
    this.touchJump = false;
    this.touchBoost = false;
    this.touchAttack = false;
    this.dragging = false;
    this.pointerDown = false;
  };

  private readonly handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.button !== 2) return;
    this.pointerDown = true;
    this.dragging = e.button === 2;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.dragDist = 0;
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (!this.pointerDown) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.dragDist += Math.hypot(dx, dy);
    if (this.dragDist > 4) {
      this.dragging = true;
    }
    this.cameraDeltaYaw -= dx * 0.0065;
    this.cameraDeltaPitch = Math.max(-0.5, Math.min(0.5, this.cameraDeltaPitch + dy * 0.0052));
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    if (e.button === 0 && !this.dragging && this.pointerDown) {
      this.callbacks.onAttack?.();
    }
    this.pointerDown = false;
    this.dragging = false;
    this.dragDist = 0;
  };

  private readonly handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.wheelDelta += Math.sign(e.deltaY) * Math.min(180, Math.abs(e.deltaY)) * 0.025;
  };

  private readonly handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  constructor(callbacks: InputActionCallbacks = {}) {
    this.callbacks = callbacks;
  }

  setCallbacks(callbacks: InputActionCallbacks): void {
    this.callbacks = callbacks;
  }

  attach(targetEl: HTMLElement): void {
    this.detach();
    this.attachedEl = targetEl;
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.handleKeyDown, { passive: false });
      window.addEventListener('keyup', this.handleKeyUp);
      window.addEventListener('blur', this.handleBlur);
    }
    targetEl.addEventListener('pointerdown', this.handlePointerDown);
    targetEl.addEventListener('pointermove', this.handlePointerMove);
    targetEl.addEventListener('pointerup', this.handlePointerUp);
    targetEl.addEventListener('pointercancel', this.handlePointerUp);
    targetEl.addEventListener('wheel', this.handleWheel, { passive: false });
    targetEl.addEventListener('contextmenu', this.handleContextMenu);
  }

  detach(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.handleKeyDown);
      window.removeEventListener('keyup', this.handleKeyUp);
      window.removeEventListener('blur', this.handleBlur);
    }
    if (this.attachedEl) {
      this.attachedEl.removeEventListener('pointerdown', this.handlePointerDown);
      this.attachedEl.removeEventListener('pointermove', this.handlePointerMove);
      this.attachedEl.removeEventListener('pointerup', this.handlePointerUp);
      this.attachedEl.removeEventListener('pointercancel', this.handlePointerUp);
      this.attachedEl.removeEventListener('wheel', this.handleWheel);
      this.attachedEl.removeEventListener('contextmenu', this.handleContextMenu);
      this.attachedEl = null;
    }
    this.keys.clear();
  }

  /** Mobile virtual joystick setter (-1..1). */
  setVirtualMove(x: number, z: number): void {
    this.touchMoveX = Math.max(-1, Math.min(1, Number.isFinite(x) ? x : 0));
    this.touchMoveZ = Math.max(-1, Math.min(1, Number.isFinite(z) ? z : 0));
  }

  setVirtualJump(active: boolean): void {
    this.touchJump = active;
  }

  setVirtualBoost(active: boolean): void {
    this.touchBoost = active;
  }

  setVirtualAttack(active: boolean): void {
    const trigger = active && !this.touchAttack;
    this.touchAttack = active;
    if (trigger) this.callbacks.onAttack?.();
  }

  /** Reads combined keyboard + touch state and drains frame-accumulated camera deltas. */
  consumeState(): InputStateSnapshot {
    let kx = 0;
    let kz = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) kz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) kz += 1;

    const moveX = Math.abs(this.touchMoveX) > 0.04 ? this.touchMoveX : kx;
    const moveZ = Math.abs(this.touchMoveZ) > 0.04 ? this.touchMoveZ : kz;
    const len = Math.hypot(moveX, moveZ);

    const state: InputStateSnapshot = {
      moveX: len > 1 ? moveX / len : moveX,
      moveZ: len > 1 ? moveZ / len : moveZ,
      jump: this.touchJump || this.keys.has('Space'),
      boost: this.touchBoost || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      descend: this.keys.has('ControlLeft') || this.keys.has('ControlRight') || this.keys.has('KeyZ'),
      attackHeld: this.touchAttack || this.keys.has('KeyF'),
      cameraDeltaYaw: this.cameraDeltaYaw,
      cameraDeltaPitch: this.cameraDeltaPitch,
      wheelDelta: this.wheelDelta,
    };

    this.cameraDeltaYaw = 0;
    this.cameraDeltaPitch = 0;
    this.wheelDelta = 0;
    return state;
  }

  isKeyHeld(code: string): boolean {
    return this.keys.has(code);
  }
}
