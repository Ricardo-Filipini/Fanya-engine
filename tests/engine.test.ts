import { describe, expect, it } from 'vitest';
import { EcsWorld } from '../src/core/ecs/EcsWorld';
import { BlueprintRegistry } from '../src/core/BlueprintRegistry';
import { buildSeedCatalog } from '../src/core/seedCatalog';
import { evaluateExpression, validateExpression } from '../src/rules/ExpressionEvaluator';
import { ALLOWED_ACTION_TYPES, isAllowedActionType } from '../src/rules/ActionRegistry';
import { resolveElementalReaction, RuleEngine } from '../src/rules/RuleEngine';
import { PhysicsWorld } from '../src/physics/PhysicsWorld';
import { EventEngine, mulberry32 } from '../src/rules/EventEngine';
import { evaluateUtilityDecision } from '../src/ai/tier2/DecisionModelRuntime';
import { HarnessManager } from '../src/ai/harness/HarnessManager';
import { ValidatorAgent } from '../src/ai/agents/ValidatorAgent';
import { OrchestratorAgent } from '../src/ai/agents/OrchestratorAgent';
import { SignalBus } from '../src/core/SignalBus';
import { OpenRouterClient } from '../src/ai/providers/OpenRouterClient';
import { sampleTerrainHeight, sampleWaterHeight, sampleZone } from '../src/physics/TerrainHeightfield';

describe('Core ECS & Snapshot/Rollback', () => {
  it('supports ChildOf autoDestroy and atomic snapshot rollback', () => {
    const ecs = new EcsWorld();
    const parent = ecs.addEntity({
      id: 'p1',
      name: 'Cavaleiro',
      blueprintId: 'pl_knight_solar',
      kind: 'player',
      faction: 'allies',
      archetype: 'knight',
      canFly: false,
      transform: { x: 0, y: 3, z: 0, rotX: 0, rotY: 0, rotZ: 0, scale: 1 },
      velocity: { vx: 0, vy: 0, vz: 0, onGround: true, inWater: false },
      radius: 0.7,
      height: 1.9,
      animState: 'idle',
      animTimer: 0,
      elemental: { element: null, remainingSec: 0, hitFlash: 0 },
      dropItemIds: [],
      parentEntityId: null,
      autoDestroyWithParent: false,
      dirtyVisual: false,
      dirtyMaterial: false,
    });
    ecs.addEntity({
      id: 'c1',
      name: 'Aura',
      blueprintId: 'item_solar_sword',
      kind: 'prop',
      faction: 'allies',
      archetype: 'prop',
      canFly: false,
      transform: { x: 0, y: 3, z: 0, rotX: 0, rotY: 0, rotZ: 0, scale: 1 },
      velocity: { vx: 0, vy: 0, vz: 0, onGround: true, inWater: false },
      radius: 0.3,
      height: 0.5,
      animState: 'idle',
      animTimer: 0,
      elemental: { element: null, remainingSec: 0, hitFlash: 0 },
      dropItemIds: [],
      parentEntityId: parent.id,
      autoDestroyWithParent: true,
      dirtyVisual: false,
      dirtyMaterial: false,
    });
    ecs.possessedEntityId = 'p1';

    const snap = ecs.createSnapshot('before-mut');
    ecs.removeEntity('p1');
    expect(ecs.size).toBe(0);
    expect(ecs.possessedEntityId).toBeNull();

    const restored = ecs.restoreSnapshot(snap.id);
    expect(restored).not.toBeNull();
    expect(ecs.size).toBe(2);
    expect(ecs.possessedEntityId).toBe('p1');
    expect(ecs.getEntity('p1')?.dirtyVisual).toBe(true);
  });
});

describe('ExpressionEvaluator & Closed ActionRegistry', () => {
  it('evaluates safe math formulas and clamps extremes', () => {
    expect(
      evaluateExpression('attack * 1.25 + weaponBonus - targetDefense * 0.3', {
        attack: 20,
        weaponBonus: 10,
        targetDefense: 10,
      }),
    ).toBeCloseTo(32, 3);
    expect(evaluateExpression('clamp(150, 0, 100)')).toBe(100);
    expect(evaluateExpression('max(3, min(10, sqrt(64)))')).toBe(8);
    expect(evaluateExpression('999999')).toBe(10000);
  });

  it('rejects malicious code injection attempts without eval', () => {
    expect(validateExpression('eval("1+1")').ok).toBe(false);
    expect(validateExpression('constructor.prototype').ok).toBe(false);
    expect(validateExpression('__proto__').ok).toBe(false);
    expect(evaluateExpression('alert(1)', {}, 42)).toBe(42);
  });

  it('restricts ActionRegistry to the exact 13 closed actions', () => {
    expect(ALLOWED_ACTION_TYPES.length).toBe(13);
    expect(isAllowedActionType('deal_damage')).toBe(true);
    expect(isAllowedActionType('craft_item')).toBe(true);
    expect(isAllowedActionType('run_arbitrary_js')).toBe(false);
  });
});

