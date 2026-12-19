import type { EntityRecord } from '../core/ecs/EcsWorld';
import { ActionTypeSchema, type AbilityBlueprint, type ActionSpec, type ActionType } from '../core/schemas';

/** Strictly closed list of the 13 valid engine ActionType primitives. */
export const ALLOWED_ACTION_TYPES: readonly ActionType[] = ActionTypeSchema.options;

const ALLOWED_ACTION_SET: ReadonlySet<string> = new Set<string>(ALLOWED_ACTION_TYPES);

/** Type guard verifying that a string belongs strictly to the closed ActionRegistry. */
export function isAllowedActionType(t: string): t is ActionType {
  return ALLOWED_ACTION_SET.has(t);
}

export interface ActionExecutionContext {
  caster: EntityRecord;
  target: EntityRecord | null;
  ability: AbilityBlueprint | null;
  computedAmount: number;
  dirX: number;
  dirY: number;
  dirZ: number;
  isHeavyImpact: boolean;
}

export type ActionHandler = (action: ActionSpec, ctx: ActionExecutionContext) => boolean;

/**
 * Closed registry enforcing that LLM/blueprint actions can only invoke
 * explicitly registered engine primitives from the 13 ActionType enum values.
 */
export class ActionRegistry {
  private handlers = new Map<ActionType, ActionHandler>();

  register(type: ActionType, handler: ActionHandler): void {
    if (!isAllowedActionType(type)) {
      throw new Error(`ActionRegistry rejected disallowed action type: ${String(type)}`);
    }
    this.handlers.set(type, handler);
  }

  has(type: string): type is ActionType {
    return isAllowedActionType(type) && this.handlers.has(type);
  }

  listRegistered(): ActionType[] {
    return Array.from(this.handlers.keys());
  }

  execute(action: ActionSpec, ctx: ActionExecutionContext): boolean {
    if (!isAllowedActionType(action.type)) {
      return false;
    }
    const handler = this.handlers.get(action.type);
    if (!handler) {
      return false;
    }
    return handler(action, ctx);
  }
}
