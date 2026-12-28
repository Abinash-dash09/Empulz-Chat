import { useEffect, useRef } from "react";
import { useCelebrationStore } from "../../lib/celebrations";

const FINALE_MS = 5200;
const LAUNCH_MS = 6200;
const TOTAL_MS = 9000;
const FADE_MS = 700;
const GRAVITY = 70;
const MAX_SPARKS = 2600;
const EMBER_GOLD = "#ffc35a";

/** Kinds of real shells: round, long golden trails, drooping branches, a ring, crackling end. */
const SHELLS = ["peony", "peony", "chrysanthemum", "willow", "ring", "crackle"] as const;
type Shell = (typeof SHELLS)[number];

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  drag: number;
  weight: number;
  color: string;
  twinkles: boolean;
  crackles: boolean;
}

interface Rocket {
  x: number;
  y: number;
  vx: number;
  vy: number;
  burstY: number;
}

const between = (min: number, max: number) => min + Math.random() * (max - min);
const pickFrom = <T,>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)]!;

/** Soft round light in one colour, white in the middle; drawing it is much cheaper than a shadow. */
function makeGlow(color: string): HTMLCanvasElement {
  const glow = document.createElement("canvas");
  glow.width = glow.height = 64;
  const context = glow.getContext("2d");
  if (context) {
    const light = context.createRadialGradient(32, 32, 0, 32, 32, 32);
    light.addColorStop(0, "#ffffff");
    light.addColorStop(0.12, color);
    light.addColorStop(0.4, `${color}44`);
    light.addColorStop(1, `${color}00`);
    context.fillStyle = light;
    context.fillRect(0, 0, 64, 64);
  }
  return glow;
}

