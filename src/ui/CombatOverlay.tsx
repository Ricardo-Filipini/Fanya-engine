import { useEffect, useRef, useState, type RefObject } from 'react';
import type { GameEngine, ProjectedCallout } from '../engine/GameEngine';

export interface CombatOverlayProps {
  engineRef: RefObject<GameEngine | null>;
  active: boolean;
}

export function CombatOverlay({ engineRef, active }: CombatOverlayProps) {
  const [callouts, setCallouts] = useState<ProjectedCallout[]>([]);
  const prevCountRef = useRef(0);

  useEffect(() => {
    if (!active) {
      if (prevCountRef.current > 0) {
        prevCountRef.current = 0;
        setCallouts([]);
      }
      return;
    }

    let rafId = 0;
    const tick = () => {
      const next = engineRef.current?.getProjectedCallouts() ?? [];
      if (next.length > 0 || prevCountRef.current > 0) {
        prevCountRef.current = next.length;
        setCallouts(next);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [active, engineRef]);

  if (!active || callouts.length === 0) return null;

  return (
    <div className="combat-overlay" aria-hidden="true">
      {callouts.map((c) => {
        const isReaction = c.text.length > 6;
        return (
          <div
            key={c.id}
            className={`combat-callout${c.isCrit ? ' combat-callout-crit' : ''}${isReaction ? ' combat-callout-reaction' : ''}`}
            style={{
              left: `${c.sx.toFixed(2)}%`,
              top: `${c.sy.toFixed(2)}%`,
              opacity: c.opacity,
              color: c.isCrit ? '#fbbf24' : c.color,
              transform: `translate(-50%, -50%) scale(${c.scale.toFixed(3)})`,
            }}
          >
            {c.text}
          </div>
        );
      })}
    </div>
  );
}
