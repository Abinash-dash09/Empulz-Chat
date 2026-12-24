import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ASSETS } from "../../assets/marketing";
import { MagneticButton } from "./MagneticButton";

const AI_CHANNELS = ["product", "design", "marketing", "sales"] as const;

const CHANNEL_SUMMARIES: Record<(typeof AI_CHANNELS)[number], string[]> = {
  product: [
    "Summarise sprint release notes",
    "Extract QA blocker owners",
    "Link latest PRD & tickets",
  ],
  design: [
    "Digest critique feedback threads",
    "List token updates for handoff",
    "Find latest Figma prototypes",
  ],
  marketing: [
    "Summarise long conversations",
    "Get action items",
    "Find files & information instantly",
  ],
  sales: [
    "Recap discovery calls instantly",
    "Draft follow-up action items",
    "Surface proposal decks & pricing",
  ],
};

interface AiAssistBannerProps {
  onExplore: (channel: string) => void;
}

/**
 * Interactive Empulz AI Assist banner matching Figma node 3:252.
 */
export function AiAssistBanner({ onExplore }: AiAssistBannerProps) {
  const [selected, setSelected] = useState<(typeof AI_CHANNELS)[number]>("marketing");
  const [glowPos, setGlowPos] = useState({ x: 50, y: 50, active: false });

  const items = CHANNEL_SUMMARIES[selected];

  return (
    <motion.section
      className="ai-banner"
      initial={{ opacity: 0, y: 36 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.78, ease: [0.16, 1, 0.3, 1], delay: 0.56 }}
      onPointerMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const x = ((e.clientX - rect.left) / rect.width) * 100;
        const y = ((e.clientY - rect.top) / rect.height) * 100;
        setGlowPos({ x, y, active: true });
      }}
      onPointerLeave={() => setGlowPos((p) => ({ ...p, active: false }))}
    >
      {/* Subtle cursor-following radial warm sheen */}
      <div
        className="ai-banner-glow"
        style={{
          background: `radial-gradient(calc(420 * var(--u)) circle at ${glowPos.x}% ${glowPos.y}%, rgba(255, 160, 72, 0.22), transparent 62%)`,
          opacity: glowPos.active ? 1 : 0,
          transition: "opacity 0.3s ease",
        }}
      />

      {/* Left channel list preview */}
      <div className="ai-channel-preview">
        <div className="ai-channel-divider" />
        <div className="ai-channel-placeholder" style={{ top: "calc(19.52 * var(--u))" }} />
        <div className="ai-channel-placeholder" style={{ top: "calc(70.05 * var(--u))" }} />
        <div className="ai-channel-placeholder" style={{ top: "calc(120.57 * var(--u))" }} />

        <div className="ai-channel-list">
          {AI_CHANNELS.map((ch) => {
            const isActive = selected === ch;
            return (
              <button
                key={ch}
                type="button"
                className="ai-channel-btn"
                onClick={() => setSelected(ch)}
              >
                {isActive && (
                  <motion.span
                    layoutId="ai-channel-active-pill"
                    className="ai-channel-pill"
                    transition={{ type: "spring", stiffness: 440, damping: 32 }}
                  />
                )}
                <span>#</span>
                <span>{ch}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Overlapping pink AI Assist card */}
      <motion.div
        className="ai-card"
        whileHover={{ y: -4, rotate: -0.6 }}
        transition={{ type: "spring", stiffness: 360, damping: 24 }}
      >
        <div className="ai-card-header">
          <p className="ai-card-title">Empulz AI Assist</p>
          <motion.span
            className="ai-sparkle"
            animate={{ scale: [1, 1.24, 1], rotate: [0, 12, 0] }}
            transition={{ duration: 2.8, repeat: Infinity, ease: "easeInOut" }}
            aria-hidden="true"
          >
            ✨
          </motion.span>
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={selected}
            className="ai-checklist"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22 }}
          >
            {items.map((text) => (
              <div key={text} className="ai-check-row">
                <img className="ai-check-icon" src={ASSETS.iconCheck} alt="" />
                <span>{text}</span>
              </div>
            ))}
          </motion.div>
        </AnimatePresence>
      </motion.div>

      {/* Purple AI badge */}
      <motion.div
        className="ai-badge"
        animate={{ y: [0, -4, 0] }}
        transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }}
      >
        AI
      </motion.div>

      {/* Right headline & CTA */}
      <div className="ai-copy">
        <h2 className="ai-heading">
          Meet <span>Empulz AI Assist</span>
        </h2>
        <p className="ai-sub-1">Turn conversations into action with built-in AI.</p>
        <p className="ai-sub-2">
          Summaries, action items, and instant answers — right inside your chat.
        </p>
        <MagneticButton
          type="button"
          className="ai-cta-btn"
          strength={9}
          onClick={() => onExplore(selected)}
        >
          <span>Explore AI in Chat</span>
          <img className="btn-arrow-icon" src={ASSETS.iconArrowRight} alt="" />
        </MagneticButton>
      </div>
    </motion.section>
  );
}