/** Fireworks over the chat after a greeting such as "Happy New Year". Clicks go through it. */
export function Fireworks() {
  const colors = useCelebrationStore((s) => s.colors);
  const stop = useCelebrationStore((s) => s.stop);
  const skyRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Leaving the channel ends it, so it doesn't play in the next one
  useEffect(() => stop, [stop]);

  useEffect(() => {
    if (!colors) return;
    const sky = skyRef.current;
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (
      !sky ||
      !canvas ||
      !context ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true
    ) {
      stop();
      return;
    }

    const scale = Math.min(window.devicePixelRatio || 1, 1.5);
    const { width, height } = canvas.getBoundingClientRect();
    canvas.width = width * scale;
    canvas.height = height * scale;
    context.scale(scale, scale);
    context.lineCap = "round";

    const glows = new Map([...colors, EMBER_GOLD, "#ffffff"].map((c) => [c, makeGlow(c)]));
    const rockets: Rocket[] = [];
    let sparks: Spark[] = [];
    const startedAt = performance.now();
    let last = startedAt;
    let nextLaunch = startedAt;
    let frame = 0;

    const drawGlow = (x: number, y: number, radius: number, color: string, alpha: number) => {
      context.globalAlpha = Math.max(0, Math.min(alpha, 1));
      context.drawImage(glows.get(color)!, x - radius, y - radius, radius * 2, radius * 2);
    };

    const addSpark = (spark: Partial<Spark> & Pick<Spark, "x" | "y" | "vx" | "vy" | "color">) => {
      if (sparks.length >= MAX_SPARKS) return;
      sparks.push({
        age: 0,
        life: 1,
        size: 1.5,
        drag: 2,
        weight: 1,
        twinkles: false,
        crackles: false,
        ...spark,
      });
    };

    const burst = (x: number, y: number) => {
      const shell: Shell = pickFrom(SHELLS);
      const reach = Math.min(width, height) * between(0.26, 0.4);
      const outer = shell === "willow" ? EMBER_GOLD : pickFrom(colors);
      const inner = shell === "chrysanthemum" ? EMBER_GOLD : pickFrom(colors);
      const isLong = shell === "willow" || shell === "chrysanthemum";
      const count = shell === "ring" ? 70 : isLong ? 110 : 170;
      const drag = isLong ? 1.5 : 2.4;
      const tilt = between(0.25, 0.6);
      const turn = between(0, Math.PI);

      // The flash that lights up the sky
      drawGlow(x, y, reach * 1.1, "#ffffff", 0.55);
      drawGlow(x, y, reach * 1.8, outer, 0.35);

      for (let i = 0; i < count; i += 1) {
        const angle = Math.random() * Math.PI * 2;
        let dx: number;
        let dy: number;
        if (shell === "ring") {
          const ringX = Math.cos(angle);
          const ringY = Math.sin(angle) * tilt;
          dx = ringX * Math.cos(turn) - ringY * Math.sin(turn);
          dy = ringX * Math.sin(turn) + ringY * Math.cos(turn);
        } else {
          // A shell is a ball: directions are even in space, seen from the front
          const flat = Math.sqrt(1 - between(-1, 1) ** 2);
          dx = Math.cos(angle) * flat;
          dy = Math.sin(angle) * flat;
        }
        const isInner = shell === "peony" && i % 3 === 0;
        const speed = reach * drag * (isInner ? between(0.4, 0.5) : between(0.88, 1.04));
        addSpark({
          x,
          y,
          vx: dx * speed,
          vy: dy * speed,
          color: isInner || (isLong && i % 4 === 0) ? inner : outer,
          life: shell === "willow" ? between(2, 2.9) : isLong ? between(1.6, 2.2) : between(1, 1.7),
          size: isLong ? between(0.9, 1.5) : between(1.3, 2.1),
          drag,
          weight: shell === "willow" ? 1.5 : 1,
          twinkles: Math.random() < 0.35,
          crackles: shell === "crackle" && i % 2 === 0,
        });
      }
    };

    const launch = () => {
      const burstY = height * between(0.14, 0.42);
      const flight = between(0.75, 1.05);
      rockets.push({
        x: width * between(0.14, 0.86),
        y: height,
        vx: between(-35, 35),
        // Slows down on the way up and bursts when it is nearly still
        vy: (-2 * (height - burstY)) / flight,
        burstY,
      });
    };

    const draw = (now: number) => {
      const elapsed = now - startedAt;
      // A tab that was in the background must not jump ahead
      const dt = Math.min(Math.max(now - last, 0) / 1000, 0.04);
      last = now;
      if (elapsed > TOTAL_MS) {
        stop();
        return;
      }
      const shown = Math.min(1, elapsed / FADE_MS, (TOTAL_MS - elapsed) / FADE_MS);
      sky.style.opacity = String(Math.max(0, shown));

      if (elapsed < LAUNCH_MS && now >= nextLaunch) {
        launch();
        const isFinale = elapsed > FINALE_MS;
        if (isFinale || Math.random() < 0.3) launch();
        nextLaunch = now + (isFinale ? between(90, 170) : between(320, 700));
      }

      // What was drawn before fades instead of being wiped: this leaves the light trails
      context.globalCompositeOperation = "destination-out";
      context.globalAlpha = 1 - Math.exp(-6.5 * dt);
      context.fillRect(0, 0, width, height);
      context.globalCompositeOperation = "lighter";

      for (let i = rockets.length - 1; i >= 0; i -= 1) {
        const rocket = rockets[i]!;
        const rise = Math.max(0.12, (rocket.y - rocket.burstY) / (height - rocket.burstY));
        const fromX = rocket.x;
        const fromY = rocket.y;
        rocket.x += rocket.vx * dt;
        rocket.y += rocket.vy * Math.sqrt(rise) * dt;
        context.strokeStyle = EMBER_GOLD;
        context.globalAlpha = 0.7;
        context.lineWidth = 1.6;
        context.beginPath();
        context.moveTo(fromX, fromY);
        context.lineTo(rocket.x, rocket.y);
        context.stroke();
        drawGlow(rocket.x, rocket.y, 6, EMBER_GOLD, 0.8);
        for (let n = 0; n < 2; n += 1) {
          addSpark({
            x: rocket.x + between(-1, 1),
            y: rocket.y,
            vx: between(-14, 14),
            vy: between(20, 90),
            color: EMBER_GOLD,
            life: between(0.25, 0.6),
            size: between(0.6, 1.1),
          });
        }
        if (rocket.y <= rocket.burstY + 3) {
          rockets.splice(i, 1);
          burst(rocket.x, rocket.y);
        }
      }

      const crackling: Spark[] = [];
      sparks = sparks.filter((s) => {
        s.age += dt;
        if (s.age < s.life) return true;
        if (s.crackles) crackling.push(s);
        return false;
      });
      for (const s of crackling) {
        for (let n = 0; n < 3; n += 1) {
          // Starts a little beside the old spark: separate glitter, not lines from one point
          addSpark({
            x: s.x + between(-14, 14),
            y: s.y + between(-14, 14),
            vx: between(-12, 12),
            vy: between(-12, 12),
            color: "#ffffff",
            life: between(0.1, 0.5),
            size: between(0.5, 0.9),
            drag: 4,
            twinkles: true,
          });
        }
      }

      for (const s of sparks) {
        const fromX = s.x;
        const fromY = s.y;
        const slow = Math.exp(-s.drag * dt);
        s.vx *= slow;
        s.vy = s.vy * slow + GRAVITY * s.weight * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;

        const done = s.age / s.life;
        const flicker = s.twinkles && done > 0.45 ? between(0.15, 1.2) : 1;
        const alpha = Math.min(1, (1 - done ** 2.2) * flicker);
        // White-hot at first, then its own colour
        context.strokeStyle = done < 0.1 ? "#ffffff" : s.color;
        context.globalAlpha = alpha;
        context.lineWidth = s.size;
        context.beginPath();
        context.moveTo(fromX, fromY);
        context.lineTo(s.x, s.y);
        context.stroke();
        drawGlow(s.x, s.y, s.size * 3.6, s.color, alpha * 0.75);
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [colors, stop]);

  if (!colors) return null;
  return (
    // Dark even in light mode: light only looks like light against a night sky
    <div
      ref={skyRef}
      aria-hidden="true"
      data-testid="fireworks"
      style={{ opacity: 0 }}
      className="pointer-events-none absolute inset-0 z-40 overflow-hidden rounded-[inherit] bg-gradient-to-b from-[#050716]/80 via-[#070817]/70 to-[#0d0a22]/35"
    >
      <canvas ref={canvasRef} className="h-full w-full" />
    </div>
  );
}
