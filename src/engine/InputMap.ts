import type { InputDeviceMode, InputPreference } from '../core/SignalBus';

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
  rawRightX: number;
  rawRightY: number;
  ltValue: number;
  rtValue: number;
}

export interface GamepadInfo {
  connected: boolean;
  name: string | null;
  count: number;
  pressedButtons: number[];
}

export interface InputDeviceInfo {
  active: InputDeviceMode;
  preference: InputPreference;
  gamepadName: string | null;
  gamepadCount: number;
}

export interface InputActionCallbacks {
  isGameplayActive?: () => boolean;
  isStudioActive?: () => boolean;
  onAttack?: () => void;
  onAbilitySlot?: (slotIndex: number) => void;
  onAbilityAimStart?: (slotIndex: number) => void;
  onAbilityAimRelease?: (slotIndex: number) => void;
  onAbilityAimCancel?: () => void;
  onDashSpecial?: () => void;
  onMountToggle?: () => void;
  onPossessNext?: () => void;
  onCraft?: () => void;
  onObserverToggle?: () => void;
  onCameraReset?: () => void;
  onMenuToggle?: () => void;
  onToggleAiBar?: () => void;
  onToggleTelemetry?: () => void;
  onInputDeviceChange?: (info: InputDeviceInfo) => void;
}

interface HapticActuatorLike {
  playEffect?: (type: string, params: Record<string, number>) => Promise<unknown>;
}

const STICK_DEADZONE = 0.16;
const DETECT_STICK_THRESHOLD = 0.22;
const TRIGGER_BUTTON_THRESHOLD = 0.35;
const LT_BOOST_THRESHOLD = 0.25;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Number.isFinite(v) ? v : 0));
}

function applyRadialDeadzone(rawX: number, rawY: number, deadzone = STICK_DEADZONE): [number, number] {
  const mag = Math.hypot(rawX, rawY);
  if (mag <= deadzone) return [0, 0];
  const scaled = Math.min(1, (mag - deadzone) / (1 - deadzone));
  const curved = scaled * (0.65 + 0.35 * scaled);
  return [(rawX / mag) * curved, (rawY / mag) * curved];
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

function queryConnectedGamepad(): { gp: Gamepad | null; count: number } {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
    return { gp: null, count: 0 };
  }
  try {
    const pads = Array.from(navigator.getGamepads()).filter((p): p is Gamepad => p !== null && p.connected);
    if (pads.length === 0) return { gp: null, count: 0 };
    const standard = pads.find((p) => p.mapping === 'standard');
    return { gp: standard ?? pads[0], count: pads.length };
  } catch {
    return { gp: null, count: 0 };
  }
}

function detectBootDevice(): InputDeviceMode {
  if (queryConnectedGamepad().gp) return 'gamepad';
  if (typeof window !== 'undefined') {
    const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    const touchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0;
    if (coarse || touchPoints > 0) return 'touch';
  }
  return 'keyboard';
}

