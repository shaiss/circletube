/**
 * Palette guard: parses client/src/index.css and checks WCAG 2.x contrast for every
 * palette, so a token edit that drops a text pair under AA fails CI.
 * Also keeps the pre-hydration script in client/index.html in step with the registry.
 */

import fs from "fs";
import path from "path";
import {
  DEFAULT_PALETTE,
  OS_DARK_PALETTE,
  PALETTES,
  PALETTE_STORAGE_KEY,
  isPaletteId,
  readStoredPalette,
  resolvePalette,
  writeStoredPalette,
} from "../../../client/src/lib/palettes";

const root = path.resolve(__dirname, "../../..");
const css = fs.readFileSync(path.join(root, "client/src/index.css"), "utf8");
const html = fs.readFileSync(path.join(root, "client/index.html"), "utf8");
const tailwind = fs.readFileSync(path.join(root, "tailwind.config.ts"), "utf8");

/** Opening tag of an inline (non-module, no src) script, any case, attributes allowed. */
const INLINE_SCRIPT_OPEN = /<script(?![^>]*\bsrc\s*=)[^>]*>/i;

/** Body of the first inline script in an HTML document. */
function inlineScript(source: string): string {
  const open = INLINE_SCRIPT_OPEN.exec(source);
  if (!open) return "";
  const start = open.index + open[0].length;
  const end = source.slice(start).search(/<\/script\s*>/i);
  return end < 0 ? "" : source.slice(start, start + end);
}

type Rgb = [number, number, number];

/** Declarations of the first rule whose selector list contains `needle`. */
function tokensFor(needle: string): Record<string, string> {
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^}]*)\}/g);
  for (const [, selector, body] of rules) {
    if (selector.includes(needle)) {
      const out: Record<string, string> = {};
      for (const [, name, value] of body.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) out[name] = value.trim();
      return out;
    }
  }
  throw new Error(`no CSS rule for ${needle}`);
}

function hslToRgb(triplet: string): Rgb {
  const m = triplet.match(/^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/);
  if (!m) throw new Error(`not an HSL triplet: ${triplet}`);
  const h = Number(m[1]) / 360;
  const s = Number(m[2]) / 100;
  const l = Number(m[3]) / 100;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return s === 0
    ? [l * 255, l * 255, l * 255]
    : [hue(h + 1 / 3) * 255, hue(h) * 255, hue(h - 1 / 3) * 255];
}

const toHex = (rgb: Rgb) =>
  "#" + rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("").toUpperCase();

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** `fg` at `alpha` over `bg`, as the browser composites hsl(var(--x) / alpha). */
const over = (fg: Rgb, bg: Rgb, alpha: number): Rgb =>
  fg.map((c, i) => c * alpha + bg[i] * (1 - alpha)) as Rgb;

const selectorFor = (id: string) => `[data-palette="${id}"]`;
const AA_TEXT = 4.5;
const AA_UI = 3;

