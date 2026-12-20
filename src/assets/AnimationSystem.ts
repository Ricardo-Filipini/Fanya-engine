import * as THREE from 'three';
import type { AnimationState } from '../core/schemas';
import { driveProceduralBones } from './AnimationRetargeter';
import type { BuiltAsset } from './ProceduralBuilder';

interface AnimTrackState {
  lastState: AnimationState;
  stateTime: number;
  notifierFired: boolean;
}

/**
 * Drives smooth procedural kinematics for all engine rig presets (humanoid, mech, quadruped,
 * winged dragon, turbo car, motorcycle, tank, plane, galleon ship, starfighter),
 * cross-faded AnimationMixer playback for GLB rigs, and procedural T-pose-breaking fallback bones.
 */
export class AnimationSystem {
  private states = new WeakMap<BuiltAsset, AnimTrackState>();

  updateAssetAnimation(
    asset: BuiltAsset,
    state: AnimationState,
    speed: number,
    dt: number,
    time: number,
    bankAngle: number,
    hitFlash: number,
    onNotifier?: (notifier: string, clip: string) => void,
  ): void {
    const step = Math.min(0.05, Math.max(0, dt));
    let track = this.states.get(asset);
    if (!track) {
      track = { lastState: state, stateTime: 0, notifierFired: false };
      this.states.set(asset, track);
      if (asset.mixer && asset.clips) {
        this.crossFadeMixerClip(asset, state);
      }
    } else if (track.lastState !== state) {
      track.lastState = state;
      track.stateTime = 0;
      track.notifierFired = false;
      this.crossFadeMixerClip(asset, state);
    } else {
      track.stateTime += step;
    }

    const hasMixer = Boolean(asset.mixer && asset.clips);
    const hasClipForState = Boolean(
      asset.clips && (asset.clips[state] || (state === 'idle' && asset.clips.idle)),
    );

    // Fire combat hit window notifier reliably even on GLB clips
    if (
      (state === 'primary_attack' || state === 'heavy_attack' || state === 'ranged_shoot' || state === 'cast_spell') &&
      hasMixer &&
      !track.notifierFired &&
      track.stateTime >= 0.16
    ) {
      track.notifierFired = true;
      onNotifier?.('attackHitboxWindowOpened', state);
    }

    // Play imported GLB animation mixer if a clip matches current state
    if (asset.mixer && hasClipForState && state !== 'tpose') {
      asset.mixer.update(step);
    } else if (asset.hasSkeleton || asset.parts.custom_glb) {
      // Break T-pose cleanly using procedural fallback bones when GLB has skeleton but no matching clip
      const speedRatio = Math.min(1, Math.abs(speed) / 10);
      driveProceduralBones(asset.parts.custom_glb ?? asset.root, state, time, speedRatio);
    }

    // Spin glowing elemental aura
    if (asset.auraMesh) {
      asset.auraMesh.rotation.y = time * 1.15;
      const s = 0.96 + Math.sin(time * 3.1) * 0.055;
      asset.auraMesh.scale.set(s, 1, s);
    }

    // Hit flash tint pulse (uniform/property only — zero shader recompilation)
    if (hitFlash > 0.02) {
      asset.root.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
          if (obj.material.userData.fanyaBaseEmissive === undefined) {
            obj.material.userData.fanyaBaseEmissive = obj.material.emissiveIntensity;
          }
          const base = Number(obj.material.userData.fanyaBaseEmissive) || 0;
          obj.material.emissiveIntensity = Math.min(4.0, base + hitFlash * 2.4);
        }
      });
    } else if (hitFlash <= 0.02 && asset.root.userData._wasHitFlashing) {
      asset.root.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
          if (obj.material.userData.fanyaBaseEmissive !== undefined) {
            obj.material.emissiveIntensity = Number(obj.material.userData.fanyaBaseEmissive);
          }
        }
      });
    }
    asset.root.userData._wasHitFlashing = hitFlash > 0.02;

    if (asset.parts.custom_glb) {
      return;
    }

    switch (asset.rigPreset) {
      case 'humanoid_v1':
      case 'mech_v1':
        this.animateHumanoid(asset, state, speed, track, time, bankAngle, onNotifier);
        break;
      case 'quadruped_v1':
        this.animateQuadruped(asset, state, speed, track, time, onNotifier);
        break;
      case 'winged_v1':
        this.animateWinged(asset, state, speed, track, time, bankAngle, onNotifier);
        break;
      case 'vehicle_wheel_v1':
        this.animateCar(asset, speed, step, time, bankAngle);
        break;
      case 'ship_v1':
        this.animateShip(asset, state, speed, track, time, bankAngle);
        break;
      case 'spaceship_v1':
        this.animateSpaceship(asset, state, speed, track, time, bankAngle);
        break;
      default:
        break;
    }
  }

  private crossFadeMixerClip(asset: BuiltAsset, state: AnimationState): void {
    if (!asset.mixer || !asset.clips) return;
    if (state === 'tpose') {
      asset.mixer.stopAllAction();
      return;
    }

    const mappedName = asset.mappedAnimations?.[state];
    const next =
      asset.clips[state] ??
      (mappedName ? asset.clips[mappedName] : undefined) ??
      (state !== 'mounted_ride' && state !== 'vehicle_pilot' ? asset.clips.idle : undefined);

    if (!next) {
      for (const action of Object.values(asset.clips)) {
        action.fadeOut(0.12);
      }
      return;
    }

    for (const action of Object.values(asset.clips)) {
      if (action === next) {
        if (state === 'death' || state === 'primary_attack' || state === 'heavy_attack' || state === 'jump') {
          action.setLoop(state === 'death' ? THREE.LoopOnce : THREE.LoopRepeat, state === 'death' ? 1 : Infinity);
          action.clampWhenFinished = state === 'death';
        }
        action.reset().fadeIn(0.16).play();
      } else {
        action.fadeOut(0.16);
      }
    }
  }

  private animateHumanoid(
    asset: BuiltAsset,
    state: AnimationState,
    speed: number,
    track: AnimTrackState,
    time: number,
    bankAngle: number,
    onNotifier?: (notifier: string, clip: string) => void,
  ): void {
    const { pelvis, torso, head, arm_left: armL, arm_right: armR, leg_left: legL, leg_right: legR, cape } = asset.parts;
    const baseHip = asset.rigPreset === 'mech_v1' ? 1.05 : 0.88;

    // Neutral T-Pose for Studio inspection
    if (state === 'tpose') {
      if (pelvis) {
        pelvis.rotation.set(0, 0, 0);
        pelvis.position.y = baseHip;
      }
      if (torso) torso.rotation.set(0, 0, 0);
      if (head) head.rotation.set(0, 0, 0);
      if (legL) legL.rotation.set(0, 0, 0);
      if (legR) legR.rotation.set(0, 0, 0);
      if (armL) armL.rotation.set(0, 0, -Math.PI * 0.48);
      if (armR) armR.rotation.set(0, 0, Math.PI * 0.48);
      if (cape) cape.rotation.x = 0.08;
      return;
    }

    // Seated mount / vehicle pilot posture (NO walking cycle!)
    if (state === 'mounted_ride' || state === 'vehicle_pilot') {
      if (pelvis) {
        pelvis.position.y = baseHip - 0.12;
        pelvis.rotation.set(0, 0, bankAngle * 0.25);
      }
      if (torso) {
        torso.rotation.set(state === 'vehicle_pilot' ? 0.14 : 0.08, 0, 0);
      }
      if (head) head.rotation.set(-0.06, 0, 0);
      if (legL) legL.rotation.set(-1.18, 0.18, -0.22);
      if (legR) legR.rotation.set(-1.18, -0.18, 0.22);
      if (armL) {
        armL.rotation.set(-0.78, 0.12, -0.1);
      }
      if (armR) {
        armR.rotation.set(-0.78, -0.12, 0.1);
      }
      if (cape) cape.rotation.x = 0.35 + Math.sin(time * 5.2) * 0.12;
      return;
    }

    const moveFactor = Math.min(1, speed / 9.5);
    const freq = state === 'run' ? 12.0 : state === 'dodge_dash' ? 15.0 : 8.5;
    const stride =
      state === 'run' || state === 'dodge_dash'
        ? 0.85
        : state === 'walk'
          ? 0.55 * Math.max(0.35, moveFactor)
          : 0;

    if (cape) {
      cape.rotation.x = 0.14 + moveFactor * 0.42 + Math.sin(time * (4.2 + moveFactor * 6.5)) * (0.08 + moveFactor * 0.12);
    }

    if (state === 'death') {
      const f = Math.min(1, track.stateTime * 2.2);
      if (pelvis) {
        pelvis.rotation.x = f * 1.48;
        pelvis.position.y = baseHip * (1 - f * 0.72);
      }
      return;
    }

    if (pelvis) {
      pelvis.rotation.x =
        state === 'hit_react'
          ? -0.22 * Math.sin(Math.min(Math.PI, track.stateTime * 9))
          : state === 'dodge_dash'
            ? 0.32
            : 0;
      pelvis.rotation.z = bankAngle * 0.35;
      const bob =
        state === 'jump'
          ? 0.22
          : stride > 0
            ? Math.abs(Math.sin(time * freq)) * 0.08
            : Math.sin(time * 2.1) * 0.025;
      pelvis.position.y = baseHip + bob;
    }

    if (torso) {
      torso.rotation.x =
        state === 'run'
          ? 0.18
          : state === 'dodge_dash'
            ? 0.36
            : state === 'fly'
              ? 0.36
              : state === 'cast_spell'
                ? -0.06
                : 0;
      torso.rotation.y = stride > 0 ? Math.sin(time * freq) * 0.1 : Math.sin(time * 1.4) * 0.03;
    }
    if (head) {
      head.rotation.y = Math.sin(time * 0.9) * 0.06;
      head.rotation.x = state === 'hit_react' ? -0.25 : 0;
    }

    if (legL && legR) {
      const swing = Math.sin(time * freq) * stride;
      if (state === 'fly' || state === 'jump') {
        legL.rotation.set(0.25, 0, 0);
        legR.rotation.set(0.55, 0, 0);
      } else {
        legL.rotation.set(swing, 0, 0);
        legR.rotation.set(-swing, 0, 0);
      }
    }

    if (state === 'primary_attack' || state === 'heavy_attack') {
      const heavy = state === 'heavy_attack';
      const t = track.stateTime;
      const windup = heavy ? 0.22 : 0.14;
      const arc =
        t < windup
          ? -(heavy ? 1.85 : 1.45) * (t / windup)
          : t < windup + 0.2
            ? -(heavy ? 1.85 : 1.45) + (heavy ? 3.55 : 2.85) * ((t - windup) / 0.2)
            : (heavy ? 1.7 : 1.4) * Math.max(0, 1 - (t - windup - 0.2) / 0.28);
      if (armR) {
        armR.rotation.x = arc;
        armR.rotation.z = -0.35 + Math.sin(t * (heavy ? 8 : 10)) * 0.25;
      }
      if (armL && heavy) {
        armL.rotation.x = arc * 0.85;
        armL.rotation.z = 0.28;
      }
      if (torso) {
        torso.rotation.y = t < windup ? -0.45 : (heavy ? 0.65 : 0.48) * Math.max(0, 1 - (t - windup) / 0.44);
      }
      if (!track.notifierFired && t >= windup + 0.02) {
        track.notifierFired = true;
        onNotifier?.('attackHitboxWindowOpened', state);
      }
      return;
    }

    if (state === 'ranged_shoot') {
      if (armL) armL.rotation.set(-1.35, 0.25, -0.05);
      if (armR) armR.rotation.set(-1.28, -0.25, 0.1);
      if (torso) torso.rotation.y = -0.22;
      if (!track.notifierFired && track.stateTime >= 0.15) {
        track.notifierFired = true;
        onNotifier?.('attackHitboxWindowOpened', state);
      }
      return;
    }

    if (state === 'cast_spell') {
      const pulse = Math.sin(time * 9) * 0.12;
      if (armL) armL.rotation.set(-1.45 + pulse, 0.18, -0.22);
      if (armR) armR.rotation.set(-1.45 - pulse, -0.18, 0.22);
      if (!track.notifierFired && track.stateTime >= 0.18) {
        track.notifierFired = true;
        onNotifier?.('attackHitboxWindowOpened', state);
      }
      return;
    }

    if (armL && armR) {
      const swing = Math.sin(time * freq) * stride * 0.78;
      armL.rotation.set(state === 'fly' || state === 'jump' ? -0.45 : swing, 0, -0.06);
      armR.rotation.set(
        state === 'fly' || state === 'jump' ? -0.45 : -swing - 0.1,
        0,
        0.08 + Math.sin(time * 2.1) * 0.03,
      );
    }
  }

  private animateQuadruped(
    asset: BuiltAsset,
    state: AnimationState,
    speed: number,
    track: AnimTrackState,
    time: number,
    onNotifier?: (notifier: string, clip: string) => void,
  ): void {
    const { body, neck, head, tail, leg_fl: fl, leg_fr: fr, leg_rl: rl, leg_rr: rr } = asset.parts;
    const moving = state === 'walk' || state === 'run' || state === 'gallop' || state === 'dodge_dash';
    const freq = state === 'gallop' || state === 'run' || state === 'dodge_dash' ? 12.5 : moving ? 7.2 : 2.1;
    const amp =
      state === 'gallop' || state === 'run' || state === 'dodge_dash'
        ? 0.68
        : moving
          ? 0.42 * Math.max(0.4, Math.min(1, speed / 12))
          : 0;

    if (body) {
      if (state === 'primary_attack' || state === 'heavy_attack') {
        const rear = Math.sin(Math.min(Math.PI, track.stateTime * 6.5));
        body.rotation.x = -0.42 * rear;
        if (!track.notifierFired && track.stateTime > 0.18) {
          track.notifierFired = true;
          onNotifier?.('attackHitboxWindowOpened', state);
        }
      } else {
        body.rotation.x = moving ? Math.cos(time * freq) * 0.085 : 0;
      }
    }
    if (neck) neck.rotation.x = Math.sin(time * freq * 0.5) * 0.07;
    if (head) head.rotation.x = Math.cos(time * freq * 0.5) * 0.05;
    if (tail) tail.rotation.y = Math.sin(time * (moving ? 9 : 2.8)) * 0.34;

    if (fl && fr && rl && rr) {
      if (state === 'gallop' || state === 'run' || state === 'dodge_dash') {
        const phase = time * freq;
        fl.rotation.x = Math.sin(phase) * amp;
        fr.rotation.x = Math.sin(phase + 0.35) * amp;
        rl.rotation.x = -Math.sin(phase + 0.5) * amp;
        rr.rotation.x = -Math.sin(phase + 0.85) * amp;
      } else {
        const phase = time * freq;
        fl.rotation.x = Math.sin(phase) * amp;
        rr.rotation.x = Math.sin(phase) * amp;
        fr.rotation.x = -Math.sin(phase) * amp;
        rl.rotation.x = -Math.sin(phase) * amp;
      }
    }
  }

  private animateWinged(
    asset: BuiltAsset,
    state: AnimationState,
    speed: number,
    track: AnimTrackState,
    time: number,
    bankAngle: number,
    onNotifier?: (notifier: string, clip: string) => void,
  ): void {
    const { body, wing_left: wl, wing_right: wr, neck, tail_0: t0, tail_1: t1, tail_2: t2 } = asset.parts;
    const isFlying = state === 'fly' || state === 'jump' || speed > 5.0;
    const flapFreq = isFlying ? 4.4 : 1.7;
    const flapAmp = isFlying ? 0.62 : 0.22;
    const flap = Math.sin(time * flapFreq) * flapAmp;

    if (wl && wr) {
      wl.rotation.z = flap + (isFlying ? 0.12 : 0.32);
      wr.rotation.z = -flap - (isFlying ? 0.12 : 0.32);
    }
    if (body) {
      body.position.y = 1.55 + (isFlying ? Math.sin(time * flapFreq - 0.8) * 0.26 : Math.sin(time * 1.8) * 0.05);
      body.rotation.z = bankAngle * 0.65;
    }
    if (neck) {
      const attacking = state === 'primary_attack' || state === 'heavy_attack' || state === 'cast_spell';
      neck.rotation.x = attacking
        ? Math.sin(Math.min(Math.PI, track.stateTime * 7)) * 0.45
        : Math.sin(time * 2.2) * 0.06;
      if (attacking && !track.notifierFired && track.stateTime > 0.18) {
        track.notifierFired = true;
        onNotifier?.('attackHitboxWindowOpened', state);
      }
    }
    if (t0) t0.rotation.y = Math.sin(time * 3.1) * 0.16;
    if (t1) t1.rotation.y = Math.sin(time * 3.1 - 0.7) * 0.22;
    if (t2) t2.rotation.y = Math.sin(time * 3.1 - 1.4) * 0.28;
  }

  private animateCar(asset: BuiltAsset, speed: number, dt: number, time: number, bankAngle: number): void {
    const {
      chassis,
      wheel_fl: fl,
      wheel_fr: fr,
      wheel_rl: rl,
      wheel_rr: rr,
      wheel_f: wf,
      wheel_r: wr,
      thruster_left: tl,
      thruster_right: tr,
    } = asset.parts;
    const spinDelta = (speed / 0.38) * dt;
    for (const w of [fl, fr, rl, rr, wf, wr]) {
      if (w) w.rotation.x += spinDelta;
    }
    for (const w of [fl, fr, wf]) {
      if (w) w.rotation.y = bankAngle * 0.45;
    }
    if (chassis) {
      chassis.rotation.z = bankAngle * (wf ? 0.42 : 0.12);
      chassis.position.y = (chassis.userData.baseY ?? 0.38) + (speed > 2 ? Math.sin(time * 22) * 0.015 : 0);
    }
    const boostScale = 0.6 + Math.min(1.6, Math.abs(speed) / 22) + Math.sin(time * 28) * 0.12;
    for (const flame of [tl, tr]) {
      if (flame) flame.scale.set(1, 1, boostScale);
    }
  }

  private animateShip(
    asset: BuiltAsset,
    state: AnimationState,
    speed: number,
    track: AnimTrackState,
    time: number,
    bankAngle: number,
  ): void {
    const { hull, sail_main: s1, sail_fore: s2 } = asset.parts;
    if (hull) {
      const recoil =
        state === 'primary_attack' || state === 'ranged_shoot'
          ? Math.sin(Math.min(Math.PI, track.stateTime * 10)) * 0.09
          : 0;
      hull.rotation.z = Math.sin(time * 1.3) * 0.045 + bankAngle * 0.22 + recoil;
      hull.rotation.x = Math.cos(time * 1.05) * 0.03;
    }
    const billow = 0.92 + Math.min(0.28, speed / 45) + Math.sin(time * 2.2) * 0.06;
    if (s1) s1.scale.z = billow;
    if (s2) s2.scale.z = billow;
  }

  private animateSpaceship(
    asset: BuiltAsset,
    state: AnimationState,
    speed: number,
    track: AnimTrackState,
    time: number,
    bankAngle: number,
  ): void {
    const { body, thruster_left: tl, thruster_right: tr, propeller } = asset.parts;
    if (body) {
      const kick =
        state === 'primary_attack' || state === 'ranged_shoot'
          ? Math.sin(Math.min(Math.PI, track.stateTime * 16)) * 0.08
          : 0;
      body.position.y = 1.15 + Math.sin(time * 2.6) * 0.08;
      body.rotation.z = bankAngle * 0.72;
      body.rotation.x = kick;
    }
    if (propeller) {
      propeller.rotation.z += (14 + Math.abs(speed) * 1.2) * 0.016;
    }
    const flameLen = 0.55 + Math.min(1.85, Math.abs(speed) / 26) + Math.sin(time * 32) * 0.14;
    for (const flame of [tl, tr]) {
      if (flame) flame.scale.set(1, 1, flameLen);
    }
  }
}