/**
 * Unified adaptive input manager supporting Keyboard/Mouse, Gamepad/Anbernic/Steam Deck,
 * and Mobile Touch with smart auto-detection, deadzone response curves, and haptic rumble.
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

  private preference: InputPreference = 'auto';
  private detectedDevice: InputDeviceMode;
  private rumbleEnabled = true;
  private prevButtons: boolean[] = [];
  private pressedButtons: number[] = [];
  private lastEmittedKey = '';
  private lastGamepadName: string | null = null;
  private lastGamepadCount = 0;
  private lastPinchDist: number | null = null;
  private isPinching = false;
  private aimActiveSlot: number | null = null;
  private aimPressedAt = 0;

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    const { editable, interactive } = isEditableOrInteractive(e.target);
    if (editable) return;
    this.noteDeviceActivity('keyboard');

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

    if (code === 'Escape' && this.aimActiveSlot !== null) {
      e.preventDefault();
      this.aimActiveSlot = null;
      this.callbacks.onAbilityAimCancel?.();
      return;
    }

    switch (code) {
      case 'KeyF':
        this.callbacks.onAttack?.();
        break;
      case 'Digit1':
      case 'Digit2':
      case 'Digit3':
      case 'Digit4': {
        const slotIdx = Number(code.charAt(5)) - 1;
        if (this.callbacks.onAbilityAimStart || this.callbacks.onAbilityAimRelease) {
          this.aimActiveSlot = slotIdx;
          this.aimPressedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
          this.callbacks.onAbilityAimStart?.(slotIdx);
        } else {
          this.callbacks.onAbilitySlot?.(slotIdx);
        }
        break;
      }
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
      case 'KeyR':
        this.callbacks.onCameraReset?.();
        break;
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    const code = e.code;
    this.keys.delete(code);
    if (code === 'Digit1' || code === 'Digit2' || code === 'Digit3' || code === 'Digit4') {
      const slotIdx = Number(code.charAt(5)) - 1;
      if (this.aimActiveSlot === slotIdx) {
        this.aimActiveSlot = null;
        if (this.callbacks.onAbilityAimRelease) {
          this.callbacks.onAbilityAimRelease(slotIdx);
        } else {
          // Quick tap fallback if only onAbilitySlot is wired
          const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - this.aimPressedAt;
          if (elapsed < 350) this.callbacks.onAbilitySlot?.(slotIdx);
        }
      }
    }
  };

  private readonly handleBlur = (): void => {
    this.keys.clear();
    this.resetTransientStates();
  };

  private readonly handleTouchStart = (e: TouchEvent): void => {
    this.noteDeviceActivity('touch');
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      this.lastPinchDist = Math.hypot(dx, dy);
      this.isPinching = true;
      this.pointerDown = false;
      this.dragging = false;
    }
  };

  private readonly handleTouchMove = (e: TouchEvent): void => {
    if (e.touches.length === 2) {
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (this.lastPinchDist !== null) {
        const delta = this.lastPinchDist - dist;
        // Pinch out (dist grows) -> negative wheelDelta -> zoom in
        this.wheelDelta += clamp(delta * 0.045, -3.5, 3.5);
      }
      this.lastPinchDist = dist;
      this.isPinching = true;
    }
  };

  private readonly handleTouchEnd = (e: TouchEvent): void => {
    if (e.touches.length < 2) {
      this.lastPinchDist = null;
      this.isPinching = false;
    }
  };

  private readonly handleGlobalPointerDetect = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      this.noteDeviceActivity('touch');
    } else if (e.pointerType === 'mouse') {
      this.noteDeviceActivity('keyboard');
    }
  };

  private readonly handleGamepadConnected = (): void => {
    const { gp, count } = queryConnectedGamepad();
    this.lastGamepadName = gp?.id ?? null;
    this.lastGamepadCount = count;
    if (gp) this.detectedDevice = 'gamepad';
    this.emitDeviceChangeIfNeeded();
  };

  private readonly handleGamepadDisconnected = (): void => {
    this.prevButtons = [];
    this.pressedButtons = [];
    const { gp, count } = queryConnectedGamepad();
    this.lastGamepadName = gp?.id ?? null;
    this.lastGamepadCount = count;
    if (!gp && this.detectedDevice === 'gamepad') {
      this.detectedDevice = detectBootDevice();
    }
    this.emitDeviceChangeIfNeeded();
  };

  private readonly handlePointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      this.noteDeviceActivity('touch');
      if (this.isPinching) return;
    } else if (e.pointerType === 'mouse') {
      this.noteDeviceActivity('keyboard');
    }
    if (e.button !== 0 && e.button !== 2) return;
    this.pointerDown = true;
    this.dragging = e.button === 2;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.dragDist = 0;
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (!this.pointerDown || this.isPinching) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.dragDist += Math.hypot(dx, dy);
    if (this.dragDist > 4) {
      this.dragging = true;
    }
    this.cameraDeltaYaw -= dx * 0.0065;
    this.cameraDeltaPitch = clamp(this.cameraDeltaPitch + dy * 0.0052, -0.5, 0.5);
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    const gameplayActive = this.callbacks.isGameplayActive ? this.callbacks.isGameplayActive() : true;
    if (gameplayActive && e.button === 0 && !this.dragging && this.pointerDown) {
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
    this.detectedDevice = detectBootDevice();
    const { gp, count } = queryConnectedGamepad();
    this.lastGamepadName = gp?.id ?? null;
    this.lastGamepadCount = count;
  }

  private resetTransientStates(): void {
    this.touchMoveX = 0;
    this.touchMoveZ = 0;
    this.touchJump = false;
    this.touchBoost = false;
    this.touchAttack = false;
    this.dragging = false;
    this.pointerDown = false;
    this.lastPinchDist = null;
    this.isPinching = false;
    this.aimActiveSlot = null;
    this.prevButtons = [];
    this.pressedButtons = [];
  }

  private noteDeviceActivity(device: InputDeviceMode): void {
    if (this.detectedDevice !== device) {
      this.detectedDevice = device;
      this.emitDeviceChangeIfNeeded();
    }
  }

  private emitDeviceChangeIfNeeded(): void {
    const active = this.getActiveDevice();
    const key = `${active}|${this.preference}|${this.lastGamepadName ?? ''}|${this.lastGamepadCount}`;
    if (key === this.lastEmittedKey) return;
    this.lastEmittedKey = key;
    this.callbacks.onInputDeviceChange?.({
      active,
      preference: this.preference,
      gamepadName: this.lastGamepadName,
      gamepadCount: this.lastGamepadCount,
    });
  }

  setCallbacks(callbacks: InputActionCallbacks): void {
    this.callbacks = callbacks;
    this.emitDeviceChangeIfNeeded();
  }

  setPreference(pref: InputPreference): void {
    this.preference = pref;
    this.emitDeviceChangeIfNeeded();
  }

  getPreference(): InputPreference {
    return this.preference;
  }

  getActiveDevice(): InputDeviceMode {
    return this.preference === 'auto' ? this.detectedDevice : this.preference;
  }

  setRumbleEnabled(enabled: boolean): void {
    this.rumbleEnabled = enabled;
  }

  isRumbleEnabled(): boolean {
    return this.rumbleEnabled;
  }

  getGamepadInfo(): GamepadInfo {
    const { gp, count } = queryConnectedGamepad();
    return {
      connected: gp !== null,
      name: gp?.id ?? null,
      count,
      pressedButtons: [...this.pressedButtons],
    };
  }

  /** Safely triggers dual-rumble haptic feedback when a supported gamepad is connected. */
  rumble(intensity = 0.5, durationMs = 100): void {
    if (!this.rumbleEnabled) return;
    const { gp } = queryConnectedGamepad();
    if (!gp) return;
    const actuator = (gp as { vibrationActuator?: HapticActuatorLike }).vibrationActuator;
    const play = actuator?.playEffect;
    if (typeof play !== 'function') return;
    try {
      const strong = clamp(intensity, 0, 1);
      const duration = Math.max(20, Math.min(800, Math.round(durationMs)));
      const res = play.call(actuator, 'dual-rumble', {
        startDelay: 0,
        duration,
        weakMagnitude: strong * 0.7,
        strongMagnitude: strong,
      });
      if (res && typeof res.catch === 'function') {
        res.catch(() => {});
      }
    } catch {
      // Ignore browsers/controllers that expose vibrationActuator without support
    }
  }

  attach(targetEl: HTMLElement): void {
    this.detach();
    this.attachedEl = targetEl;
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.handleKeyDown, { passive: false });
      window.addEventListener('keyup', this.handleKeyUp);
      window.addEventListener('blur', this.handleBlur);
      window.addEventListener('pointerdown', this.handleGlobalPointerDetect, { passive: true });
      window.addEventListener('gamepadconnected', this.handleGamepadConnected);
      window.addEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
    }
    targetEl.addEventListener('pointerdown', this.handlePointerDown);
    targetEl.addEventListener('pointermove', this.handlePointerMove);
    targetEl.addEventListener('pointerup', this.handlePointerUp);
    targetEl.addEventListener('pointercancel', this.handlePointerUp);
    targetEl.addEventListener('touchstart', this.handleTouchStart, { passive: true });
    targetEl.addEventListener('touchmove', this.handleTouchMove, { passive: false });
    targetEl.addEventListener('touchend', this.handleTouchEnd, { passive: true });
    targetEl.addEventListener('touchcancel', this.handleTouchEnd, { passive: true });
    targetEl.addEventListener('wheel', this.handleWheel, { passive: false });
    targetEl.addEventListener('contextmenu', this.handleContextMenu);
  }

  detach(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.handleKeyDown);
      window.removeEventListener('keyup', this.handleKeyUp);
      window.removeEventListener('blur', this.handleBlur);
      window.removeEventListener('pointerdown', this.handleGlobalPointerDetect);
      window.removeEventListener('gamepadconnected', this.handleGamepadConnected);
      window.removeEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
    }
    if (this.attachedEl) {
      this.attachedEl.removeEventListener('pointerdown', this.handlePointerDown);
      this.attachedEl.removeEventListener('pointermove', this.handlePointerMove);
      this.attachedEl.removeEventListener('pointerup', this.handlePointerUp);
      this.attachedEl.removeEventListener('pointercancel', this.handlePointerUp);
      this.attachedEl.removeEventListener('touchstart', this.handleTouchStart);
      this.attachedEl.removeEventListener('touchmove', this.handleTouchMove);
      this.attachedEl.removeEventListener('touchend', this.handleTouchEnd);
      this.attachedEl.removeEventListener('touchcancel', this.handleTouchEnd);
      this.attachedEl.removeEventListener('wheel', this.handleWheel);
      this.attachedEl.removeEventListener('contextmenu', this.handleContextMenu);
      this.attachedEl = null;
    }
    this.keys.clear();
    this.resetTransientStates();
  }

  consumeWheelDelta(): number {
    const out = this.wheelDelta;
    this.wheelDelta = 0;
    return out;
  }

  isAimingAbility(): boolean {
    return this.aimActiveSlot !== null;
  }

  clearAbilityAim(): void {
    this.aimActiveSlot = null;
  }

  /** Mobile virtual joystick setter (-1..1). */
  setVirtualMove(x: number, z: number): void {
    if (Math.hypot(x, z) > 0.08) this.noteDeviceActivity('touch');
    this.touchMoveX = clamp(x, -1, 1);
    this.touchMoveZ = clamp(z, -1, 1);
  }

  setVirtualJump(active: boolean): void {
    if (active) this.noteDeviceActivity('touch');
    this.touchJump = active;
  }

  setVirtualBoost(active: boolean): void {
    if (active) this.noteDeviceActivity('touch');
    this.touchBoost = active;
  }

  setVirtualAttack(active: boolean): void {
    if (active) this.noteDeviceActivity('touch');
    const trigger = active && !this.touchAttack;
    this.touchAttack = active;
    if (trigger) this.callbacks.onAttack?.();
  }

  /**
   * Reads combined keyboard, touch, and gamepad state and drains frame-accumulated camera deltas.
   */
  consumeState(dt = 1 / 60): InputStateSnapshot {
    const stepDt = clamp(dt, 0, 0.1);
    let kx = 0;
    let kz = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) kz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) kz += 1;

    // Poll Gamepad / Anbernic / Steam Deck
    let gpMoveX = 0;
    let gpMoveZ = 0;
    let gpRightX = 0;
    let gpRightY = 0;
    let gpJump = false;
    let gpBoost = false;
    let gpDescend = false;
    let gpAttackHeld = false;
    let gpCamDeltaYaw = 0;
    let gpCamDeltaPitch = 0;
    let ltValue = 0;
    let rtValue = 0;

    const { gp, count } = queryConnectedGamepad();
    const gpName = gp?.id ?? null;
    if (gpName !== this.lastGamepadName || count !== this.lastGamepadCount) {
      this.lastGamepadName = gpName;
      this.lastGamepadCount = count;
      this.emitDeviceChangeIfNeeded();
    }

    if (gp) {
      const rawLX = gp.axes[0] ?? 0;
      const rawLY = gp.axes[1] ?? 0;
      [gpMoveX, gpMoveZ] = applyRadialDeadzone(rawLX, rawLY);

      const rawRX = gp.axes[2] ?? 0;
      const useAxis5 =
        gp.mapping !== 'standard' &&
        gp.axes.length >= 6 &&
        Math.abs(gp.axes[3] ?? 0) < 0.05 &&
        Math.abs(gp.axes[5] ?? 0) > 0.05;
      const rawRY = useAxis5 ? (gp.axes[5] ?? 0) : (gp.axes[3] ?? 0);
      [gpRightX, gpRightY] = applyRadialDeadzone(rawRX, rawRY);

      const curButtons: boolean[] = [];
      const curPressed: number[] = [];
      for (let i = 0; i < gp.buttons.length; i++) {
        const b = gp.buttons[i];
        const pressed = Boolean(b && (b.pressed || b.value > TRIGGER_BUTTON_THRESHOLD));
        curButtons.push(pressed);
        if (pressed) curPressed.push(i);
      }
      this.pressedButtons = curPressed;

      ltValue = clamp(gp.buttons[6]?.value ?? (curButtons[6] ? 1 : 0), 0, 1);
      rtValue = clamp(gp.buttons[7]?.value ?? (curButtons[7] ? 1 : 0), 0, 1);

      const anyActivity =
        curPressed.length > 0 ||
        ltValue > LT_BOOST_THRESHOLD ||
        Math.hypot(rawLX, rawLY) > DETECT_STICK_THRESHOLD ||
        Math.hypot(rawRX, rawRY) > DETECT_STICK_THRESHOLD;
      if (anyActivity) {
        this.noteDeviceActivity('gamepad');
      }

      const dialogOpen = typeof document !== 'undefined' && Boolean(document.querySelector('dialog[open]'));
      const gameplayActive = this.callbacks.isGameplayActive ? this.callbacks.isGameplayActive() : true;
      const studioActive = this.callbacks.isStudioActive ? this.callbacks.isStudioActive() : false;

      const justPressed = (idx: number): boolean => Boolean(curButtons[idx] && !this.prevButtons[idx]);

      if (!dialogOpen) {
        if (justPressed(9)) {
          this.callbacks.onMenuToggle?.();
        }
        if (gameplayActive || studioActive) {
          if (justPressed(12)) this.callbacks.onToggleAiBar?.();
          if (justPressed(14)) this.callbacks.onToggleTelemetry?.();
        }
        if (gameplayActive) {
          gpJump = Boolean(curButtons[0]);
          gpDescend = Boolean(curButtons[1]);
          gpBoost = ltValue > LT_BOOST_THRESHOLD;
          gpAttackHeld = Boolean(curButtons[2]) || rtValue > TRIGGER_BUTTON_THRESHOLD;

          if (justPressed(1)) this.callbacks.onDashSpecial?.();
          if (justPressed(2) || justPressed(7)) this.callbacks.onAttack?.();
          if (justPressed(3)) this.callbacks.onMountToggle?.();
          if (justPressed(4)) this.callbacks.onAbilitySlot?.(1);
          if (justPressed(5)) this.callbacks.onAbilitySlot?.(2);
          if (justPressed(8)) this.callbacks.onPossessNext?.();
          if (justPressed(11)) this.callbacks.onCameraReset?.();
          if (justPressed(13)) this.callbacks.onCraft?.();
          if (justPressed(15)) this.callbacks.onObserverToggle?.();

          gpCamDeltaYaw = -gpRightX * 2.4 * stepDt;
          gpCamDeltaPitch = gpRightY * 1.7 * stepDt;
        }
      }

      this.prevButtons = curButtons;
    } else if (this.prevButtons.length > 0 || this.pressedButtons.length > 0) {
      this.prevButtons = [];
      this.pressedButtons = [];
    }

    const moveX =
      Math.abs(gpMoveX) > 0.04
        ? gpMoveX
        : Math.abs(this.touchMoveX) > 0.04
          ? this.touchMoveX
          : kx;
    const moveZ =
      Math.abs(gpMoveZ) > 0.04
        ? gpMoveZ
        : Math.abs(this.touchMoveZ) > 0.04
          ? this.touchMoveZ
          : kz;
    const len = Math.hypot(moveX, moveZ);

    const state: InputStateSnapshot = {
      moveX: len > 1 ? moveX / len : moveX,
      moveZ: len > 1 ? moveZ / len : moveZ,
      jump: gpJump || this.touchJump || this.keys.has('Space'),
      boost: gpBoost || this.touchBoost || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      descend: gpDescend || this.keys.has('ControlLeft') || this.keys.has('ControlRight') || this.keys.has('KeyZ'),
      attackHeld: gpAttackHeld || this.touchAttack || this.keys.has('KeyF'),
      cameraDeltaYaw: this.cameraDeltaYaw + gpCamDeltaYaw,
      cameraDeltaPitch: this.cameraDeltaPitch + gpCamDeltaPitch,
      wheelDelta: this.wheelDelta,
      rawRightX: gpRightX,
      rawRightY: gpRightY,
      ltValue,
      rtValue,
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
