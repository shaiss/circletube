/**
 * Palette picker behavior. The unit config runs in Node, so this file renders the
 * real picker and PaletteProvider through a small hook runner and calls their
 * event handlers. Browser rendering and real focus are covered separately.
 */

jest.mock("react", () => {
  const actual = jest.requireActual("react");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let current: any = null;
  const slot = (init: () => any) => {
    const i = current.index++;
    if (!(i in current.hooks)) current.hooks[i] = init();
    return current.hooks[i];
  };
  const changed = (a: any[] | undefined, b: any[] | undefined) =>
    !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));

  const hooks = {
    createContext: (value: any) => {
      const ctx: any = { value };
      ctx.Provider = { context: ctx, provider: true };
      return ctx;
    },
    useContext: (ctx: any) => current.contexts.get(ctx) !== undefined ? current.contexts.get(ctx) : ctx.value,
    useState: (init: any) => {
      const h = slot(() => ({ state: typeof init === "function" ? init() : init }));
      const set = (next: any) => {
        const value = typeof next === "function" ? next(h.state) : next;
        if (!Object.is(value, h.state)) {
          h.state = value;
          hooksRuntime.dirty = true;
        }
      };
      return [h.state, set];
    },
    useRef: (init: any) => slot(() => ({ current: init })),
    useMemo: (fn: () => any, deps: any[]) => {
      const h = slot(() => ({ deps: undefined, value: undefined }));
      if (changed(h.deps, deps)) {
        h.value = fn();
        h.deps = deps;
      }
      return h.value;
    },
    useCallback: (fn: any, deps: any[]) => hooks.useMemo(() => fn, deps),
    useId: () => slot(() => ({ id: `id-${++hooksRuntime.ids}` })).id,
    useEffect: (fn: () => any, deps?: any[]) => {
      const h = slot(() => ({ deps: undefined, cleanup: undefined, ran: false }));
      if (!h.ran || changed(h.deps, deps)) {
        h.ran = true;
        h.deps = deps;
        hooksRuntime.pending.push(() => {
          if (typeof h.cleanup === "function") h.cleanup();
          h.cleanup = fn();
        });
      }
    },
  };

  const hooksRuntime: any = { dirty: false, pending: [], ids: 0 };
  let instances = new Map<string, any>();

  const renderNode = (node: any, key: string, contexts: Map<any, any>, seen: Set<string>): any => {
    if (Array.isArray(node)) return node.map((n, i) => renderNode(n, `${key}.${n?.key ?? i}`, contexts, seen));
    if (!node || typeof node !== "object") return node;
    const { type, props = {} } = node;
    if (type && type.provider) {
      const next = new Map(contexts);
      next.set(type.context, props.value);
      return renderNode(props.children, `${key}.provider`, next, seen);
    }
    if (typeof type === "function") {
      seen.add(key);
      if (!instances.has(key)) instances.set(key, { hooks: [], index: 0 });
      const inst = instances.get(key);
      inst.index = 0;
      inst.contexts = contexts;
      current = inst;
      const out = type(props);
      return renderNode(out, `${key}>`, contexts, seen);
    }
    if (typeof type === "symbol" || type === actual.Fragment) {
      return renderNode(props.children, `${key}.fragment`, contexts, seen);
    }
    const rendered: any = { type, props: { ...props } };
    rendered.props.children = renderNode(props.children, `${key}.children`, contexts, seen);
    rendered.focused = 0;
    rendered.focus = () => {
      hooksRuntime.focused = rendered;
    };
    if (typeof props.ref === "function") props.ref(rendered);
    else if (props.ref) props.ref.current = rendered;
    return rendered;
  };

  const createElement = (type: any, props: any, ...children: any[]) => ({
    type,
    key: props?.key,
    props: { ...(props ?? {}), ...(children.length ? { children: children.length === 1 ? children[0] : children } : {}) },
  });

  const runtime = {
    tree: null as any,
    root: null as any,
    mount(root: any) {
      this.unmount();
      this.root = root;
      this.flush();
    },
    flush() {
      let guard = 0;
      do {
        if (++guard > 30) throw new Error("render loop");
        hooksRuntime.dirty = false;
        const seen = new Set<string>();
        this.tree = renderNode(this.root, "root", new Map(), seen);
        for (const [key, inst] of instances) {
          if (!seen.has(key)) {
            cleanup(inst);
            instances.delete(key);
          }
        }
        const pending = hooksRuntime.pending.splice(0);
        pending.forEach((fn: () => void) => fn());
      } while (hooksRuntime.dirty);
    },
    unmount() {
      for (const inst of instances.values()) cleanup(inst);
      instances = new Map();
      this.tree = null;
      this.root = null;
      hooksRuntime.pending = [];
      hooksRuntime.focused = null;
    },
    get focused() {
      return hooksRuntime.focused;
    },
  };
  function cleanup(inst: any) {
    for (const h of inst.hooks) {
      if (h && typeof h.cleanup === "function") {
        h.cleanup();
        h.cleanup = undefined;
      }
    }
  }

  return { ...actual, ...hooks, createElement, __runtime: runtime };
});

