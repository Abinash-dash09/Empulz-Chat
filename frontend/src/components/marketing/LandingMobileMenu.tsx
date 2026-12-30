import { useState } from "react";
import { ChevronDown, MoreHorizontal } from "lucide-react";
import { useDismiss } from "../../hooks/useDismiss";
import type { LandingTarget } from "../newyear/new-year-landing";

interface LandingMobileMenuProps {
  menus: ReadonlyArray<{
    name: string;
    items: ReadonlyArray<{ label: string; target: LandingTarget }>;
  }>;
  open: (target: LandingTarget) => void;
  /** Hides it where the page has room for the full navigation */
  className: string;
  panelClass: string;
}

const row =
  "flex min-h-11 w-full cursor-pointer items-center justify-between rounded-xl px-3 text-left hover:bg-current/10";

/** The landing page navigation behind three dots, for phones and tablets. */
export function LandingMobileMenu({ menus, open, className, panelClass }: LandingMobileMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useDismiss<HTMLElement>(isOpen, () => setIsOpen(false));
  const choose = (target: LandingTarget) => {
    setIsOpen(false);
    open(target);
  };

  return (
    <nav ref={ref} aria-label="Menu" className={`relative ${className}`}>
      <button
        type="button"
        aria-label="More"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        className="grid h-11 w-9 cursor-pointer place-items-center rounded-full"
      >
        <MoreHorizontal className="size-5" aria-hidden="true" />
      </button>
      {isOpen && (
        <div
          className={`absolute top-full right-0 z-30 mt-2 max-h-[75dvh] w-60 overflow-y-auto rounded-[22px] border p-2 text-[15px] shadow-xl backdrop-blur-xl ${panelClass}`}
        >
          {menus.map(({ name, items }) => (
            // Same name: opening one closes the others
            <details key={name} name="landing-menu" className="group">
              <summary className={`${row} list-none font-semi [&::-webkit-details-marker]:hidden`}>
                {name}
                <ChevronDown
                  className="size-4 transition-transform group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              {items.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => choose(item.target)}
                  className={`${row} pl-6 text-sm`}
                >
                  {item.label}
                </button>
              ))}
            </details>
          ))}
          <button type="button" onClick={() => choose("pricing")} className={`${row} font-semi`}>
            Pricing
          </button>
        </div>
      )}
    </nav>
  );
}
