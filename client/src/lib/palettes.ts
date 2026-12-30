/**
 * Palette registry and DOM/storage helpers (no React; unit-tested in jest).
 *
 * The CSS tokens live in client/src/index.css, one block per palette under
 * :root[data-palette="<id>"]. Ink & Copper is the default (:root). Ink Dark is
 * the only dark palette; it also sets the `dark` class on <html>.
 *
 * client/index.html carries a tiny inline script that mirrors resolvePalette()
 * so the first paint already has the right palette. A jest test keeps the ids,
 * storage key and fallback in that script in sync with this file.
 */

export const PALETTES = [
  { id: "ink-copper", label: "Ink & Copper", dark: false },
  { id: "linen-terracotta", label: "Linen & Terracotta", dark: false },
  { id: "forest-clay", label: "Forest & Clay", dark: false },
  { id: "ember-cool-gray", label: "Ember on Cool Gray", dark: false },
  { id: "ink-dark", label: "Ink Dark", dark: true },
] as const;

export type PaletteId = (typeof PALETTES)[number]["id"];

export const DEFAULT_PALETTE: PaletteId = "ink-copper";
/** Palette used when the OS asks for a dark color scheme and the user has not picked one. */
export const OS_DARK_PALETTE: PaletteId = "ink-dark";
export const PALETTE_STORAGE_KEY = "circletube.palette";

export function isPaletteId(value: unknown): value is PaletteId {
  return PALETTES.some((p) => p.id === value);
}

export function isDarkPalette(id: PaletteId): boolean {
  return PALETTES.some((p) => p.id === id && p.dark);
}

/** The palette to show when the user has not picked one: follows the OS color scheme. */
export function systemPalette(prefersDark: boolean): PaletteId {
  return prefersDark ? OS_DARK_PALETTE : DEFAULT_PALETTE;
}

/** An explicit, valid stored pick always wins; otherwise follow the OS. */
export function resolvePalette(stored: unknown, prefersDark: boolean): PaletteId {
  return isPaletteId(stored) ? stored : systemPalette(prefersDark);
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    // Access can throw (blocked storage, privacy modes); treat as "no choice".
    return null;
  }
}

/** The user's explicit pick, or null when none is stored (or storage is unavailable). */
export function readStoredPalette(storage: StorageLike | null = defaultStorage()): PaletteId | null {
  try {
    const value = storage?.getItem(PALETTE_STORAGE_KEY);
    return isPaletteId(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Persist an explicit pick, or clear it with null so the OS fallback applies again.
 * Returns whether the change was stored.
 */
export function writeStoredPalette(
  id: PaletteId | null,
  storage: StorageLike | null = defaultStorage(),
): boolean {
  try {
    if (!storage) return false;
    if (id === null) storage.removeItem(PALETTE_STORAGE_KEY);
    else storage.setItem(PALETTE_STORAGE_KEY, id);
    return true;
  } catch {
    // Persisting is best-effort; the palette still applies for this page load.
    return false;
  }
}

/** Apply a palette to the document: data attribute for the tokens, `dark` class for dark: variants. */
export function applyPalette(id: PaletteId, root: HTMLElement = document.documentElement): void {
  root.setAttribute("data-palette", id);
  root.classList.toggle("dark", isDarkPalette(id));
}