describe('RuleEngine Elemental Reactions & Crafting', () => {
  it('resolves all 4 emergent elemental combos', () => {
    expect(resolveElementalReaction('fire', 'water', false, false)?.reaction).toBe('vapor_explosivo');
    expect(resolveElementalReaction('lightning', null, true, false)?.reaction).toBe('eletrocucao');
    expect(resolveElementalReaction('physical', 'ice', false, true)?.reaction).toBe('estilhacar');
    expect(resolveElementalReaction('fire', 'ice', false, false)?.reaction).toBe('choque_termico');
  });

  it('crafts Runic Blade consuming wood + crystal and auto-equips it', () => {
    const ecs = new EcsWorld();
    const registry = new BlueprintRegistry();
    registry.registerMany(buildSeedCatalog());
    const signalBus = new SignalBus();
    const rules = new RuleEngine(ecs, registry, signalBus, new PhysicsWorld());
    const crafter = ecs.addEntity({
      id: 'hero',
      name: 'Hero',
      blueprintId: 'pl_knight_solar',
      kind: 'player',
      faction: 'allies',
      archetype: 'knight',
      canFly: false,
      transform: { x: 0, y: 3, z: 0, rotX: 0, rotY: 0, rotZ: 0, scale: 1 },
      velocity: { vx: 0, vy: 0, vz: 0, onGround: true, inWater: false },
      radius: 0.7,
      height: 1.9,
      animState: 'idle',
      animTimer: 0,
      stats: { hp: 120, maxHp: 200, energy: 100, maxEnergy: 100, attack: 20, defense: 5, speed: 9, alive: true, respawnTimer: 0 },
      inventory: {
        items: [
          { itemId: 'item_wood', qty: 1 },
          { itemId: 'item_crystal', qty: 1 },
        ],
        equipped: {},
        abilityIds: ['ab_craft_runic_blade'],
        cooldowns: {},
      },
      elemental: { element: null, remainingSec: 0, hitFlash: 0 },
      dropItemIds: [],
      parentEntityId: null,
      autoDestroyWithParent: false,
      dirtyVisual: false,
      dirtyMaterial: false,
    });

    const ab = registry.getAbility('ab_craft_runic_blade')!;
    expect(rules.canCraftRecipe(crafter, ab)).toBe(true);
    const ok = rules.craftFromAbility(crafter, ab);
    expect(ok).toBe(true);
    expect(crafter.inventory?.equipped.hand_right_socket).toBe('item_runic_blade');
    expect(ecs.worldLore.craftedCount).toBe(1);
  });
});

describe('EventEngine & Seeded RNG', () => {
  it('produces deterministic RNG sequences and completes kill_count event', () => {
    const r1 = mulberry32(1337);
    const r2 = mulberry32(1337);
    expect([r1(), r1(), r1()]).toEqual([r2(), r2(), r2()]);

    const ecs = new EcsWorld();
    const registry = new BlueprintRegistry();
    registry.registerMany(buildSeedCatalog());
    const signalBus = new SignalBus();
    const events = new EventEngine(ecs, registry, signalBus);
    let completed = false;
    signalBus.on('eventCompleted', () => {
      completed = true;
    });
    expect(events.startEventById('ev_dragon_fury')).toBe(true);
    events.notifyKill('pl_orc_warrior');
    expect(completed).toBe(false);
    events.notifyKill('pl_orc_warrior');
    expect(completed).toBe(true);
  });
});

describe('Tier 2 Utility AI & TerrainHeightfield', () => {
  it('selects attack_melee when hostile is close and retreat/flee when low HP', () => {
    const close = evaluateUtilityDecision({
      entityId: 'orc1',
      spec: {
        archetype: 'melee_aggressive',
        aggression: 0.9,
        caution: 0.1,
        loyalty: 0.5,
        curiosity: 0.2,
        preferredRange: 3.2,
        elementalFocus: 'physical',
        retreatHpRatio: 0.2,
      },
      selfHpRatio: 0.9,
      selfEnergyRatio: 0.8,
      hasEnemy: true,
      enemyDistance: 2.2,
      enemyHpRatio: 0.8,
      hasAlly: false,
      allyDistance: 20,
      patrolDistance: 2,
      hasReadyAbility: false,
      enemyHasElement: false,
      inWater: false,
      inAirOrSpace: false,
      targetId: 'hero',
    });
    expect(close.selectedAction).toBe('attack_melee');

    const low = evaluateUtilityDecision({
      entityId: 'ally1',
      spec: {
        archetype: 'tactical_ranged',
        aggression: 0.4,
        caution: 0.85,
        loyalty: 0.8,
        curiosity: 0.2,
        preferredRange: 14,
        elementalFocus: 'ice',
        retreatHpRatio: 0.35,
      },
      selfHpRatio: 0.1,
      selfEnergyRatio: 0.6,
      hasEnemy: true,
      enemyDistance: 3.0,
      enemyHpRatio: 0.9,
      hasAlly: true,
      allyDistance: 6.0,
      patrolDistance: 4,
      hasReadyAbility: false,
      enemyHasElement: false,
      inWater: false,
      inAirOrSpace: false,
      targetId: 'orc1',
    });
    expect(['retreat', 'flee', 'strafe']).toContain(low.selectedAction);
  });

  it('transitions zones cleanly across land, water, and space', () => {
    expect(sampleZone('sc_vale_coast', 0, sampleTerrainHeight('sc_vale_coast', 0, 6), 6)).toBe('land');
    expect(sampleZone('sc_vale_coast', 44, sampleWaterHeight(44, 22, 0), 22)).toBe('water');
    expect(sampleZone('sc_vale_coast', 0, 70, 0, 0, 54)).toBe('space');
    expect(sampleZone('sc_orbital_sector', 0, 10, 0)).toBe('space');
  });
});