jest.mock("react/jsx-runtime", () => {
  const create = (type: any, props: any, key?: any) => ({
    type,
    key,
    props: props ?? {},
  });
  return { jsx: create, jsxs: create, Fragment: Symbol.for("react.fragment") };
});

jest.mock("lucide-react", () => ({
  Check: "svg-check",
  Palette: "svg-palette",
}));


jest.mock("@/components/ui/dialog", () => ({
  Dialog: "dialog",
  DialogContent: "dialog-content",
  DialogDescription: "dialog-description",
  DialogFooter: "dialog-footer",
  DialogHeader: "dialog-header",
  DialogTitle: "dialog-title",
}));

jest.mock("@/components/ui/button", () => ({ Button: "dialog-button" }));

import * as React from "react";
import fs from "fs";
import path from "path";
import { PaletteDialog, PalettePicker } from "../../../client/src/components/palette-picker";
import { PaletteProvider, usePalette } from "../../../client/src/hooks/use-palette";
import { PALETTES, PALETTE_STORAGE_KEY, writeStoredPalette } from "../../../client/src/lib/palettes";

// The mocked modules above expose plain object trees instead of DOM elements.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;
const rt: Node = (React as Node).__runtime;

let data: Map<string, string>;
let reads: string[];
let writes: Array<[string, string | null]>;
let prefersDark: boolean;
let blocked: boolean;
let listeners: Map<string, Set<(e: Node) => void>>;
let mediaListeners: Set<(e: Node) => void>;
let attrs: Record<string, string>;
let classes: Set<string>;

const g = globalThis as Node;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");

function install(saved: Record<string, string> = {}) {
  data = new Map(Object.entries(saved));
}

beforeEach(() => {
  data = new Map();
  reads = [];
  writes = [];
  prefersDark = false;
  blocked = false;
  listeners = new Map();
  mediaListeners = new Set();
  attrs = {};
  classes = new Set();
  const storage = {
    getItem(k: string) {
      reads.push(k);
      if (blocked) throw new Error("storage unavailable");
      return data.has(k) ? data.get(k)! : null;
    },
    setItem(k: string, v: string) {
      if (blocked) throw new Error("storage unavailable");
      writes.push([k, v]);
      data.set(k, v);
    },
    removeItem(k: string) {
      if (blocked) throw new Error("storage unavailable");
      writes.push([k, null]);
      data.delete(k);
    },
  };
  define("window", {
    localStorage: storage,
    matchMedia: (query: string) => ({
      matches: query === "(prefers-color-scheme: dark)" ? prefersDark : false,
      addEventListener: (_: string, fn: (e: Node) => void) => mediaListeners.add(fn),
      removeEventListener: (_: string, fn: (e: Node) => void) => mediaListeners.delete(fn),
    }),
    addEventListener(type: string, fn: (e: Node) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: (e: Node) => void) {
      listeners.get(type)?.delete(fn);
    },
  });
  define("document", {
    documentElement: {
      setAttribute: (k: string, v: string) => void (attrs[k] = v),
      getAttribute: (k: string) => attrs[k] ?? null,
      classList: {
        toggle: (k: string, on: boolean) => void (on ? classes.add(k) : classes.delete(k)),
      },
    },
  });
});

afterEach(() => {
  rt.unmount();
  restore("window", originalWindow);
  restore("document", originalDocument);
});

function define(name: string, value: Node) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
function restore(name: string, desc: PropertyDescriptor | undefined) {
  if (desc) Object.defineProperty(globalThis, name, desc);
  else delete g[name];
}

