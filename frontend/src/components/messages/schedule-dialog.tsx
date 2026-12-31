import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";

const ROW_HEIGHT = 40;
/** How far the wheel turns from one row to the next */
const ROW_ANGLE = Math.PI / 9;
const RADIUS = ROW_HEIGHT / ROW_ANGLE;
const WHEEL_HEIGHT = Math.round(RADIUS * 2);
const DAYS_AHEAD = 365;
const MINUTE_STEP = 5;

const HOURS = Array.from({ length: 12 }, (_, i) => String(i + 1));
const MINUTES = Array.from({ length: 60 / MINUTE_STEP }, (_, i) =>
  String(i * MINUTE_STEP).padStart(2, "0"),
);
const PERIODS = ["AM", "PM"];

/** Draws the rows as if they lay on a drum. Rows on its back are hidden. */
function drawWheel(list: HTMLElement) {
  const position = list.scrollTop / ROW_HEIGHT;
  Array.from(list.children).forEach((child, index) => {
    const row = child as HTMLElement;
    const distance = index - position;
    const angle = distance * ROW_ANGLE;
    const isFront = Math.abs(angle) < Math.PI / 2;
    row.style.visibility = isFront ? "" : "hidden";
    if (!isFront) return;
    row.style.opacity = String(Math.abs(distance) < 0.5 ? 1 : Math.cos(angle) * 0.6);
    row.style.transform = `translateY(${RADIUS * Math.sin(angle) - distance * ROW_HEIGHT}px) perspective(500px) rotateX(${-angle}rad)`;
  });
}

function Wheel({
  label,
  options,
  index,
  onChange,
  className,
}: {
  label: string;
  options: readonly string[];
  index: number;
  onChange: (index: number) => void;
  className: string;
}) {
  const id = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [startIndex] = useState(index);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = startIndex * ROW_HEIGHT;
    drawWheel(list);
  }, [startIndex]);

  const scrollTo = (target: number) => {
    const row = Math.max(0, Math.min(options.length - 1, target));
    listRef.current?.scrollTo?.({ top: row * ROW_HEIGHT, behavior: "smooth" });
    onChange(row);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 7, PageUp: -7 }[event.key];
    if (!step) return;
    event.preventDefault();
    scrollTo(index + step);
  };

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label={label}
      aria-activedescendant={`${id}-${index}`}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onScroll={(event) => {
        const list = event.currentTarget;
        drawWheel(list);
        const row = Math.round(list.scrollTop / ROW_HEIGHT);
        if (row !== index && row >= 0 && row < options.length) onChange(row);
      }}
      style={{ height: WHEEL_HEIGHT, paddingBlock: (WHEEL_HEIGHT - ROW_HEIGHT) / 2 }}
      className={`[scrollbar-width:none] relative snap-y snap-mandatory overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${className}`}
    >
      {options.map((option, row) => (
        <div
          key={option}
          id={`${id}-${row}`}
          role="option"
          aria-selected={row === index}
          onClick={() => scrollTo(row)}
          style={{ height: ROW_HEIGHT }}
          className="flex cursor-pointer snap-center items-center justify-center text-xl whitespace-nowrap tabular-nums text-text select-none"
        >
          {option}
        </div>
      ))}
    </div>
  );
}

function dayLabel(day: Date, offset: number): string {
  if (offset === 0) return "Today";
  return day
    .toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })
    .replace(",", "");
}

interface ScheduleDialogProps {
  isSubmitting: boolean;
  onSchedule: (date: Date) => void;
  onClose: () => void;
}

/** Picks the day and time of a scheduled message on scrolling wheels. */
export function ScheduleDialog({ isSubmitting, onSchedule, onClose }: ScheduleDialogProps) {
  const [{ today, days, start }] = useState(() => {
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    // At least 15 minutes from now, on the next full step
    const stepMs = MINUTE_STEP * 60_000;
    const first = new Date(Math.ceil((now.getTime() + 15 * 60_000) / stepMs) * stepMs);
    return {
      today: midnight,
      days: Array.from({ length: DAYS_AHEAD }, (_, i) =>
        dayLabel(new Date(now.getFullYear(), now.getMonth(), now.getDate() + i), i),
      ),
      start: {
        day: first.getDate() === now.getDate() ? 0 : 1,
        hour: (first.getHours() + 11) % 12,
        minute: first.getMinutes() / MINUTE_STEP,
        period: first.getHours() < 12 ? 0 : 1,
      },
    };
  });
  const [picked, setPicked] = useState(start);
  const [isPast, setIsPast] = useState(false);

  const pick = (part: keyof typeof start) => (index: number) => {
    setIsPast(false);
    setPicked((current) => ({ ...current, [part]: index }));
  };

  const submit = () => {
    const date = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() + picked.day,
      ((picked.hour + 1) % 12) + picked.period * 12,
      picked.minute * MINUTE_STEP,
    );
    if (date.getTime() <= Date.now()) {
      setIsPast(true);
      return;
    }
    onSchedule(date);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-sm border-[var(--glass-edge)] bg-[var(--glass-card)] p-4 backdrop-blur-2xl sm:p-5">
        <DialogTitle>Schedule message</DialogTitle>
        <DialogDescription className="mt-1">
          {days[picked.day]} at {HOURS[picked.hour]}:{MINUTES[picked.minute]}{" "}
          {PERIODS[picked.period]}
        </DialogDescription>
        <div className="relative my-3">
          <div
            aria-hidden="true"
            style={{ height: ROW_HEIGHT }}
            className="absolute inset-x-0 top-1/2 -translate-y-1/2 border-y border-[var(--border-subtle)]"
          />
          <div className="flex">
            <Wheel
              label="Day"
              options={days}
              index={picked.day}
              onChange={pick("day")}
              className="flex-[2.4]"
            />
            <Wheel
              label="Hour"
              options={HOURS}
              index={picked.hour}
              onChange={pick("hour")}
              className="flex-1"
            />
            <Wheel
              label="Minute"
              options={MINUTES}
              index={picked.minute}
              onChange={pick("minute")}
              className="flex-1"
            />
            <Wheel
              label="AM or PM"
              options={PERIODS}
              index={picked.period}
              onChange={pick("period")}
              className="flex-1"
            />
          </div>
        </div>
        {isPast && (
          <p role="alert" className="mb-2 text-center text-xs font-medium text-danger">
            That time has passed. Choose a later one.
          </p>
        )}
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose} className="flex-1">
            Cancel
          </Button>
          <Button isLoading={isSubmitting} onClick={submit} className="flex-1">
            Schedule
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