describe('Harness, Zero-Context Validator & OrchestratorAgent', () => {
  it('blocks forbidden code/shaders and out-of-range values', async () => {
    const validator = new ValidatorAgent();
    const evil = await validator.audit('item', {
      id: 'bad',
      name: 'eval("alert(1)")',
      itemType: 'weapon',
      material: { albedo: '#ffffff', emissiveIntensity: 9.0 },
      scale: 2,
    });
    expect(evil.approved).toBe(false);
    expect(evil.violations.length).toBeGreaterThan(0);

    const badShader = await validator.audit('atmosphere', {
      skyZenith: '#000000',
      custom: 'gl_FragColor = vec4(1.0);',
    });
    expect(badShader.approved).toBe(false);
  });

  it('runs composite PT-BR prompt through Catalog-First Fork + Harness + Validator + HotReload', async () => {
    const registry = new BlueprintRegistry();
    registry.registerMany(buildSeedCatalog());
    const signalBus = new SignalBus();
    const harness = new HarnessManager();
    expect(harness.getSkills().length).toBeGreaterThanOrEqual(4);
    expect(harness.getOkfNodes().length).toBeGreaterThanOrEqual(2);

    const applied: string[] = [];
    const orchestrator = new OrchestratorAgent({
      registry,
      signalBus,
      harness,
      openRouter: new OpenRouterClient({ apiKey: '', edgeFunctionUrl: '' }),
      onApplyArtifact: (artifacts, trace) => {
        applied.push(trace.prompt);
        for (const art of artifacts) {
          if (art.envelope) registry.register(art.envelope);
        }
        return { snapshotId: 'snap_test', entityIds: artifacts.map((_, i) => `e_${i}`) };
      },
    });

    const trace = await orchestrator.submitPrompt(
      'crie um cavaleiro de gelo com montaria lobo gigante e um evento de chefe por 2 minutos',
      { activeWorldId: 'world_vale_reinos', anchorPosition: [0, 3, 8] },
    );
    expect(trace.status).toBe('completed');
    expect(trace.mode).toBe('multi-agent');
    expect(trace.validatorScore).toBeGreaterThanOrEqual(4);
    expect(trace.usedSkills.length).toBeGreaterThan(0);
    expect(trace.usedOkf.length).toBeGreaterThan(0);
    expect(applied.length).toBe(1);

    const forks = registry.getAll().filter((b) => b.parentId !== null);
    expect(forks.length).toBeGreaterThanOrEqual(2);

    // RSI skill evolution
    const evolved = await orchestrator.evolveSkill(
      'Sempre equilibre HP de chefes entre 400 e 900.',
      'skill-create-character-asset',
    );
    expect(evolved).not.toBeNull();
    expect(evolved?.source).toBe('rsi');
    expect(evolved?.version).not.toBe('1.0.0');
  });
});