function mount() {
  rt.mount(
    (React.createElement as Node)(
      PaletteProvider,
      null,
      (React.createElement as Node)(PalettePicker, null),
      (React.createElement as Node)(PaletteDialog, {
        open: true,
        onOpenChange: () => {},
        returnFocusRef: { current: null },
      }),
    ),
  );
}

function all(node: Node = rt.tree): Node[] {
  if (Array.isArray(node)) return node.flatMap((n) => all(n));
  if (!node || typeof node !== "object") return [];
  return [node, ...all(node.props?.children ?? null)];
}

function text(node: Node): string {
  if (Array.isArray(node)) return node.map((n) => text(n)).join("");
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node !== "object") return String(node);
  return text(node.props?.children);
}

const radios = () =>
  all(all().find((n) => n.props.role === "radiogroup") ?? null).filter(
    (n) => n.props.role === "radio",
  );
const radio = (id: string) => radios().find((n) => n.props["data-testid"] === `palette-option-${id}`);
const dialog = () => all().find((n) => n.type === "dialog-content");
const menuItems = () => all(dialog()).filter((n) => n.props.role === "radio");
const menuId = (n: Node) => n.props["data-testid"].replace("palette-option-", "");

function act(fn: () => void) {
  fn();
  rt.flush();
}
function choose(id: string) {
  act(() => radio(id).props.onClick());
}
function key(id: string, k: string) {
  const preventDefault = jest.fn();
  act(() => radio(id).props.onKeyDown({ key: k, preventDefault }));
  return preventDefault;
}
function setOs(dark: boolean) {
  act(() => {
    prefersDark = dark;
    for (const fn of mediaListeners) fn({ matches: dark });
  });
}
function storageEvent(k: string | null) {
  act(() => {
    for (const fn of listeners.get("storage") ?? []) fn({ key: k });
  });
}
function selected(): string[] {
  return radios()
    .filter((n) => n.props["aria-checked"])
    .map((n) => n.props["data-testid"].replace("palette-option-", ""));
}
function expectPalette(id: string, choice: string = id) {
  expect(selected()).toEqual([choice]);
  expect(attrs["data-palette"]).toBe(id);
  expect(classes.has("dark")).toBe(id === "ink-dark");
  expect(menuItems().filter((n) => n.props["aria-checked"]).map(menuId)).toEqual([choice]);
  expect(radios().filter((n) => n.props.tabIndex === 0)).toEqual([radio(choice)]);
  expect(menuItems().filter((n) => n.props.tabIndex === 0).map(menuId)).toEqual([choice]);
}

describe("palette picker: storage read and write", () => {
  it("renders the device setting first, then five named palettes, on the profile and in navigation", () => {
    mount();
    const group = all().find((n) => n.props.role === "radiogroup");
    expect(group.props["aria-label"]).toBe("Color palette");
    expect(radios().map((n) => n.props["aria-label"])).toEqual(["Follow device setting", ...PALETTES.map((p) => p.label)]);
    expect(menuItems().map(menuId)).toEqual(["system", ...PALETTES.map((p) => p.id)]);
    expect(radios().every((n) => n.props.type === "button")).toBe(true);
  });

  it.each(PALETTES.map((p) => p.id))("shows the previously saved palette %s without rewriting it", (id) => {
    install({ [PALETTE_STORAGE_KEY]: id });
    prefersDark = true;
    mount();
    expectPalette(id);
    expect(reads).toContain(PALETTE_STORAGE_KEY);
    expect(writes).toEqual([]);
  });

  it.each(PALETTES.map((p) => p.id))("saves %s under the existing key and restores it after remount", (id) => {
    mount();
    choose(id);
    expectPalette(id);
    expect(PALETTE_STORAGE_KEY).toBe("circletube.palette");
    expect([...data.entries()]).toEqual([[PALETTE_STORAGE_KEY, id]]);
    rt.unmount();
    mount();
    expectPalette(id);
  });

  it("saves a choice made from the navigation menu", () => {
    mount();
    const item = menuItems().find((n) => menuId(n) === "forest-clay");
    act(() => item.props.onClick());
    expectPalette("forest-clay");
    expect(data.get(PALETTE_STORAGE_KEY)).toBe("forest-clay");
  });

  it("saves an explicit choice even when it matches the current default", () => {
    mount();
    choose("ink-copper");
    expect(data.get(PALETTE_STORAGE_KEY)).toBe("ink-copper");
    setOs(true);
    expectPalette("ink-copper");

    data.clear();
    rt.unmount();
    mount();
    act(() => menuItems().find((n) => menuId(n) === "ink-copper").props.onClick());
    expect(data.get(PALETTE_STORAGE_KEY)).toBe("ink-copper");
  });

  it("follows the device setting when the saved value is invalid", () => {
    install({ [PALETTE_STORAGE_KEY]: "unknown" });
    prefersDark = true;
    mount();
    expectPalette("ink-dark", "system");
  });

  it("still switches live when browser storage is unavailable", () => {
    blocked = true;
    mount();
    expectPalette("ink-copper", "system");
    choose("ink-dark");
    expectPalette("ink-dark");
    choose("system");
    expectPalette("ink-copper", "system");
    expect(data.size).toBe(0);
  });
});

