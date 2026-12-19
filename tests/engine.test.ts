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