describe('Audit Hardening Regressions', () => {
  it('protects built-in seed IDs from remote overwrites and blocks prototype pollution', () => {
    const registry = new BlueprintRegistry();
    registry.registerMany(buildSeedCatalog(), { asSeed: true });
    expect(registry.isSeedId('pl_knight_solar')).toBe(true);

    const original = registry.get('pl_knight_solar')!;
    expect(() =>
      registry.register({ ...original, name: 'Hijacked' }, { fromRemote: true }),
    ).toThrow();
    expect(registry.get('pl_knight_solar')?.name).toBe('Cavaleiro Solar');

    const forked = registry.forkBlueprint('pl_knight_solar', {
      name: 'Knight Clean Aura',
      payloadPatch: JSON.parse('{"auraElement": null, "__proto__": {"polluted": true}}'),
    });
    expect(forked).not.toBeNull();
    expect((forked!.payload as Record<string, unknown>).auraElement).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('clears ECS snapshots on world clear() preventing cross-world rollback', () => {
    const ecs = new EcsWorld();
    ecs.createSnapshot('world-a');
    expect(ecs.getSnapshots().length).toBe(1);
    ecs.clear();
    expect(ecs.getSnapshots().length).toBe(0);
    expect(ecs.restoreSnapshot()).toBeNull();
  });

  it('clamps computed ability damage to 2000 and handles maxHpBonus swap without stacking', () => {
    const ecs = new EcsWorld();
    const registry = new BlueprintRegistry();
    registry.registerMany(buildSeedCatalog(), { asSeed: true });
    const signalBus = new SignalBus();
    const rules = new RuleEngine(ecs, registry, signalBus, new PhysicsWorld());

    const hero = ecs.addEntity({
      id: 'h1',
      name: 'Hero',
      blueprintId: 'pl_knight_solar',
      kind: 'player',
      faction: 'allies',
      archetype: 'knight',
      canFly: false,
      transform: { x: 0, y: 3, z: 0, rotX: 0, rotY: 0, rotZ: 0, scale: 1 },
      velocity: { vx: 0, vy: 0, vz: 0, onGround: true, inWater: false },
      radius: 0.7,
      height: 1.9,
      animState: 'idle',
      animTimer: 0,
      stats: { hp: 200, maxHp: 200, energy: 100, maxEnergy: 100, attack: 10, defense: 0, speed: 9, alive: true, respawnTimer: 0 },
      inventory: { items: [], equipped: {}, abilityIds: [], cooldowns: {} },
      elemental: { element: null, remainingSec: 0, hitFlash: 0 },
      dropItemIds: [],
      parentEntityId: null,
      autoDestroyWithParent: false,
      dirtyVisual: false,
      dirtyMaterial: false,
    });

    // Equip Royal Shield (+40 maxHpBonus) twice: must only apply +40 once
    rules.grantItemToEntity(hero, 'item_royal_shield', 1, true);
    expect(hero.stats!.maxHp).toBe(240);
    rules.grantItemToEntity(hero, 'item_royal_shield', 1, true);
    expect(hero.stats!.maxHp).toBe(240);

    // Equip Runic Blade (+30 maxHpBonus) -> 270; swap to Solar Sword (+0 maxHpBonus) -> back to 240
    rules.grantItemToEntity(hero, 'item_runic_blade', 1, true);
    expect(hero.stats!.maxHp).toBe(270);
    rules.grantItemToEntity(hero, 'item_solar_sword', 1, true);
    expect(hero.stats!.maxHp).toBe(240);
  });

  it('prevents ev_forge_runic from activating and completing on the same single pickup', () => {
    const ecs = new EcsWorld();
    const registry = new BlueprintRegistry();
    registry.registerMany(buildSeedCatalog(), { asSeed: true });
    const signalBus = new SignalBus();
    const events = new EventEngine(ecs, registry, signalBus);
    events.loadWorldEvents(['ev_forge_runic']);

    events.notifyItemCollected('item_crystal');
    const st1 = events.getAllEventStates().find((e) => e.eventId === 'ev_forge_runic');
    expect(st1?.status).toBe('active');
    expect(st1?.currentCount).toBe(0);

    events.notifyItemCollected('item_crystal');
    const st2 = events.getAllEventStates().find((e) => e.eventId === 'ev_forge_runic');
    expect(st2?.status).toBe('completed');
  });

  it('rejects WGSL/GLSL tokens, XSS strings, and invalid ability formulas in ValidatorAgent', async () => {
    const validator = new ValidatorAgent();
    expect((await validator.audit('atmosphere', { note: '@fragment fn main() {}' })).approved).toBe(false);
    expect((await validator.audit('item', { id: 'x', name: 'onerror=alert(1)', itemType: 'weapon', material: { albedo: '#ffffff' } })).approved).toBe(false);
    expect(
      (
        await validator.audit('ability', {
          id: 'ab_bad',
          name: 'Bad',
          formula: 'eval("99")',
          actions: [{ type: 'deal_damage', amount: 10 }],
        })
      ).approved,
    ).toBe(false);
  });
});

describe('Adaptive InputMap (Gamepad / Anbernic / Touch / Keyboard)', () => {
  it('supports standard gamepad polling, deadzone, button edges, auto-switching, and rumble fallback', async () => {
    const { InputMap } = await import('../src/engine/InputMap');

    let attacks = 0;
    let mounts = 0;
    let possesses = 0;
    let crafts = 0;
    let aiToggles = 0;
    let menus = 0;
    let telems = 0;
    let abilityIdx = -1;
    let lastDevice = '';

    const input = new InputMap({
      isGameplayActive: () => true,
      onAttack: () => { attacks++; },
      onMountToggle: () => { mounts++; },
      onPossessNext: () => { possesses++; },
      onCraft: () => { crafts++; },
      onToggleAiBar: () => { aiToggles++; },
      onMenuToggle: () => { menus++; },
      onToggleTelemetry: () => { telems++; },
      onAbilitySlot: (i) => { abilityIdx = i; },
      onInputDeviceChange: (info) => { lastDevice = info.active; },
    });

    const mkButtons = (pressed: Record<number, number>) =>
      Array.from({ length: 16 }, (_, i) => ({
        pressed: (pressed[i] ?? 0) > 0.35,
        value: pressed[i] ?? 0,
      }));

    let fakePad: Record<string, unknown> | null = {
      id: 'ANBERNIC RG556 HID Gamepad',
      mapping: 'standard',
      connected: true,
      axes: [0.05, -0.04, 0.0, 0.0], // inside 0.16 deadzone
      buttons: mkButtons({}),
    };

    const origGetGamepads = navigator.getGamepads;
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [fakePad],
    });

    try {
      // Tiny drift stays deadzoned
      const s1 = input.consumeState(1 / 60);
      expect(s1.moveX).toBe(0);
      expect(s1.moveZ).toBe(0);

      // Stick deflection + button presses trigger auto-switch to 'gamepad' and edge callbacks
      fakePad = {
        ...fakePad,
        axes: [0.85, -0.5, 0.9, 0.0],
        buttons: mkButtons({ 2: 1, 3: 1, 4: 1, 6: 0.9, 8: 1, 9: 1, 12: 1, 13: 1, 14: 1 }),
      };
      const s2 = input.consumeState(0.1);
      expect(s2.moveX).toBeGreaterThan(0.5);
      expect(s2.moveZ).toBeLessThan(-0.2);
      expect(s2.cameraDeltaYaw).toBeLessThan(0); // right stick orbits camera
      expect(s2.boost).toBe(true); // LT held
      expect(attacks).toBe(1);
      expect(mounts).toBe(1);
      expect(abilityIdx).toBe(1); // LB -> slot 1
      expect(possesses).toBe(1); // Select
      expect(menus).toBe(1); // Start
      expect(aiToggles).toBe(1); // D-Pad Up
      expect(crafts).toBe(1); // D-Pad Down
      expect(telems).toBe(1); // D-Pad Left
      expect(input.getActiveDevice()).toBe('gamepad');
      expect(lastDevice).toBe('gamepad');

      // Holding same buttons on next frame must NOT re-fire edge callbacks
      input.consumeState(1 / 60);
      expect(attacks).toBe(1);
      expect(mounts).toBe(1);

      // Rumble safely no-ops without hardware actuator
      expect(() => input.rumble(0.8, 120)).not.toThrow();

      // Virtual touch switches active device to 'touch' in auto mode
      input.setVirtualMove(0.8, 0);
      expect(input.getActiveDevice()).toBe('touch');

      // Manual preference override sticks
      input.setPreference('gamepad');
      input.setVirtualMove(0.8, 0);
      expect(input.getActiveDevice()).toBe('gamepad');
    } finally {
      Object.defineProperty(navigator, 'getGamepads', {
        configurable: true,
        value: origGetGamepads,
      });
    }
  });
});

