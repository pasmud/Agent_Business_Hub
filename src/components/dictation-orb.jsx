import React, { useLayoutEffect, useRef } from "react";

const IDLE_SPEED = 0.2;
const MAX_SPEED_INCREASE = 0.5;

const layers = Array.from({ length: 8 }, (_, index) => ({
  "--orb-layer-duration": (2.8 + index * 0.41) + "s",
  "--orb-layer-delay": (-0.86 * index) + "s",
}));

export function DictationOrb({ voiceLevel }) {
  const orb = useRef(null);

  useLayoutEffect(() => {
    const surface = orb.current;
    const animations = surface.getAnimations({ subtree: true });
    let level = 0;
    let lastFrame = performance.now();
    let frame;

    function paint(next) {
      level = next;
      surface.style.setProperty("--dictation-level", level.toFixed(3));
      const rate = IDLE_SPEED + MAX_SPEED_INCREASE * level;
      // Preserve the phase of each layer, including while CSS pauses reduced motion.
      for (const animation of animations) animation.updatePlaybackRate(rate);
    }

    function animate(now) {
      const target = voiceLevel.current;
      const elapsed = Math.min(now - lastFrame, 100);
      const responseTime = target > level ? 115 : 300;
      const next = level + (target - level) * (1 - Math.exp(-elapsed / responseTime));
      if (level !== target) paint(Math.abs(target - next) < 0.004 ? target : next);
      lastFrame = now;
      frame = requestAnimationFrame(animate);
    }

    paint(0);
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [voiceLevel]);

  return <div className="dictation-preview glass-subtle" aria-hidden="true">
    <span ref={orb} className="dictation-orb">
      {layers.map((style, index) => <span key={index} className="dictation-orb-layer" style={style} />)}
    </span>
  </div>;
}
