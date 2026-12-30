import { KeyboardEvent, RefObject, useId, useRef } from "react";
import { Check } from "lucide-react";
import { usePalette } from "@/hooks/use-palette";
import { PALETTES, PaletteId } from "@/lib/palettes";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

export const PALETTE_MENU_ITEM_FOCUS =
  "data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[hsl(var(--primary-text))]";

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--primary-text))]";
/** Preview colors come from the same CSS blocks as the active palette. */
function PaletteSwatch({ id }: { id: PaletteId }) {
  return (
    <span
      aria-hidden="true"
      data-palette-swatch={id}
      className="inline-flex h-8 w-full shrink-0 items-center gap-1 rounded-md border border-[hsl(var(--muted-foreground))] bg-background px-2"
    >
      <span className="h-4 w-4 rounded-full bg-primary" />
      <span className="h-4 w-4 rounded-full bg-[hsl(var(--follower-ring-1))]" />
      <span className="h-4 w-4 rounded-full bg-foreground" />
    </span>
  );
}

type PickerOption = {
  id: PaletteId | null;
  key: string;
  label: string;
  preview: PaletteId;
};

export function PalettePicker() {
  const { explicitPalette, devicePalette, persistenceFailed, setPalette, resetPalette } = usePalette();
  const descriptionId = useId();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const deviceLabel = PALETTES.find((p) => p.id === devicePalette)?.label;

  const options: PickerOption[] = [
    { id: null, key: "system", label: "Follow device setting", preview: devicePalette },
    ...PALETTES.map((p) => ({ id: p.id, key: p.id, label: p.label, preview: p.id })),
  ];

  const choose = (option: PickerOption) => {
    if (option.id === null) resetPalette();
    else setPalette(option.id);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        next = (index + 1) % options.length;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        next = (index - 1 + options.length) % options.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = options.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    choose(options[next]);
    refs.current[next]?.focus();
  };

  return (
    <div className="space-y-4">
      <p id={descriptionId} className="text-sm text-muted-foreground" aria-live="polite">
        {persistenceFailed
          ? "This choice applies only until you reload the page because your browser didn't allow saving it."
          : explicitPalette === null
            ? "Following your device's light or dark setting. Choose a specific palette to keep using it in this browser."
            : "Your choice is saved in this browser."}
      </p>
      <div
        role="radiogroup"
        aria-label="Color palette"
        aria-describedby={descriptionId}
        className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2 sm:grid-cols-3"
      >
        {options.map((p, index) => {
          const selected = p.id === explicitPalette;
          const hintId = `${descriptionId}-${p.key}`;
          return (
            <button
              key={p.key}
              ref={(el) => {
                refs.current[index] = el;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={p.label}
              aria-describedby={p.id === null ? hintId : undefined}
              tabIndex={selected ? 0 : -1}
              data-testid={`palette-option-${p.key}`}
              onClick={() => choose(p)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={cn(
                "flex flex-col gap-2 rounded-lg border-2 p-3 text-left text-card-foreground transition-colors",
                selected ? "border-[hsl(var(--primary-text))] bg-card" : "border-border bg-card hover:bg-accent",
                FOCUS,
              )}
            >
              <PaletteSwatch id={p.preview} />
              <span className="flex w-full items-start justify-between gap-2 text-sm font-medium">
                <span>{p.label}</span>
                {selected && <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-primary-text" />}
              </span>
              {p.id === null && (
                <span id={hintId} className="text-xs text-muted-foreground">
                  Currently {deviceLabel}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Dialog opened by the "Color palette" item in the navigation bar's user menu. */
export function PaletteDialog({
  open,
  onOpenChange,
  returnFocusRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusRef: RefObject<HTMLButtonElement>;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={contentRef}
        className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto p-4 sm:p-6 z-[60]"
        onOpenAutoFocus={(event) => {
          const selected = contentRef.current?.querySelector<HTMLButtonElement>(
            '[role="radio"][aria-checked="true"]',
          );
          if (selected) {
            event.preventDefault();
            selected.focus();
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Color palette</DialogTitle>
          <DialogDescription>Choose the colors used across Circletube.</DialogDescription>
        </DialogHeader>
        <PalettePicker />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--primary-text))]"
          >
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
