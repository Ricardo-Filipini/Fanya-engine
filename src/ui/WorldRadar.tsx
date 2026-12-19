import { useEffect, useId, useRef } from 'react';
import { Compass, MapPin } from 'lucide-react';
import type { RadarBlipKind, RadarState } from '../engine/GameEngine';
import { attachPopoverAnchorFallback } from './dialogUtils';

export interface WorldRadarProps {
  radar: RadarState;
  onTeleportLandmark: (x: number, y: number, z: number, label: string) => void;
}

const BLIP_COLOR: Record<RadarBlipKind, string> = {
  ally: '#38bdf8',
  enemy: '#f87171',
  boss: '#fbbf24',
  mount: '#f59e0b',
  vehicle: '#f59e0b',
  loot: '#34d399',
  peer: '#f8fafc',
  landmark: '#94a3b8',
};

const LANDMARK_KIND_LABEL: Record<string, string> = {
  camp: 'Acampamento',
  port: 'Porto',
  launchpad: 'Plataforma',
  summit: 'Pico',
  checkpoint: 'Marco',
  station: 'Estação',
};

export function WorldRadar({ radar, onTeleportLandmark }: WorldRadarProps) {
  const popId = useId();
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return attachPopoverAnchorFallback(popRef.current, btnRef.current, true);
  }, []);

  const hidePopover = () => {
    const el = popRef.current as (HTMLDivElement & { hidePopover?: () => void }) | null;
    try {
      el?.hidePopover?.();
    } catch {
      // Ignore if already closed
    }
  };

  // In world space, forward vector at rotY is (sin(rotY), cos(rotY)).
  // With North (-Z) at top of radar, chevron facing up (0deg) rotates to atan2(sin, -cos).
  const chevronDeg = (Math.atan2(Math.sin(radar.playerYaw), -Math.cos(radar.playerYaw)) * 180) / Math.PI;
  const maxR = Math.max(1, radar.range);

  return (
    <aside className="world-radar-wrap" aria-label="Radar tático e viagem rápida">
      <div className="world-radar glass-panel" role="img" aria-label={`Radar com ${radar.blips.length} sinais em alcance de ${radar.range} metros`}>
        <span className="radar-north mono" aria-hidden="true">N</span>
        <span className="radar-ring-inner" aria-hidden="true" />
        <span className="radar-cross-h" aria-hidden="true" />
        <span className="radar-cross-v" aria-hidden="true" />

        {radar.blips.map((blip) => {
          const nx = blip.dx / maxR;
          const nz = blip.dz / maxR;
          const dist = Math.hypot(nx, nz);
          const clamp = dist > 0.92 ? 0.92 / dist : 1;
          const leftPct = 50 + nx * clamp * 46;
          const topPct = 50 + nz * clamp * 46;
          const isBoss = blip.kind === 'boss';
          const isPeer = blip.kind === 'peer';

          return (
            <span
              key={blip.id}
              className={`radar-blip${isBoss ? ' radar-blip-boss' : ''}${isPeer ? ' radar-blip-peer' : ''}`}
              style={{
                left: `${leftPct.toFixed(1)}%`,
                top: `${topPct.toFixed(1)}%`,
                backgroundColor: BLIP_COLOR[blip.kind],
              }}
              title={blip.label}
              aria-hidden="true"
            />
          );
        })}

        {/* Directional Player Chevron */}
        <svg
          className="radar-chevron"
          viewBox="0 0 18 18"
          width="14"
          height="14"
          style={{ transform: `translate(-50%, -50%) rotate(${chevronDeg.toFixed(1)}deg)` }}
          aria-hidden="true"
        >
          <path d="M9 2 L14.5 14.5 L9 11.4 L3.5 14.5 Z" fill="#f8fafc" stroke="#060911" strokeWidth="1.2" />
        </svg>
      </div>

      {radar.landmarks.length > 0 && (
        <>
          <button
            ref={btnRef}
            type="button"
            className="btn btn-sm radar-travel-btn glass-panel"
            aria-label="Abrir viagem rápida para marcos do cenário"
            {...({ popovertarget: popId } as Record<string, unknown>)}
          >
            <Compass size={12} aria-hidden="true" />
            <span>Viagem Rápida</span>
          </button>

          <div
            ref={popRef}
            id={popId}
            className="fanya-popover fanya-popover-end"
            {...({ popover: 'auto' } as Record<string, unknown>)}
          >
            <div style={{ padding: '4px 8px', fontSize: '0.68rem', color: 'var(--ink-muted)', fontWeight: 600 }}>
              Marcos do Cenário
            </div>
            <div className="popover-sep" />
            {radar.landmarks.map((lm, idx) => (
              <button
                key={`${lm.label}_${idx}`}
                type="button"
                className="popover-item"
                onClick={() => {
                  hidePopover();
                  onTeleportLandmark(lm.x, lm.y, lm.z, lm.label);
                }}
              >
                <span className="popover-item-left">
                  <MapPin size={13} color="#38bdf8" aria-hidden="true" />
                  <span>{lm.label}</span>
                </span>
                <span className="chip" style={{ fontSize: '0.62rem' }}>
                  {LANDMARK_KIND_LABEL[lm.kind] ?? lm.kind}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </aside>
  );
}
