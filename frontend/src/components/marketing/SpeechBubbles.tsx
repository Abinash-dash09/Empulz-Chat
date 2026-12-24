import { motion, useTransform, type MotionValue } from "motion/react";
import { ASSETS } from "../../assets/marketing";

interface SpeechBubblesProps {
  parallaxX: MotionValue<number>;
  parallaxY: MotionValue<number>;
  variant: "landing" | "login";
}

const BUBBLE_POSITIONS = {
  landing: {
    team: { left: 826.79, top: 163.76 },
    sync: { left: 977.22, top: 126.76 },
    chart: { left: 1179.22, top: 188.33 },
    chartSrc: ASSETS.bubbleChartLanding,
  },
  login: {
    team: { left: 149.28, top: 398.02 },
    sync: { left: 757.89, top: 392.02 },
    chart: { left: 911.66, top: 574.16 },
    chartSrc: ASSETS.bubbleChartLogin,
  },
} as const;

const ACCENT_STROKES = [
  { left: 802.68, top: 165.64, w: 9.187, h: 20.67, rotate: -28, delay: 0.42 },
  { left: 782.63, top: 195.22, w: 25.263, h: 8.038, rotate: 12, delay: 0.48 },
  { left: 791.2, top: 215.44, w: 22.967, h: 8.038, rotate: -28, delay: 0.54 },
] as const;

/**
 * Shared floating speech bubbles (@Team, Let's sync!, Chart) with gentle
 * ambient bobbing, spring pop-in, and cursor-driven foreground parallax.
 */
export function SpeechBubbles({ parallaxX, parallaxY, variant }: SpeechBubblesProps) {
  const pos = BUBBLE_POSITIONS[variant];

  const teamX = useTransform(parallaxX, [-1, 1], [-14, 14]);
  const teamY = useTransform(parallaxY, [-1, 1], [-10, 10]);

  const syncX = useTransform(parallaxX, [-1, 1], [-22, 22]);
  const syncY = useTransform(parallaxY, [-1, 1], [-15, 15]);

  const chartX = useTransform(parallaxX, [-1, 1], [-18, 18]);
  const chartY = useTransform(parallaxY, [-1, 1], [-12, 12]);

  const strokeX = useTransform(parallaxX, [-1, 1], [-10, 10]);
  const strokeY = useTransform(parallaxY, [-1, 1], [-8, 8]);

  return (
    <>
      {/* Accent strokes (Landing only, beside @Team) */}
      {variant === "landing" &&
        ACCENT_STROKES.map((s, idx) => (
          <motion.div
            key={idx}
            className={`accent-stroke-anchor accent-stroke-anchor--${idx + 1}`}
            style={{
              left: `calc(${s.left} * var(--u))`,
              top: `calc(${s.top} * var(--u))`,
              x: strokeX,
              y: strokeY,
            }}
            initial={{ opacity: 0, scale: 0 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{
              type: "spring",
              stiffness: 380,
              damping: 20,
              delay: s.delay,
            }}
          >
            <div
              className="accent-stroke"
              style={{
                width: `calc(${s.w} * var(--u))`,
                height: `calc(${s.h} * var(--u))`,
                transform: `rotate(${s.rotate}deg)`,
              }}
            />
          </motion.div>
        ))}

      {/* @Team bubble */}
      <motion.div
        className="bubble-anchor bubble-anchor--team"
        style={{
          left: `calc(${pos.team.left} * var(--u))`,
          top: `calc(${pos.team.top} * var(--u))`,
          x: teamX,
          y: teamY,
        }}
        initial={{ opacity: 0, scale: 0.4, y: 24 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{
          type: "spring",
          stiffness: 320,
          damping: 18,
          delay: variant === "landing" ? 0.36 : 0.34,
        }}
      >
        <motion.div
          animate={{ y: [0, -7, 0] }}
          transition={{ duration: 4.2, repeat: Infinity, ease: "easeInOut" }}
        >
          <motion.div
            className="bubble-pill bubble-pill--purple"
            style={{ rotate: -13 }}
            whileHover={{ scale: 1.09, rotate: -9 }}
            transition={{ type: "spring", stiffness: 420, damping: 18 }}
          >
            <div className="bubble-tail bubble-tail--purple">
              <img src={ASSETS.tailPurple} alt="" />
            </div>
            <p className="bubble-label bubble-label--purple">@Team</p>
          </motion.div>
        </motion.div>
      </motion.div>

      {/* Let's sync! bubble */}
      <motion.div
        className="bubble-anchor bubble-anchor--sync"
        style={{
          left: `calc(${pos.sync.left} * var(--u))`,
          top: `calc(${pos.sync.top} * var(--u))`,
          x: syncX,
          y: syncY,
        }}
        initial={{ opacity: 0, scale: 0.4, y: 24 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{
          type: "spring",
          stiffness: 320,
          damping: 18,
          delay: variant === "landing" ? 0.46 : 0.44,
        }}
      >
        <motion.div
          animate={{ y: [0, -9, 0] }}
          transition={{ duration: 4.9, repeat: Infinity, ease: "easeInOut", delay: 0.6 }}
        >
          <motion.div
            className="bubble-pill bubble-pill--orange"
            style={{ rotate: -10 }}
            whileHover={{ scale: 1.09, rotate: -6 }}
            transition={{ type: "spring", stiffness: 420, damping: 18 }}
          >
            <div className="bubble-tail bubble-tail--orange">
              <img src={ASSETS.tailOrange} alt="" />
            </div>
            <p className="bubble-label bubble-label--orange">Let&apos;s sync!</p>
          </motion.div>
        </motion.div>
      </motion.div>

      {/* Chart bubble */}
      <motion.div
        className="bubble-anchor bubble-anchor--chart"
        style={{
          left: `calc(${pos.chart.left} * var(--u))`,
          top: `calc(${pos.chart.top} * var(--u))`,
          x: chartX,
          y: chartY,
        }}
        initial={{ opacity: 0, scale: 0.35, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{
          type: "spring",
          stiffness: 320,
          damping: 18,
          delay: variant === "landing" ? 0.56 : 0.52,
        }}
      >
        <motion.div
          animate={{ y: [0, -6, 0] }}
          transition={{ duration: 3.8, repeat: Infinity, ease: "easeInOut", delay: 1.1 }}
        >
          <motion.div
            className="bubble-chart-img-wrap"
            style={{ rotate: 7 }}
            whileHover={{ scale: 1.14, rotate: 12 }}
            transition={{ type: "spring", stiffness: 420, damping: 18 }}
          >
            <img src={pos.chartSrc} alt="Analytics bubble" />
          </motion.div>
        </motion.div>
      </motion.div>
    </>
  );
}
