import { useEffect } from "react";
import { useMotionValue, useSpring, type MotionValue } from "motion/react";

export interface CursorParallaxValues {
  /** Raw normalized X in [-1, 1] */
  rawX: MotionValue<number>;
  /** Raw normalized Y in [-1, 1] */
  rawY: MotionValue<number>;
  /** Spring-smoothed normalized X in [-1, 1] */
  x: MotionValue<number>;
  /** Spring-smoothed normalized Y in [-1, 1] */
  y: MotionValue<number>;
  /** Client X in px */
  clientX: MotionValue<number>;
  /** Client Y in px */
  clientY: MotionValue<number>;
}

/**
 * Tracks pointer movement globally via MotionValues (zero React re-renders)
 * and exposes smooth spring-physics normalized coordinates for depth parallax.
 */
export function useCursorParallax(): CursorParallaxValues {
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const clientX = useMotionValue(-100);
  const clientY = useMotionValue(-100);

  const springConfig = { stiffness: 120, damping: 24, mass: 0.55 };
  const x = useSpring(rawX, springConfig);
  const y = useSpring(rawY, springConfig);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const nx = (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
      const ny = (e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1;
      rawX.set(Math.max(-1, Math.min(1, nx)));
      rawY.set(Math.max(-1, Math.min(1, ny)));
      clientX.set(e.clientX);
      clientY.set(e.clientY);
    };

    const handleLeave = () => {
      rawX.set(0);
      rawY.set(0);
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    document.addEventListener("pointerleave", handleLeave);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerleave", handleLeave);
    };
  }, [rawX, rawY, clientX, clientY]);

  return { rawX, rawY, x, y, clientX, clientY };
}
