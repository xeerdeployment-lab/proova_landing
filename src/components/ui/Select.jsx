import { Check, ChevronDown } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import cx from "../../lib/cx";

// Styled replacement for a native <select>. The list is portalled to <body> so
// containers with overflow-hidden (cards, tables) never clip it.
export default function Select({ value, onChange, options, label, className = "" }) {
  const id = useId();
  const buttonRef = useRef(null);
  const listRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [rect, setRect] = useState(null);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const selected = options[selectedIndex];

  const place = useCallback(() => {
    const box = buttonRef.current?.getBoundingClientRect();
    if (!box) return;
    const listHeight = Math.min(options.length * 40 + 12, 288);
    const dropUp = box.bottom + listHeight + 8 > window.innerHeight && box.top > listHeight + 8;
    setRect({ left: box.left, width: box.width, top: dropUp ? box.top - listHeight - 6 : box.bottom + 6 });
  }, [options.length]);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => {
      if (!buttonRef.current?.contains(event.target) && !listRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      document.removeEventListener("pointerdown", close);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, place]);

  useEffect(() => {
    if (open) listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const openList = () => {
    setActive(selectedIndex);
    setOpen(true);
  };

  const choose = (index) => {
    const option = options[index];
    if (option && option.value !== value) onChange(option.value);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onKeyDown = (event) => {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
        event.preventDefault();
        openList();
      }
      return;
    }
    if (event.key === "ArrowDown") setActive((index) => Math.min(options.length - 1, index + 1));
    else if (event.key === "ArrowUp") setActive((index) => Math.max(0, index - 1));
    else if (event.key === "Home") setActive(0);
    else if (event.key === "End") setActive(options.length - 1);
    else if (event.key === "Enter" || event.key === " ") choose(active);
    else if (event.key === "Escape" || event.key === "Tab") {
      setOpen(false);
      return;
    } else return;
    event.preventDefault();
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
        className={cx("field flex items-center justify-between gap-2 text-left", open && "border-accent/70", className)}
      >
        <span className="truncate text-snow">{selected?.label}</span>
        <ChevronDown size={16} aria-hidden="true" className={cx("shrink-0 text-mist transition-transform duration-200", open && "rotate-180 text-mint")} />
      </button>
      {open && rect
        ? createPortal(
            <ul
              ref={listRef}
              id={`${id}-list`}
              role="listbox"
              aria-label={label}
              style={{ position: "fixed", top: rect.top, left: rect.left, width: rect.width }}
              className="z-[100] max-h-72 overflow-y-auto rounded-xl border border-white/10 bg-raised p-1.5 text-sm shadow-[0_18px_40px_-12px_rgba(0,0,0,0.7)]"
            >
              {options.map((option, index) => {
                const isSelected = index === selectedIndex;
                return (
                  <li
                    key={option.value}
                    id={`${id}-${index}`}
                    data-index={index}
                    role="option"
                    aria-selected={isSelected}
                    onPointerEnter={() => setActive(index)}
                    onClick={() => choose(index)}
                    className={cx(
                      "flex cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 transition-colors",
                      index === active ? "bg-white/[0.06] text-snow" : "text-mist",
                      isSelected && "font-medium text-mint",
                    )}
                  >
                    <span className="truncate">{option.label}</span>
                    {isSelected ? <Check size={15} aria-hidden="true" className="shrink-0 text-mint" /> : null}
                  </li>
                );
              })}
            </ul>,
            document.body,
          )
        : null}
    </>
  );
}
