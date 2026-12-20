import {
  Bomb,
  Droplets,
  Flame,
  Hammer,
  Shield,
  Snowflake,
  Sparkles,
  Sun,
  Swords,
  Wind,
  Zap,
} from 'lucide-react';
import type { AnimationState, ElementType, SocketName } from '../core/schemas';
import type { WorldZone } from '../physics/TerrainHeightfield';

export const ELEMENT_UI: Record<ElementType, { label: string; color: string }> = {
  physical: { label: 'Físico', color: '#cbd5e1' },
  fire: { label: 'Fogo', color: '#f97316' },
  water: { label: 'Água', color: '#0ea5e9' },
  ice: { label: 'Gelo', color: '#38bdf8' },
  lightning: { label: 'Raio', color: '#22d3ee' },
  solar: { label: 'Solar', color: '#f59e0b' },
  shadow: { label: 'Sombra', color: '#64748b' },
  arcane: { label: 'Arcano', color: '#60a5fa' },
};

export const ZONE_LABEL: Record<WorldZone, string> = {
  land: 'Terra',
  water: 'Mar',
  air: 'Ar',
  space: 'Espaço',
};

export const ANIM_LABEL: Record<AnimationState, string> = {
  idle: 'Idle',
  walk: 'Caminhar',
  run: 'Correr',
  jump: 'Pular',
  primary_attack: 'Ataque',
  heavy_attack: 'Pesado',
  ranged_shoot: 'Disparo',
  cast_spell: 'Magia',
  dodge_dash: 'Esquiva',
  mounted_ride: 'Montaria',
  vehicle_pilot: 'Pilotar',
  hit_react: 'Impacto',
  death: 'Derrota',
  fly: 'Voar',
  gallop: 'Galopar',
  tpose: 'T-Pose',
};

export const SOCKET_LABEL: Record<SocketName, string> = {
  hand_right_socket: 'Mão Direita',
  hand_left_socket: 'Mão Esquerda',
  back_socket: 'Costas',
  head_socket: 'Cabeça',
  chest_socket: 'Peito',
  saddle_socket: 'Sela',
  pilot_socket: 'Piloto',
  thruster_left: 'Propulsor Esq.',
  thruster_right: 'Propulsor Dir.',
  turret_top: 'Torre Superior',
};

export function AbilityIcon({ icon, size = 18 }: { icon: string; size?: number }) {
  switch (icon) {
    case 'flame':
      return <Flame size={size} aria-hidden="true" />;
    case 'snowflake':
      return <Snowflake size={size} aria-hidden="true" />;
    case 'zap':
      return <Zap size={size} aria-hidden="true" />;
    case 'wind':
      return <Wind size={size} aria-hidden="true" />;
    case 'hammer':
      return <Hammer size={size} aria-hidden="true" />;
    case 'droplets':
      return <Droplets size={size} aria-hidden="true" />;
    case 'bomb':
      return <Bomb size={size} aria-hidden="true" />;
    case 'sun':
      return <Sun size={size} aria-hidden="true" />;
    case 'shield':
      return <Shield size={size} aria-hidden="true" />;
    case 'sparkles':
      return <Sparkles size={size} aria-hidden="true" />;
    case 'sword':
    case 'swords':
    default:
      return <Swords size={size} aria-hidden="true" />;
  }
}
