import React, { useLayoutEffect, useRef } from "react";

const IDLE_SPEED = 0.2;
const MAX_SPEED_INCREASE = 0.35;

const layers = Array.from({ length: 8 }, (_, index) => ({
  "--orb-layer-duration": (2.8 + index * 0.41) + "s",
  "--orb-layer-delay": (-0.86 * index) + "s",
}));

export function DictationOrb({ voiceLevel }) {
  const orb = useRef(null);

  useLayoutEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const animations = orb.current.getAnimations({ subtree: true });
    let speed = IDLE_SPEED;
    let lastFrame = performance.now();
    let frame;

    // Updating the rate preserves the phase of each moving layer.
    function setSpeed(rate) {
      speed = rate;
      for (const animation of animations) animation.updatePlaybackRate(rate);
    }

    function animate(now) {
      const target = IDLE_SPEED + voiceLevel.current * MAX_SPEED_INCREASE;
      const elapsed = Math.min(now - lastFrame, 100);
      const responseTime = target > speed ? 150 : 310;
      const next = speed + (target - speed) * (1 - Math.exp(-elapsed / responseTime));
      if (speed !== target) setSpeed(Math.abs(target - next) < 0.004 ? target : next);
      lastFrame = now;
      frame = requestAnimationFrame(animate);
    }

    function syncMotion() {
      cancelAnimationFrame(frame);
      if (motion.matches || !animations.length) return;
      lastFrame = performance.now();
      frame = requestAnimationFrame(animate);
    }

    setSpeed(IDLE_SPEED);
    syncMotion();
    motion.addEventListener("change", syncMotion);
    return () => {
      cancelAnimationFrame(frame);
      motion.removeEventListener("change", syncMotion);
    };
  }, [voiceLevel]);

  return <div className="dictation-preview glass-subtle" aria-hidden="true">
    <span ref={orb} className="dictation-orb">
      {layers.map((style, index) => <span key={index} className="dictation-orb-layer" style={style} />)}
    </span>
  </div>;
}