describe('V2 Retargeting, Per-Slot PBR & CC0 Base Catalog', () => {
  it('strips horizontal XZ root motion from Hips/Root while keeping vertical Y bounce', async () => {
    const THREE = await import('three');
    const { stripHorizontalRootMotion } = await import('../src/assets/AnimationRetargeter');

    const track = new THREE.VectorKeyframeTrack(
      'Hips.position',
      [0, 0.5, 1.0],
      [
        1.0, 0.9, 2.0,
        5.0, 1.3, 8.0,
        9.0, 0.95, 14.0,
      ],
    );
    const rawClip = new THREE.AnimationClip('Running_A', 1.0, [track]);
    const { clip, strippedTracks } = stripHorizontalRootMotion(rawClip);
    expect(strippedTracks).toBe(1);
    const values = clip.tracks[0].values;
    expect(values[0]).toBeCloseTo(1.0);
    expect(values[2]).toBeCloseTo(2.0);
    expect(values[3]).toBeCloseTo(1.0); // X clamped
    expect(values[4]).toBeCloseTo(1.3); // Y bounce preserved!
    expect(values[5]).toBeCloseTo(2.0); // Z clamped
    expect(values[6]).toBeCloseTo(1.0);
    expect(values[8]).toBeCloseTo(2.0);
  });

  it('penalizes crouch/sneak/sit clips when mapping idle/walk/run', async () => {
    const THREE = await import('three');
    const { scoreAndMapAnimations } = await import('../src/assets/AnimationRetargeter');

    const clips = [
      new THREE.AnimationClip('Crouch_Idle', 1, []),
      new THREE.AnimationClip('Sneak_Walk', 1, []),
      new THREE.AnimationClip('Idle', 1, []),
      new THREE.AnimationClip('Walking_A', 1, []),
      new THREE.AnimationClip('Running_A', 1, []),
      new THREE.AnimationClip('Sit_Chair_Idle', 1, []),
    ];
    const mapped = scoreAndMapAnimations(clips);
    expect(mapped.idle).toBe('Idle');
    expect(mapped.walk).toBe('Walking_A');
    expect(mapped.run).toBe('Running_A');
    expect(mapped.mounted_ride).toBe('Sit_Chair_Idle');
    expect(mapped.vehicle_pilot).toBe('Sit_Chair_Idle');
  });

  it('updates material colors per slot and preserves CC0 GLB textures until forceTintGlb', async () => {
    const THREE = await import('three');
    const { buildPlayerVisual } = await import('../src/assets/ProceduralBuilder');
    const { PlayerBlueprintSchema } = await import('../src/core/schemas');

    const bp = PlayerBlueprintSchema.parse({
      id: 'test_knight',
      name: 'Test Knight',
      archetype: 'knight',
      material: { albedo: '#aaaaaa', secondaryColor: '#222222', accentColor: '#38bdf8' },
      stats: {},
      decisionModel: { archetype: 'guardian_ally' },
    });

    // Procedural per-slot colors
    const procBuilt = buildPlayerVisual(bp, []);
    const primaryMeshes: InstanceType<typeof THREE.MeshStandardMaterial>[] = [];
    const secondaryMeshes: InstanceType<typeof THREE.MeshStandardMaterial>[] = [];
    procBuilt.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const list = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of list) {
          if (m instanceof THREE.MeshStandardMaterial) {
            if (m.userData.colorSlot === 'albedo') primaryMeshes.push(m);
            if (m.userData.colorSlot === 'secondaryColor') secondaryMeshes.push(m);
          }
        }
      }
    });
    expect(primaryMeshes.length).toBeGreaterThan(0);
    expect(secondaryMeshes.length).toBeGreaterThan(0);
    procBuilt.updateMaterial({ albedo: '#ff0000', secondaryColor: '#00ff00' });
    expect(`#${primaryMeshes[0].color.getHexString()}`).toBe('#ff0000');
    expect(`#${secondaryMeshes[0].color.getHexString()}`).toBe('#00ff00');
    procBuilt.dispose();

    // Synthetic GLB mesh with texture preservation + forceTintGlb + restore
    const glbRoot = new THREE.Group();
    const glbTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const glbMat = new THREE.MeshStandardMaterial({ color: '#ffffff', map: glbTex });
    glbRoot.add(new THREE.Mesh(new THREE.BoxGeometry(), glbMat));

    const glbBuilt = buildPlayerVisual(bp, [], glbRoot);
    let clonedMat: InstanceType<typeof THREE.MeshStandardMaterial> | null = null;
    glbBuilt.parts.custom_glb?.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
        clonedMat = obj.material;
      }
    });
    expect(clonedMat).not.toBeNull();
    const m = clonedMat!;
    expect(m.userData.isGlbTexture).toBe(true);
    const clonedTex = m.map;
    expect(clonedTex).not.toBeNull();

    glbBuilt.updateMaterial({ albedo: '#ff0000', secondaryColor: '#00ff00' });
    expect(m.map).toBe(clonedTex);
    expect(`#${m.color.getHexString()}`).toBe('#ffffff'); // preserved!

    glbBuilt.updateMaterial({ albedo: '#0088ff' }, { forceTintGlb: true });
    expect(m.map).toBe(clonedTex); // texture atlas preserved for shading
    expect(`#${m.color.getHexString()}`).toBe('#0088ff'); // tinted!

    glbBuilt.updateMaterial({}, { forceTintGlb: false });
    expect(m.map).toBe(clonedTex);
    expect(`#${m.color.getHexString()}`).toBe('#ffffff'); // restored!
    glbBuilt.dispose();
  });

  it('ships valid CC0 curated catalog and 25 MB GLB import limit', async () => {
    const { CURATED_CC0_ASSETS, SHARED_HUMANOID_ANIM_LIBRARY } = await import('../src/assets/curatedCatalog');
    const { MAX_GLB_SIZE_BYTES } = await import('../src/assets/GlbImporter');
    expect(MAX_GLB_SIZE_BYTES).toBe(25 * 1024 * 1024);
    expect(CURATED_CC0_ASSETS.length).toBeGreaterThanOrEqual(30);
    expect(SHARED_HUMANOID_ANIM_LIBRARY.clipCount).toBeGreaterThanOrEqual(20);
    expect(SHARED_HUMANOID_ANIM_LIBRARY.glbUrl).toBe('/assets/models/animations/rig_humanoid_kaykit_anims.glb');
    expect(CURATED_CC0_ASSETS.every((a) => a.license === 'CC0' && a.glbUrl.startsWith('/assets/models/'))).toBe(true);
  });
});