describe("palette CSS contrast (WCAG 2.x)", () => {
  const alpha = Number(tokensFor(":root")["flair-tint-alpha"]);

  it("defines exactly the registered palettes and the role-label tint alpha is 16%", () => {
    const ids = [...css.matchAll(/:root\[data-palette="([\w-]+)"\]/g)].map((m) => m[1]);
    expect([...new Set(ids)].sort()).toEqual(PALETTES.map((p) => p.id).sort());
    // A duplicated selector would let a later rule override tokens without being checked
    // (tokensFor reads the first matching rule, the browser applies the last).
    expect(ids.length).toBe(new Set(ids).size);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    expect(alpha).toBe(0.16);
  });

  it("makes Ink & Copper the :root default", () => {
    expect(DEFAULT_PALETTE).toBe("ink-copper");
    const rootSelector = css.match(/(:root,\s*:root\[data-palette="ink-copper"\])\s*\{/);
    expect(rootSelector).not.toBeNull();
  });

  it("uses the agreed Linen muted text color", () => {
    const t = tokensFor(selectorFor("linen-terracotta"));
    expect(toHex(hslToRgb(t["muted-foreground"]))).toBe("#746960");
  });

  describe.each(PALETTES.map((p) => [p.id, p.label] as const))("%s (%s)", (id) => {
    const t = tokensFor(selectorFor(id));
    const c = (name: string) => hslToRgb(t[name]);

    it("defines every shadcn token", () => {
      for (const name of [
        "background", "foreground", "card", "card-foreground", "popover", "popover-foreground",
        "primary", "primary-foreground", "primary-text", "secondary", "secondary-foreground",
        "muted", "muted-foreground", "accent", "accent-foreground", "destructive",
        "destructive-foreground", "border", "input", "ring", "sidebar", "sidebar-foreground",
        "sidebar-primary", "sidebar-primary-foreground", "sidebar-accent",
        "sidebar-accent-foreground", "sidebar-border", "sidebar-ring",
        "follower-ring-1", "follower-ring-2", "follower-ring-3",
        "flair-fg-1", "flair-fg-2", "flair-fg-3",
      ]) {
        expect(t[name]).toBeDefined();
      }
    });

    it("muted text is distinct from body text", () => {
      expect(t["muted-foreground"]).not.toBe(t["foreground"]);
    });

    it("body text passes AA on background, card and popover", () => {
      expect(ratio(c("foreground"), c("background"))).toBeGreaterThanOrEqual(AA_TEXT);
      expect(ratio(c("card-foreground"), c("card"))).toBeGreaterThanOrEqual(AA_TEXT);
      expect(ratio(c("popover-foreground"), c("popover"))).toBeGreaterThanOrEqual(AA_TEXT);
      expect(ratio(c("foreground"), c("muted"))).toBeGreaterThanOrEqual(AA_TEXT);
    });

    it("muted text passes AA on background, card and muted", () => {
      expect(ratio(c("muted-foreground"), c("background"))).toBeGreaterThanOrEqual(AA_TEXT);
      expect(ratio(c("muted-foreground"), c("card"))).toBeGreaterThanOrEqual(AA_TEXT);
      expect(ratio(c("muted-foreground"), c("muted"))).toBeGreaterThanOrEqual(AA_TEXT);
    });

    it("primary and destructive pairs pass", () => {
      expect(ratio(c("primary-foreground"), c("primary"))).toBeGreaterThanOrEqual(AA_TEXT);
      expect(ratio(c("primary-text"), c("background"))).toBeGreaterThanOrEqual(AA_TEXT);
      expect(ratio(c("primary-text"), c("card"))).toBeGreaterThanOrEqual(AA_TEXT);
      expect(ratio(c("destructive-foreground"), c("destructive"))).toBeGreaterThanOrEqual(AA_TEXT);
      expect(ratio(c("destructive"), c("background"))).toBeGreaterThanOrEqual(AA_TEXT);
      expect(ratio(c("destructive"), c("card"))).toBeGreaterThanOrEqual(AA_TEXT);
      // Non-text UI: button fill and focus ring against the page and card.
      expect(ratio(c("primary"), c("card"))).toBeGreaterThanOrEqual(AA_UI);
      expect(ratio(c("primary"), c("background"))).toBeGreaterThanOrEqual(AA_UI);
      expect(ratio(c("ring"), c("background"))).toBeGreaterThanOrEqual(AA_UI);
      expect(ratio(c("ring"), c("card"))).toBeGreaterThanOrEqual(AA_UI);
    });

    it("pins the Linen text-safe primary to #A04925", () => {
      if (id === "linen-terracotta") expect(toHex(hslToRgb(t["primary-text"]))).toBe("#A04925");
    });

    it.each([0.05, 0.1])("text-safe primary passes AA on a primary tint of %s over background and card", (a) => {
      // e.g. the nav avatar initial: text-primary-text on bg-primary/5.
      for (const base of ["background", "card"]) {
        const tint = over(c("primary"), c(base), a);
        expect(ratio(c("primary-text"), tint)).toBeGreaterThanOrEqual(AA_TEXT);
      }
    });

    it.each([1, 2, 3])("role label %i text passes AA on its tint over card and background", (n) => {
      const ring = c(`follower-ring-${n}`);
      const fg = c(`flair-fg-${n}`);
      for (const base of ["card", "background"]) {
        const tint = over(ring, c(base), alpha);
        expect(ratio(fg, tint)).toBeGreaterThanOrEqual(AA_TEXT);
      }
      // The ring itself is a non-text UI part.
      expect(ratio(ring, c("card"))).toBeGreaterThanOrEqual(AA_UI);
    });
  });
});

describe("token wiring", () => {
  it("keeps no leftover .dark token block (Ink Dark carries its own tokens)", () => {
    expect(css).not.toMatch(/^\.dark\s*\{/m);
  });

  it("tailwind reads --sidebar, which the CSS defines", () => {
    expect(tailwind).not.toContain("--sidebar-background");
    expect(tailwind).toContain('hsl(var(--sidebar))');
    expect(tokensFor(selectorFor("ink-copper"))["sidebar"]).toBeDefined();
  });
});

describe("palette registry and pre-hydration script", () => {
  it("lists exactly one dark palette, Ink Dark", () => {
    expect(PALETTES.filter((p) => p.dark).map((p) => p.id)).toEqual(["ink-dark"]);
    expect(OS_DARK_PALETTE).toBe("ink-dark");
  });

  it("index.html script mirrors the registry ids, storage key and fallbacks", () => {
    const script = inlineScript(html);
    const ids = JSON.parse(script.match(/var ids = (\[[^\]]*\])/)?.[1] ?? "[]");
    expect(ids).toEqual(PALETTES.map((p) => p.id));
    expect(script).toContain(`var key = "${PALETTE_STORAGE_KEY}"`);
    expect(script).toContain(`"${OS_DARK_PALETTE}" : "${DEFAULT_PALETTE}"`);
    expect(script).toContain(`pick === "${OS_DARK_PALETTE}"`);
    expect(script).toContain("prefers-color-scheme: dark");
    // The script must run before the app bundle.
    expect(html.search(INLINE_SCRIPT_OPEN)).toBeGreaterThanOrEqual(0);
    expect(html.search(INLINE_SCRIPT_OPEN)).toBeLessThan(html.indexOf('type="module"'));
  });

  it("an explicit pick beats the OS; no pick follows the OS", () => {
    expect(resolvePalette(null, false)).toBe("ink-copper");
    expect(resolvePalette(null, true)).toBe("ink-dark");
    expect(resolvePalette("forest-clay", true)).toBe("forest-clay");
    expect(resolvePalette("ink-dark", false)).toBe("ink-dark");
    expect(resolvePalette("not-a-palette", true)).toBe("ink-dark");
    expect(isPaletteId("linen-terracotta")).toBe(true);
    expect(isPaletteId("")).toBe(false);
  });

  it("stores and clears the pick, ignoring junk and broken storage", () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    };
    expect(readStoredPalette(storage)).toBeNull();
    writeStoredPalette("ember-cool-gray", storage);
    expect(data.get(PALETTE_STORAGE_KEY)).toBe("ember-cool-gray");
    expect(readStoredPalette(storage)).toBe("ember-cool-gray");
    data.set(PALETTE_STORAGE_KEY, "<script>");
    expect(readStoredPalette(storage)).toBeNull();
    writeStoredPalette("ink-dark", storage);
    writeStoredPalette(null, storage);
    expect(readStoredPalette(storage)).toBeNull();

    const broken = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
      removeItem: () => { throw new Error("blocked"); },
    };
    expect(readStoredPalette(broken)).toBeNull();
    expect(() => writeStoredPalette("ink-dark", broken)).not.toThrow();
    expect(readStoredPalette(null)).toBeNull();
  });
});

