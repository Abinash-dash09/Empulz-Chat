import { useState, type FormEvent } from "react";
import { AnimatePresence, motion, useTransform, type MotionValue } from "motion/react";
import { ASSETS } from "../../assets/marketing";

interface Reaction {
  id: string;
  label: string;
  count: number;
  active: boolean;
}

interface ChatMessage {
  id: string;
  author: string;
  avatar: string;
  time: string;
  text: string;
  attachment?: { name: string; size: string };
  reactions?: Reaction[];
}

interface ChannelData {
  name: string;
  members: number;
  subtitle: string;
  messages: ChatMessage[];
}

const SIDEBAR_NAV = [
  { id: "home", label: "Home", icon: ASSETS.iconHome },
  { id: "threads", label: "Threads", icon: ASSETS.iconThreads },
  { id: "mentions", label: "Mentions", icon: ASSETS.iconMentions },
  { id: "saved", label: "Saved", icon: ASSETS.iconSaved },
  { id: "drafts", label: "Drafts", icon: ASSETS.iconDrafts },
] as const;

type ChannelKey = "product" | "design" | "marketing" | "sales" | "people-ops";

const INITIAL_CHANNELS: Record<ChannelKey, ChannelData> = {
  product: {
    name: "product",
    members: 18,
    subtitle: "18 members · Roadmap, specs & releases",
    messages: [
      {
        id: "prod-1",
        author: "Priya Nair",
        avatar: ASSETS.avatarPriya,
        time: "9:42 AM",
        text: "v2.4 release notes are ready! Passing AI Assist thread summaries to QA now.",
        reactions: [
          { id: "p-1", label: "+1", count: 9, active: false },
          { id: "p-2", label: ":)", count: 4, active: false },
        ],
      },
      {
        id: "prod-2",
        author: "Akash Patro",
        avatar: ASSETS.avatarAkash,
        time: "9:48 AM",
        text: "Awesome — zero P0 blockers on staging. Let’s lock ship window for Friday.",
      },
    ],
  },
  design: {
    name: "design",
    members: 9,
    subtitle: "9 members · UI critiques, tokens & motion",
    messages: [
      {
        id: "des-1",
        author: "Priya Nair",
        avatar: ASSETS.avatarPriya,
        time: "11:05 AM",
        text: "Updated the glassmorphism login card blur tokens and spring easing specs.",
        attachment: { name: "Empulz_Glass_Tokens.pdf", size: "4.2 MB" },
        reactions: [{ id: "d-1", label: "+1", count: 6, active: false }],
      },
      {
        id: "des-2",
        author: "Akash Patro",
        avatar: ASSETS.avatarAkash,
        time: "11:12 AM",
        text: "Love the warm peach depth! Ready for engineering handoff.",
      },
    ],
  },
  marketing: {
    name: "marketing",
    members: 12,
    subtitle: "12 members · Campaigns, launches & growth",
    messages: [
      {
        id: "mkt-1",
        author: "Akash Patro",
        avatar: ASSETS.avatarAkash,
        time: "10:24 AM",
        text: "Team, here’s the final deck for the Q4 launch. Please review and share your inputs.",
        attachment: { name: "Empulz_Q4_LaunchDeck.pdf", size: "12.4 MB" },
        reactions: [
          { id: "m-1", label: "+1", count: 7, active: false },
          { id: "m-2", label: "O", count: 3, active: false },
          { id: "m-3", label: ":)", count: 0, active: false },
        ],
      },
      {
        id: "mkt-2",
        author: "Priya Nair",
        avatar: ASSETS.avatarPriya,
        time: "10:36 AM",
        text: "Looks great! I’ve added a few comments in the deck.",
      },
    ],
  },
  sales: {
    name: "sales",
    members: 14,
    subtitle: "14 members · Enterprise demos & pipeline",
    messages: [
      {
        id: "sal-1",
        author: "Akash Patro",
        avatar: ASSETS.avatarAkash,
        time: "1:15 PM",
        text: "Closed the annual workspace rollout! AI meeting recaps sealed the deal.",
        reactions: [{ id: "s-1", label: "+1", count: 11, active: false }],
      },
    ],
  },
  "people-ops": {
    name: "people-ops",
    members: 7,
    subtitle: "7 members · Culture, onboarding & HRMS",
    messages: [
      {
        id: "ops-1",
        author: "Priya Nair",
        avatar: ASSETS.avatarPriya,
        time: "2:00 PM",
        text: "Welcome aboard to 4 new teammates joining Product & Engineering this week!",
        reactions: [{ id: "o-1", label: ":)", count: 8, active: false }],
      },
    ],
  },
};