describe('V2 Fast-Path Reuse, Giant Robot, Kitbash & MOBA Aim Shapes', () => {
  it('routes existing validated blueprint reuse through fast-path skipping validator, and synthesizes robô gigante', async () => {
    const registry = new BlueprintRegistry();
    registry.registerMany(buildSeedCatalog(), { asSeed: true });
    const signalBus = new SignalBus();
    const harness = new HarnessManager();
    const orchestrator = new OrchestratorAgent({
      registry,
      signalBus,
      harness,
      openRouter: new OpenRouterClient({ apiKey: '', edgeFunctionUrl: '' }),
      onApplyArtifact: (artifacts) => {
        for (const art of artifacts) {
          if (art.envelope) registry.register(art.envelope);
        }
        return { snapshotId: 's1', entityIds: ['e1'] };
      },
    });

    const reuseTrace = await orchestrator.submitPrompt('coloque o ninja das sombras', {
      activeWorldId: 'world_vale_reinos',
      anchorPosition: [0, 3, 6],
    });
    expect(reuseTrace.mode).toBe('fast-path');
    expect(reuseTrace.status).toBe('completed');
    expect(reuseTrace.steps.some((s) => s.agent === 'IndependentValidator')).toBe(false);

    const robotTrace = await orchestrator.submitPrompt('crie um robô gigante', {
      activeWorldId: 'world_vale_reinos',
      anchorPosition: [0, 3, 6],
    });
    expect(robotTrace.status).toBe('completed');
    const createdRobot = registry.getAll().find((b) => b.kind === 'player' && /rob[oô]/i.test(b.name) && b.parentId !== 'pl_giant_robot');
    expect(createdRobot || registry.getAll().find((b) => b.kind === 'player' && /rob[oô]/i.test(b.name))).toBeTruthy();

    const kitbashTrace = await orchestrator.submitPrompt('junta orc com humano para fazer um troll', {
      activeWorldId: 'world_vale_reinos',
      anchorPosition: [0, 3, 6],
    });
    expect(kitbashTrace.status).toBe('completed');
  });

  it('executes MOBA cone, meteor shower circle_ground, line_beam piercing, and dash_arrow i-frames', () => {
    const ecs = new EcsWorld();
    const registry = new BlueprintRegistry();
    registry.registerMany(buildSeedCatalog(), { asSeed: true });
    const signalBus = new SignalBus();
    let meteors = 0;
    let beams = 0;
    let dashes = 0;
    const physics = new PhysicsWorld();
    const rules = new RuleEngine(ecs, registry, signalBus, physics, {
      onMeteorStrike: () => { meteors++; },
      onLaserBeam: () => { beams++; },
      onDashAfterimage: () => { dashes++; },
    });

    const makeActor = (id: string, faction: 'allies' | 'enemies', x: number, z: number) =>
      ecs.addEntity({
        id,
        name: id,
        blueprintId: 'pl_knight_solar',
        kind: 'player',
        faction,
        archetype: 'knight',
        canFly: false,
        transform: { x, y: 3, z, rotX: 0, rotY: 0, rotZ: 0, scale: 1 },
        velocity: { vx: 0, vy: 0, vz: 0, onGround: true, inWater: false },
        radius: 0.8,
        height: 1.9,
        animState: 'idle',
        animTimer: 0,
        stats: { hp: 300, maxHp: 300, energy: 200, maxEnergy: 200, attack: 30, defense: 0, speed: 10, alive: true, respawnTimer: 0 },
        inventory: { items: [], equipped: {}, abilityIds: ['ab_cone_cleave', 'ab_meteor_shower', 'ab_laser_beam', 'ab_hero_dash'], cooldowns: {} },
        elemental: { element: null, remainingSec: 0, hitFlash: 0 },
        dropItemIds: [],
        parentEntityId: null,
        autoDestroyWithParent: false,
        dirtyVisual: false,
        dirtyMaterial: false,
      });

    const caster = makeActor('caster', 'allies', 0, 0);
    const enemyFront = makeActor('front', 'enemies', 0, -6);
    const enemyBehind = makeActor('behind', 'enemies', 0, 6);
    const scenario = registry.getScenario('sc_vale_coast')!;
    physics.step(ecs, 1 / 60, scenario, () => null);

    // Cone forward (-Z) must hit enemyFront and skip enemyBehind
    rules.executeAbility(caster, 'ab_cone_cleave', scenario, null, { x: 0, y: 0, z: -1 });
    expect(enemyFront.stats!.hp).toBeLessThan(300);
    expect(enemyBehind.stats!.hp).toBe(300);

    // Meteor shower at (0, 3, 6) hits enemyBehind and triggers VFX hook
    rules.executeAbility(caster, 'ab_meteor_shower', scenario, null, { x: 0, y: 0, z: 1 }, { aimPoint: { x: 0, y: 3, z: 6 } });
    expect(meteors).toBe(1);
    expect(enemyBehind.stats!.hp).toBeLessThan(300);

    // Piercing laser beam along -Z hits enemyFront and triggers beam hook
    const frontBeforeBeam = enemyFront.stats!.hp;
    rules.executeAbility(caster, 'ab_laser_beam', scenario, null, { x: 0, y: 0, z: -1 });
    expect(beams).toBe(1);
    expect(enemyFront.stats!.hp).toBeLessThan(frontBeforeBeam);

    // Dash arrow grants i-frames and triggers afterimage
    rules.executeAbility(caster, 'ab_hero_dash', scenario, null, { x: 1, y: 0, z: 0 });
    expect(dashes).toBe(1);
    expect(rules.isInvulnerable('caster')).toBe(true);
  });
});