describe("palette picker: OS fallback", () => {
  const hint = () => text(radio("system"));
  const deviceSwatch = () =>
    all(radio("system")).find((n) => n.props["data-palette-swatch"]).props["data-palette-swatch"];

  it.each([
    [false, "ink-copper", "Ink & Copper"],
    [true, "ink-dark", "Ink Dark"],
  ])("with dark OS=%s and no saved choice, selects the device setting and shows %s", (dark, id, label) => {
    prefersDark = dark as boolean;
    mount();
    expectPalette(id as string, "system");
    expect(radio("system").props["aria-checked"]).toBe(true);
    expect(radio("system").props["aria-label"]).toBe("Follow device setting");
    expect(hint()).toContain(`Currently ${label}`);
    expect(deviceSwatch()).toBe(id);
    expect(data.size).toBe(0);
    expect(writes).toEqual([]);
    expect(text(rt.tree)).toContain("Following your device");
  });

  it("follows live OS changes until the user picks", () => {
    mount();
    setOs(true);
    expectPalette("ink-dark", "system");
    expect(hint()).toContain("Currently Ink Dark");
    setOs(false);
    expectPalette("ink-copper", "system");
    choose("linen-terracotta");
    expect(radio("system")).toBeDefined();
    expect(radio("system").props["aria-checked"]).toBe(false);
    setOs(true);
    expectPalette("linen-terracotta");
    expect(hint()).toContain("Currently Ink Dark");
    expect(deviceSwatch()).toBe("ink-dark");
    expect(text(rt.tree)).toContain("Your choice is saved in this browser.");
  });

  it.each(["profile", "menu"])("clears the saved choice from the %s and follows the OS again", (where) => {
    install({ [PALETTE_STORAGE_KEY]: "ember-cool-gray" });
    prefersDark = true;
    mount();
    const list = where === "menu" ? menuItems() : radios();
    const reset = list.find((n) => menuId(n) === "system");
    expect(reset).toBeDefined();
    expect(reset.props.role).toBe("radio");
    act(() => reset.props.onClick());
    expect(data.has(PALETTE_STORAGE_KEY)).toBe(false);
    expect(writes).toEqual([[PALETTE_STORAGE_KEY, null]]);
    expectPalette("ink-dark", "system");
    setOs(false);
    expectPalette("ink-copper", "system");
  });

  it("keeps the device setting selected when it is clicked again", () => {
    mount();
    choose("system");
    expectPalette("ink-copper", "system");
    expect(data.has(PALETTE_STORAGE_KEY)).toBe(false);
  });
});