describe("pre-hydration script behavior", () => {
  type Run = { palette: string | null; dark: boolean };

  /** Evaluate the inline script from client/index.html against stubbed browser globals. */
  function runInlineScript(stored: string | null, prefersDark: boolean, storageThrows = false): Run {
    const attrs: Record<string, string> = {};
    const classes = new Set<string>();
    const documentStub = {
      documentElement: {
        setAttribute: (name: string, value: string) => void (attrs[name] = value),
        classList: { add: (name: string) => void classes.add(name) },
      },
    };
    const windowStub = {
      localStorage: {
        getItem: () => {
          if (storageThrows) throw new Error("blocked");
          return stored;
        },
      },
      matchMedia: (query: string) => ({ matches: prefersDark && query.includes("dark") }),
    };
    // eslint-disable-next-line no-new-func
    new Function("window", "document", inlineScript(html))(windowStub, documentStub);
    return { palette: attrs["data-palette"] ?? null, dark: classes.has("dark") };
  }

  it.each(PALETTES.map((p) => p.id))("a stored valid id %s is applied whatever the OS says", (id) => {
    for (const prefersDark of [false, true]) {
      const r = runInlineScript(id, prefersDark);
      expect(r.palette).toBe(id);
      expect(r.dark).toBe(id === "ink-dark");
      // Same result as the runtime resolver.
      expect(r.palette).toBe(resolvePalette(id, prefersDark));
    }
  });

  it("an invalid or missing stored id is ignored and the OS decides", () => {
    for (const stored of [null, "", "not-a-palette", "<b>"]) {
      expect(runInlineScript(stored, true).palette).toBe("ink-dark");
      expect(runInlineScript(stored, true).dark).toBe(true);
      expect(runInlineScript(stored, false).palette).toBe("ink-copper");
      expect(runInlineScript(stored, false).dark).toBe(false);
    }
  });

  it("Ink Dark follows an OS dark preference when nothing is stored", () => {
    expect(runInlineScript(null, true)).toEqual({ palette: "ink-dark", dark: true });
  });

  it("an explicit light pick wins over an OS dark preference", () => {
    expect(runInlineScript("linen-terracotta", true)).toEqual({ palette: "linen-terracotta", dark: false });
    expect(runInlineScript("ink-copper", true)).toEqual({ palette: "ink-copper", dark: false });
  });

  it("blocked storage falls back to the OS without throwing", () => {
    expect(runInlineScript(null, true, true).palette).toBe("ink-dark");
    expect(runInlineScript(null, false, true).palette).toBe("ink-copper");
  });
});