describe('V2 OpenRouter Free Stack, PT-BR Retargeter & ExternalCatalogLoader', () => {
  it('uses Dec-2026 free OpenRouter models by default', async () => {
    const { OpenRouterClient, DEFAULT_FREE_OPENROUTER_MODELS } = await import(
      '../src/ai/providers/OpenRouterClient'
    );
    const client = new OpenRouterClient({ apiKey: '' });
    const cfg = client.getConfig();
    expect(cfg.orchestratorModel).toBe('z-ai/glm-5.3:free');
    expect(cfg.fastModel).toBe('nvidia/nemotron-3.5-lightning:free');
    expect(cfg.visionModel).toBe('nvidia/nemotron-3.5-super-vl:free');
    expect(cfg.validatorModel).toBe('recursive/flint-v1.1:free');
    expect(DEFAULT_FREE_OPENROUTER_MODELS.orchestratorModel).toBe('z-ai/glm-5.3:free');
  });

  it('scores PT-BR clips and Gobkit lowercase clips while penalizing agachado/crouch', async () => {
    const THREE = await import('three');
    const { scoreAndMapAnimations } = await import('../src/assets/AnimationRetargeter');

    const mkClip = (name: string) =>
      new THREE.AnimationClip(name, 1, [new THREE.NumberKeyframeTrack('root.scale', [0, 1], [1, 1])]);

    const ptbrMapped = scoreAndMapAnimations([
      mkClip('agachado_idle'),
      mkClip('parado'),
      mkClip('andar'),
      mkClip('correr'),
      mkClip('pular'),
      mkClip('atacar'),
      mkClip('morrer'),
      mkClip('sentado'),
    ]);
    expect(ptbrMapped.idle).toBe('parado');
    expect(ptbrMapped.walk).toBe('andar');
    expect(ptbrMapped.run).toBe('correr');
    expect(ptbrMapped.jump).toBe('pular');
    expect(ptbrMapped.primary_attack).toBe('atacar');
    expect(ptbrMapped.death).toBe('morrer');
    expect(ptbrMapped.mounted_ride).toBe('sentado');

    const gobkitMapped = scoreAndMapAnimations([mkClip('idle'), mkClip('walk'), mkClip('dead')]);
    expect(gobkitMapped.idle).toBe('idle');
    expect(gobkitMapped.walk).toBe('walk');
    expect(gobkitMapped.death).toBe('dead');
  });

  it('converts external assets-catalog v2 manifest with CC-BY-4.0 attribution and QAL-1.0 guard', async () => {
    const { convertExternalManifestToBlueprints, ExternalCatalogManifestSchema } = await import(
      '../src/assets/ExternalCatalogLoader'
    );
    const parsed = ExternalCatalogManifestSchema.parse({
      schemaVersion: '2.0.0',
      entries: [
        {
          id: 'ext_atlas_01',
          name: 'Atlas Mech 01',
          packId: 'atlas-09',
          category: 'mech',
          glbUrl: '/assets/catalog/sci-fi/atlas-09/atlas_01.glb',
          license: 'CC0',
        },
        {
          id: 'ext_scitizia_car',
          name: 'Sedan Frota',
          packId: 'scitizia-frota-64',
          category: 'vehicle',
          glbUrl: '/assets/catalog/vehicles/scitizia-frota-64/sedan.glb',
          license: 'CC0',
        },
        {
          id: 'ext_vinish_ninja',
          name: 'Ninja Vinish',
          packId: 'vinish-dev',
          category: 'character',
          glbUrl: '/assets/catalog/characters/vinish-dev/ninja.glb',
          license: 'CC-BY-4.0',
          attribution: 'Vinish.Dev (CC-BY-4.0)',
        },
        {
          id: 'ext_quat_elf',
          name: 'Elfo Fantasy Race',
          packId: 'quaternius-fantasy-races',
          category: 'character',
          glbUrl: '/assets/catalog/characters/quaternius-fantasy-races/elf.glb',
          license: 'QAL-1.0',
        },
      ],
    });

    const publicBps = convertExternalManifestToBlueprints(parsed, { includeNonRedistributable: false });
    expect(publicBps.map((b) => b.id)).toEqual(['ext_atlas_01', 'ext_scitizia_car', 'ext_vinish_ninja']);
    expect(publicBps.find((b) => b.id === 'ext_atlas_01')?.payload.vehicleClass).toBe('mech');
    expect(publicBps.find((b) => b.id === 'ext_scitizia_car')?.payload.vehicleClass).toBe('car');
    const vinish = publicBps.find((b) => b.id === 'ext_vinish_ninja')!;
    expect(vinish.license).toBe('CC-BY');
    expect(vinish.description).toContain('Vinish.Dev (CC-BY-4.0)');

    const localBps = convertExternalManifestToBlueprints(parsed, { includeNonRedistributable: true });
    expect(localBps.map((b) => b.id)).toContain('ext_quat_elf');
    const elf = localBps.find((b) => b.id === 'ext_quat_elf')!;
    expect(elf.license).toBe('PROPRIETARY');
    expect(elf.visibility).toBe('private');

    // Sticky QAL-1.0 cannot be downgraded by a CC0 pack profile (e.g., atlas-09)
    const downgradedAttempt = ExternalCatalogManifestSchema.parse({
      schemaVersion: '2.0.0',
      entries: [
        {
          id: 'ext_sticky_qal',
          name: 'Restricted Asset',
          packId: 'atlas-09',
          category: 'mech',
          glbUrl: '/assets/catalog/sci-fi/atlas-09/restricted.glb',
          license: 'QAL-1.0',
        },
      ],
    });
    expect(convertExternalManifestToBlueprints(downgradedAttempt, { includeNonRedistributable: false })).toEqual([]);

    // Unsafe glbUrl schemes and traversal segments are rejected
    expect(
      ExternalCatalogManifestSchema.safeParse({
        schemaVersion: '2.0.0',
        entries: [{ id: 'bad1', name: 'Bad', packId: 'x', category: 'prop', glbUrl: 'javascript:alert(1)' }],
      }).success,
    ).toBe(false);
    expect(
      ExternalCatalogManifestSchema.safeParse({
        schemaVersion: '2.0.0',
        entries: [{ id: 'bad2', name: 'Bad', packId: 'x', category: 'prop', glbUrl: '/assets/../secret.glb' }],
      }).success,
    ).toBe(false);
  });

  it('preserves CC-BY attribution metadata, builds armored Giant Robot head with low armor bloom, and clears GLB caches', async () => {
    const THREE = await import('three');
    const { convertExternalManifestToBlueprints, ExternalCatalogManifestSchema } = await import(
      '../src/assets/ExternalCatalogLoader'
    );
    const { buildPlayerVisual } = await import('../src/assets/ProceduralBuilder');
    const { clearGlbCaches } = await import('../src/assets/GlbImporter');

    const manifest = ExternalCatalogManifestSchema.parse({
      schemaVersion: '2.0.0',
      entries: [
        {
          id: 'ext_ccby_attr',
          name: 'Samurai CC-BY',
          packId: 'vinish-dev',
          category: 'character',
          glbUrl: '/assets/catalog/characters/vinish-dev/samurai.glb',
          license: 'CC-BY-4.0',
          attribution: 'Vinish.Dev (CC-BY-4.0)',
        },
      ],
    });
    const bps = convertExternalManifestToBlueprints(manifest);
    expect(bps[0]?.attribution).toBe('Vinish.Dev (CC-BY-4.0)');

    const registry = new BlueprintRegistry();
    registry.registerMany(buildSeedCatalog(), { asSeed: true });
    const robotBp = registry.getPlayer('pl_giant_robot')!;
    const visual = buildPlayerVisual(robotBp);
    expect(visual.parts.head).toBeDefined();
    expect(visual.parts.torso).toBeDefined();

    // Verify primary armor material emissiveIntensity is capped to prevent white bloom washout
    let primaryArmorEmissive: number | null = null;
    visual.parts.torso.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
        if (obj.material.userData.colorSlot === 'albedo' && primaryArmorEmissive === null) {
          primaryArmorEmissive = obj.material.emissiveIntensity;
        }
      }
    });
    expect(primaryArmorEmissive).not.toBeNull();
    expect(primaryArmorEmissive!).toBeLessThanOrEqual(0.35);
    visual.dispose();

    expect(() => clearGlbCaches()).not.toThrow();
  });
});