describe("palette picker: keyboard", () => {
  it("moves selection and focus through all six options, wrapping at both ends", () => {
    mount();
    const forward: Array<[string, string, string, string]> = [
      ["system", "ArrowRight", "ink-copper", "ink-copper"],
      ["ink-copper", "ArrowDown", "linen-terracotta", "linen-terracotta"],
      ["linen-terracotta", "ArrowRight", "forest-clay", "forest-clay"],
      ["forest-clay", "ArrowDown", "ember-cool-gray", "ember-cool-gray"],
      ["ember-cool-gray", "ArrowRight", "ink-dark", "ink-dark"],
      ["ink-dark", "ArrowDown", "ink-copper", "system"],
    ];
    for (const [from, k, id, choice] of forward) {
      expect(key(from, k)).toHaveBeenCalled();
      expectPalette(id, choice);
      expect(rt.focused.props["data-testid"]).toBe(`palette-option-${choice}`);
      expect(data.get(PALETTE_STORAGE_KEY) ?? null).toBe(choice === "system" ? null : choice);
    }

    key("system", "ArrowLeft");
    expectPalette("ink-dark");
    key("ink-dark", "ArrowUp");
    expectPalette("ember-cool-gray");
    key("ember-cool-gray", "ArrowLeft");
    expectPalette("forest-clay");
    key("forest-clay", "ArrowUp");
    expectPalette("linen-terracotta");
    key("linen-terracotta", "ArrowLeft");
    expectPalette("ink-copper");
    key("ink-copper", "ArrowUp");
    expectPalette("ink-copper", "system");
    expect(rt.focused.props["aria-label"]).toBe("Follow device setting");
    expect(data.has(PALETTE_STORAGE_KEY)).toBe(false);
  });

  it("supports Home and End and leaves other keys alone", () => {
    prefersDark = true;
    mount();
    key("system", "End");
    expectPalette("ink-dark");
    key("ink-dark", "Home");
    expectPalette("ink-dark", "system");
    expect(rt.focused.props["data-testid"]).toBe("palette-option-system");
    expect(data.has(PALETTE_STORAGE_KEY)).toBe(false);
    const before = writes.length;
    expect(key("system", "Tab")).not.toHaveBeenCalled();
    expect(writes.length).toBe(before);
  });

  it.each([false, true])("gives every picker and menu control a visible focus style (explicit=%s)", (explicit) => {
    if (explicit) install({ [PALETTE_STORAGE_KEY]: "forest-clay" });
    mount();
    const controls = all().filter(
      (n) => n.type === "button" || n.type === "dialog-button",
    );
    expect(controls.length).toBe(13);
    for (const n of controls) expect(n.props.className).toContain("focus-visible:outline");
  });
});

describe("palette picker: cross-tab updates", () => {
  it("updates both pickers when another tab saves a palette", () => {
    mount();
    data.set(PALETTE_STORAGE_KEY, "ink-dark");
    storageEvent(PALETTE_STORAGE_KEY);
    expectPalette("ink-dark");
    expect(writes).toEqual([]);
  });

  it("returns to the OS palette when another tab removes the choice or clears storage", () => {
    install({ [PALETTE_STORAGE_KEY]: "forest-clay" });
    prefersDark = true;
    mount();
    data.delete(PALETTE_STORAGE_KEY);
    storageEvent(PALETTE_STORAGE_KEY);
    expectPalette("ink-dark", "system");

    data.set(PALETTE_STORAGE_KEY, "linen-terracotta");
    storageEvent(PALETTE_STORAGE_KEY);
    expectPalette("linen-terracotta");
    data.clear();
    storageEvent(null);
    expectPalette("ink-dark", "system");
  });

  it("ignores other storage keys and removes listeners on unmount", () => {
    install({ [PALETTE_STORAGE_KEY]: "forest-clay" });
    mount();
    data.set(PALETTE_STORAGE_KEY, "ink-dark");
    storageEvent("unrelated");
    expectPalette("forest-clay");
    rt.unmount();
    expect(listeners.get("storage")?.size ?? 0).toBe(0);
    expect(mediaListeners.size).toBe(0);
  });
});

