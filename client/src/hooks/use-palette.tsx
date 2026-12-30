import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  PALETTE_STORAGE_KEY,
  PaletteId,
  applyPalette,
  readStoredPalette,
  resolvePalette,
  systemPalette,
  writeStoredPalette,
} from "@/lib/palettes";

const DARK_QUERY = "(prefers-color-scheme: dark)";

function osPrefersDark(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(DARK_QUERY).matches
    : false;
}

type PaletteContextType = {
  /** The palette currently applied (the explicit pick, or the OS fallback). */
  palette: PaletteId;
  /** The user's explicit pick, or null while following the OS. */
  explicitPalette: PaletteId | null;
  /** The palette the OS color scheme would give right now. */
  devicePalette: PaletteId;
  /** True when the last choice could not be saved or cleared and lasts only until reload. */
  persistenceFailed: boolean;
  /** Pick a palette. An explicit pick always wins over the OS. Returns whether it was saved. */
  setPalette: (id: PaletteId) => boolean;
  /** Forget the pick and follow the OS color scheme again. Returns whether storage was cleared. */
  resetPalette: () => boolean;
};

const PaletteContext = createContext<PaletteContextType | null>(null);

export function PaletteProvider({ children }: { children: ReactNode }) {
  const [explicitPalette, setExplicit] = useState<PaletteId | null>(() => readStoredPalette());
  const [persistenceFailed, setPersistenceFailed] = useState(false);
  const [prefersDark, setPrefersDark] = useState<boolean>(() => osPrefersDark());

  const palette = resolvePalette(explicitPalette, prefersDark);
  const devicePalette = systemPalette(prefersDark);

  // Keep <html> in step with the resolved palette. The inline script in index.html
  // already did this before first paint; this covers later changes.
  useEffect(() => {
    applyPalette(palette);
  }, [palette]);

  // Follow live OS changes (only matters while there is no explicit pick).
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(DARK_QUERY);
    const onChange = (e: MediaQueryListEvent) => setPrefersDark(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  // Pick up a choice made in another tab.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === PALETTE_STORAGE_KEY) {
        setExplicit(readStoredPalette());
        setPersistenceFailed(false);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setPalette = useCallback((id: PaletteId) => {
    const saved = writeStoredPalette(id);
    setExplicit(id);
    setPersistenceFailed(!saved);
    return saved;
  }, []);

  const resetPalette = useCallback(() => {
    const cleared = writeStoredPalette(null);
    setExplicit(null);
    setPersistenceFailed(!cleared);
    return cleared;
  }, []);

  const value = useMemo(
    () => ({ palette, explicitPalette, devicePalette, persistenceFailed, setPalette, resetPalette }),
    [palette, explicitPalette, devicePalette, persistenceFailed, setPalette, resetPalette],
  );

  return <PaletteContext.Provider value={value}>{children}</PaletteContext.Provider>;
}

export function usePalette(): PaletteContextType {
  const ctx = useContext(PaletteContext);
  if (!ctx) throw new Error("usePalette must be used within a PaletteProvider");
  return ctx;
}