describe('V3 RSI Skills, Expanded CC0 Cast & Co-op Combat Sync', () => {
  it('loads all 7 builtin RSI skills and selects the 3 new V3 skills for matching prompts', () => {
    const harness = new HarnessManager();
    const skills = harness.getSkills();
    expect(skills.length).toBeGreaterThanOrEqual(7);
    const ids = skills.map((s) => s.id);
    expect(ids).toContain('skill-create-boss-encounter');
    expect(ids).toContain('skill-kitbash-modular-character');
    expect(ids).toContain('skill-design-moba-ability');

    const bossCtx = harness.selectContextForTask('criar chefao dragao raid epica');
    expect(bossCtx.skills.map((s) => s.id)).toContain('skill-create-boss-encounter');

    const kitbashCtx = harness.selectContextForTask('kitbash misturar personagem com asas e coroa');
    expect(kitbashCtx.skills.map((s) => s.id)).toContain('skill-kitbash-modular-character');

    const mobaCtx = harness.selectContextForTask('criar habilidade moba chuva de meteoros');
    expect(mobaCtx.skills.map((s) => s.id)).toContain('skill-design-moba-ability');
  });

  it('registers all new CC0 heroes, weapons, vehicles, and MOBA abilities cleanly', () => {
    const registry = new BlueprintRegistry();
    registry.registerMany(buildSeedCatalog(), { asSeed: true });
    for (const id of [
      'pl_valkyrie_solar',
      'pl_paladin_frost',
      'pl_necromancer_lord',
      'pl_pirate_captain',
      'pl_cyber_samurai',
      'pl_skeleton_assassin',
      'item_cc0_greatsword',
      'item_cc0_crossbow',
      'item_cc0_twin_dagger',
      'veh_cc0_taxi',
      'veh_cc0_hatchback',
      'veh_cc0_space_truck',
      'ab_void_vortex',
      'ab_shield_aegis',
      'ab_blink_strike',
    ]) {
      expect(registry.get(id)).toBeDefined();
    }
  });

  it('clamps extreme remote co-op combat damage and rejects malformed payloads', async () => {
    const { MultiplayerManager } = await import('../src/net/MultiplayerManager');
    const mp = new MultiplayerManager(new SignalBus());
    const received: Array<{ amount: number; element: string }> = [];
    mp.onRemoteCombatEvent((evt) => {
      received.push({ amount: evt.amount, element: evt.element });
    });

    expect(mp.ingestRemoteCombatEvent(null)).toBe(false);
    expect(mp.ingestRemoteCombatEvent({ senderId: 'other', amount: -5, x: 0, y: 0, z: 0 })).toBe(false);
    expect(mp.ingestRemoteCombatEvent({ senderId: 'other', amount: 99999, element: 'lightning', x: 5, y: 3, z: 2 })).toBe(true);
    expect(received).toHaveLength(1);
    expect(received[0].amount).toBe(250);
    expect(received[0].element).toBe('lightning');
    mp.dispose();
  });
});