describe("palette picker: storage failures", () => {
  const FAILURE =
    "This choice applies only until you reload the page because your browser didn't allow saving it.";
  const statuses = () =>
    all()
      .filter((n) => n.props.role === "radiogroup")
      .map((group) => {
        const line = all().find((n) => n.type === "p" && n.props.id === group.props["aria-describedby"]);
        return line;
      });
  const statusTexts = () => statuses().map((n) => text(n));

  it("shows the default and saved messages", () => {
    mount();
    for (const n of statuses()) {
      expect(text(n)).toBe(
        "Following your device's light or dark setting. Choose a specific palette to keep using it in this browser.",
      );
      expect(n.props["aria-live"]).toBe("polite");
    }
    choose("forest-clay");
    expect(statusTexts()).toEqual([
      "Your choice is saved in this browser.",
      "Your choice is saved in this browser.",
    ]);
  });

  it.each(["profile", "menu"])("shows a failure and switches live when setItem throws (%s)", (where) => {
    install({ [PALETTE_STORAGE_KEY]: "linen-terracotta" });
    mount();
    const setItem = jest.spyOn(g.window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("write failed");
    });

    const item = where === "menu" ? menuItems().find((n) => menuId(n) === "ink-dark") : radio("ink-dark");
    act(() => item.props.onClick());

    expect(setItem).toHaveBeenCalledWith(PALETTE_STORAGE_KEY, "ink-dark");
    expectPalette("ink-dark");
    expect(statusTexts()).toEqual([FAILURE, FAILURE]);
    expect(data.get(PALETTE_STORAGE_KEY)).toBe("linen-terracotta");

    // A later successful write clears the failure message.
    setItem.mockRestore();
    choose("forest-clay");
    expectPalette("forest-clay");
    expect(statusTexts()).toEqual([
      "Your choice is saved in this browser.",
      "Your choice is saved in this browser.",
    ]);
  });

  it.each(["profile", "menu"])("shows a failure and follows the OS when removeItem throws (%s)", (where) => {
    install({ [PALETTE_STORAGE_KEY]: "linen-terracotta" });
    prefersDark = true;
    mount();
    const removeItem = jest.spyOn(g.window.localStorage, "removeItem").mockImplementation(() => {
      throw new Error("clear failed");
    });

    const item = where === "menu" ? menuItems().find((n) => menuId(n) === "system") : radio("system");
    act(() => item.props.onClick());

    expect(removeItem).toHaveBeenCalledWith(PALETTE_STORAGE_KEY);
    expectPalette("ink-dark", "system");
    expect(statusTexts()).toEqual([FAILURE, FAILURE]);
    expect(data.get(PALETTE_STORAGE_KEY)).toBe("linen-terracotta");

    removeItem.mockRestore();
    choose("system");
    expectPalette("ink-dark", "system");
    expect(statusTexts()[0]).toContain("Following your device");
  });

  it("clears the failure message when another tab changes the saved palette", () => {
    mount();
    jest.spyOn(g.window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("write failed");
    });
    choose("ink-dark");
    expect(statusTexts()[0]).toBe(FAILURE);

    data.set(PALETTE_STORAGE_KEY, "forest-clay");
    storageEvent(PALETTE_STORAGE_KEY);
    expectPalette("forest-clay");
    expect(statusTexts()).toEqual([
      "Your choice is saved in this browser.",
      "Your choice is saved in this browser.",
    ]);
  });

  it("reports success and failure when writing or clearing storage", () => {
    const storage = g.window.localStorage;
    expect(writeStoredPalette("forest-clay")).toBe(true);
    expect(writeStoredPalette(null)).toBe(true);
    expect(writeStoredPalette("forest-clay", null)).toBe(false);
    jest.spyOn(storage, "setItem").mockImplementation(() => {
      throw new Error("write failed");
    });
    jest.spyOn(storage, "removeItem").mockImplementation(() => {
      throw new Error("clear failed");
    });
    expect(writeStoredPalette("forest-clay")).toBe(false);
    expect(writeStoredPalette(null)).toBe(false);
  });

  it("exposes persistence results from the palette provider", () => {
    let context: ReturnType<typeof usePalette> | undefined;
    function Probe() {
      context = usePalette();
      return null;
    }
    rt.mount(
      (React.createElement as Node)(
        PaletteProvider,
        null,
        (React.createElement as Node)(Probe, null),
      ),
    );
    act(() => expect(context!.setPalette("forest-clay")).toBe(true));
    expect(context!.persistenceFailed).toBe(false);

    jest.spyOn(g.window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("write failed");
    });
    jest.spyOn(g.window.localStorage, "removeItem").mockImplementation(() => {
      throw new Error("clear failed");
    });
    act(() => expect(context!.setPalette("ink-dark")).toBe(false));
    expect(context!.persistenceFailed).toBe(true);
    expect(context!.palette).toBe("ink-dark");

    act(() => expect(context!.resetPalette()).toBe(false));
    expect(context!.persistenceFailed).toBe(true);
    expect(context!.palette).toBe("ink-copper");
  });
});

describe("palette picker placement", () => {
  const root = path.resolve(__dirname, "../../..");
  it("is mounted on the profile page and in the navigation user menu", () => {
    const profile = fs.readFileSync(path.join(root, "client/src/pages/user-profile-page.tsx"), "utf8");
    const nav = fs.readFileSync(path.join(root, "client/src/components/nav-bar.tsx"), "utf8");
    expect(profile).toContain("<PalettePicker />");
    expect(nav).toMatch(/<DropdownMenuContent[\s\S]*palette-menu-trigger[\s\S]*<\/DropdownMenuContent>/);
    expect(nav).toContain("<PaletteDialog");
  });
});
