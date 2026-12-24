import { useRef, type ReactNode } from "react";
import { motion, useMotionValue, useSpring, type HTMLMotionProps } from "motion/react";

interface MagneticButtonProps extends Omit<HTMLMotionProps<"button">, "children"> {
  children: ReactNode;
  /** Maximum pixel pull toward the cursor */
  strength?: number;
}

/**
 * Interactive button that gently pulls toward the cursor with spring snap-back.
 */
export function MagneticButton({
  children,
  strength = 10,
  className = "",
  onPointerMove,
  onPointerLeave,
  ...rest
}: MagneticButtonProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const x = useSpring(rawX, { stiffness: 320, damping: 20, mass: 0.4 });
  const y = useSpring(rawY, { stiffness: 320, damping: 20, mass: 0.4 });

  const handleMove: React.PointerEventHandler<HTMLButtonElement> = (e) => {
    if (e.pointerType !== "touch" && ref.current) {
      const rect = ref.current.getBoundingClientRect();
      const relX = (e.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
      const relY = (e.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
      rawX.set(relX * strength);
      rawY.set(relY * strength);
    }
    onPointerMove?.(e);
  };

  const handleLeave: React.PointerEventHandler<HTMLButtonElement> = (e) => {
    rawX.set(0);
    rawY.set(0);
    onPointerLeave?.(e);
  };

  return (
    <motion.button
      ref={ref}
      className={className}
      style={{ x, y, ...rest.style }}
      whileHover={{ scale: 1.035 }}
      whileTap={{ scale: 0.96 }}
      transition={{ type: "spring", stiffness: 450, damping: 25 }}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      {...rest}
    >
      {children}
    </motion.button>
  );
}