const CHANNEL_KEYS: ChannelKey[] = ["product", "design", "marketing", "sales", "people-ops"];

interface TabletMockupProps {
  parallaxX: MotionValue<number>;
  parallaxY: MotionValue<number>;
  onNotify: (msg: string) => void;
}

/**
 * Interactive Empulz Chat tablet mockup with 3D cursor tilt, live channel
 * switching, reaction toggling, and working message composer.
 */
export function TabletMockup({ parallaxX, parallaxY, onNotify }: TabletMockupProps) {
  const [activeNav, setActiveNav] = useState<string>("home");
  const [activeChannel, setActiveChannel] = useState<ChannelKey>("marketing");
  const [channels, setChannels] = useState<Record<ChannelKey, ChannelData>>(INITIAL_CHANNELS);
  const [draft, setDraft] = useState("");

  const tx = useTransform(parallaxX, [-1, 1], [-10, 14]);
  const ty = useTransform(parallaxY, [-1, 1], [-8, 10]);
  const rotateY = useTransform(parallaxX, [-1, 1], [-6, 6]);
  const rotateX = useTransform(parallaxY, [-1, 1], [5, -5]);

  const current = channels[activeChannel];

  const handleToggleReaction = (msgId: string, rxId: string) => {
    setChannels((prev) => {
      const ch = prev[activeChannel];
      return {
        ...prev,
        [activeChannel]: {
          ...ch,
          messages: ch.messages.map((m) => {
            if (m.id !== msgId || !m.reactions) return m;
            return {
              ...m,
              reactions: m.reactions.map((r) => {
                if (r.id !== rxId) return r;
                const nextActive = !r.active;
                return {
                  ...r,
                  active: nextActive,
                  count: r.count + (nextActive ? 1 : -1),
                };
              }),
            };
          }),
        },
      };
    });
  };

  const handleSend = (e?: FormEvent) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    const newMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      author: "You",
      avatar: ASSETS.avatarAkash,
      time: "Just now",
      text,
    };
    setChannels((prev) => ({
      ...prev,
      [activeChannel]: {
        ...prev[activeChannel],
        messages: [...prev[activeChannel].messages, newMsg],
      },
    }));
    setDraft("");
    onNotify(`Sent message to #${activeChannel}`);
  };

  return (
    <motion.div
      className="tablet-anchor"
      style={{ x: tx, y: ty }}
      initial={{ opacity: 0, x: 56, y: 24, scale: 0.94 }}
      animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
      transition={{ duration: 0.85, ease: [0.16, 1, 0.3, 1], delay: 0.25 }}
    >
      <motion.div
        className="tablet-device"
        style={{
          rotate: -4,
          rotateX,
          rotateY,
        }}
      >
        <img className="tablet-logo" src={ASSETS.empulzMark} alt="Empulz mark" />
        <p className="tablet-title">empulz Chat</p>

        <div className="tablet-ws-row">
          <img className="tablet-ws-circle" src={ASSETS.circleWorkspace} alt="" />
          <span className="tablet-ws-name">Empulz</span>
          <img className="tablet-ws-chevron" src={ASSETS.iconChevronLightSm} alt="" />
        </div>

        {/* Left nav */}
        <div className="tablet-sidebar-nav">
          {SIDEBAR_NAV.map((item) => {
            const isActive = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className="tablet-nav-item"
                onClick={() => setActiveNav(item.id)}
              >
                {isActive && (
                  <motion.span
                    layoutId="tablet-nav-pill"
                    className="tablet-nav-pill"
                    transition={{ type: "spring", stiffness: 450, damping: 32 }}
                  />
                )}
                <img className="tablet-nav-icon" src={item.icon} alt="" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Channels header */}
        <div className="tablet-channels-header">
          <span className="tablet-channels-left">
            <img className="tablet-nav-icon" src={ASSETS.iconChannels} alt="" />
            Channels
          </span>
          <img className="tablet-ws-chevron" src={ASSETS.iconChevronMuted} alt="" />
        </div>

        {/* Channel list */}
        <div className="tablet-channels-list">
          {CHANNEL_KEYS.map((key) => {
            const isActive = activeChannel === key;
            return (
              <button
                key={key}
                type="button"
                className="tablet-channel-btn"
                onClick={() => setActiveChannel(key)}
              >
                {isActive && (
                  <motion.span
                    layoutId="tablet-channel-pill"
                    className="tablet-nav-pill"
                    transition={{ type: "spring", stiffness: 450, damping: 32 }}
                  />
                )}
                <span>#</span>
                <span>{key}</span>
              </button>
            );
          })}
        </div>

        {/* Chat panel */}
        <div className="tablet-chat-panel">
          <div className="tablet-chat-header">
            <div>
              <p className="tablet-chat-title"># {current.name}</p>
              <p className="tablet-chat-subtitle">{current.subtitle}</p>
            </div>
            <div className="tablet-header-actions">
              <button
                type="button"
                className="tablet-action-btn"
                title="Start huddle"
                onClick={() => onNotify(`Started audio/video huddle in #${current.name}`)}
              >
                <img src={ASSETS.iconVideo} alt="Video meeting" />
              </button>
              <button
                type="button"
                className="tablet-action-btn"
                title="Search channel"
                onClick={() => onNotify(`Search opened for #${current.name}`)}
              >
                <img src={ASSETS.iconSearch} alt="Search" />
              </button>
              <button
                type="button"
                className="tablet-action-btn"
                title="View members"
                onClick={() => onNotify(`${current.members} active members in #${current.name}`)}
              >
                <img src={ASSETS.iconMembers} alt="Members" />
                <span>{current.members}</span>
              </button>
              <button
                type="button"
                className="tablet-action-btn"
                title="More options"
                onClick={() => onNotify(`Channel options for #${current.name}`)}
              >
                <img src={ASSETS.iconMore} alt="More" />
              </button>
            </div>
          </div>

          <div className="tablet-messages">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeChannel}
                style={{ display: "flex", flexDirection: "column", gap: "calc(11 * var(--u))" }}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2 }}
              >
                {current.messages.map((msg) => (
                  <div key={msg.id} className="tablet-msg">
                    <img className="tablet-avatar" src={msg.avatar} alt={msg.author} />
                    <div className="tablet-msg-body">
                      <div className="tablet-msg-meta">
                        <span className="tablet-msg-author">{msg.author}</span>
                        <span className="tablet-msg-time">{msg.time}</span>
                      </div>
                      <p className="tablet-msg-text">{msg.text}</p>

                      {msg.attachment && (
                        <button
                          type="button"
                          className="tablet-attachment"
                          onClick={() => onNotify(`Previewing ${msg.attachment!.name}`)}
                        >
                          <span className="tablet-pdf-badge">PDF</span>
                          <span style={{ textAlign: "left", minWidth: 0 }}>
                            <span className="tablet-att-name" style={{ display: "block" }}>
                              {msg.attachment.name}
                            </span>
                            <span className="tablet-att-size" style={{ display: "block" }}>
                              {msg.attachment.size}
                            </span>
                          </span>
                        </button>
                      )}

                      {msg.reactions && (
                        <div className="tablet-reactions">
                          {msg.reactions.map((rx) => (
                            <motion.button
                              key={rx.id}
                              type="button"
                              className={`tablet-reaction-pill${rx.active ? " tablet-reaction-pill--active" : ""}`}
                              whileTap={{ scale: 0.88 }}
                              onClick={() => handleToggleReaction(msg.id, rx.id)}
                            >
                              <span>{rx.label}</span>
                              {rx.count > 0 && <span>{rx.count}</span>}
                            </motion.button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </motion.div>
            </AnimatePresence>
          </div>

          <form className="tablet-composer" onSubmit={handleSend}>
            <input
              type="text"
              className="tablet-composer-input"
              placeholder={`Message #${current.name}...`}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-label={`Message #${current.name}`}
            />
            <div className="tablet-composer-bar">
              <div className="tablet-composer-tools">
                <img src={ASSETS.iconPlus} alt="" />
                <span>Aa</span>
                <img src={ASSETS.iconEmoji} alt="" />
                <img src={ASSETS.iconPaperclip} alt="" />
                <img src={ASSETS.iconSmile} alt="" />
              </div>
              <motion.button
                type="submit"
                className="tablet-send-btn"
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.9 }}
                aria-label="Send message"
              >
                <img src={ASSETS.iconSend} alt="" />
              </motion.button>
            </div>
          </form>
        </div>
      </motion.div>
    </motion.div>
  );
}
