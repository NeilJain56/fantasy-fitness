import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface HookSlot {
  value: unknown;
}

interface EffectRecord {
  effect: () => undefined | (() => void);
  deps: readonly unknown[] | undefined;
  cleanup: (() => void) | undefined;
  runCount: number;
}

const hookState = {
  refCursor: 0,
  effectCursor: 0,
  refs: [] as HookSlot[],
  effects: [] as EffectRecord[],
};

vi.mock("react", () => ({
  useRef: <T>(initialValue: T) => {
    const idx = hookState.refCursor++;
    if (!hookState.refs[idx]) {
      hookState.refs[idx] = { value: initialValue };
    }
    return {
      get current(): T {
        return hookState.refs[idx]?.value as T;
      },
      set current(next: T) {
        if (hookState.refs[idx]) {
          hookState.refs[idx].value = next;
        }
      },
    };
  },
  useEffect: (effect: () => undefined | (() => void), deps?: readonly unknown[]) => {
    const idx = hookState.effectCursor++;
    const prev = hookState.effects[idx];
    const unchanged =
      prev !== undefined &&
      deps !== undefined &&
      prev.deps !== undefined &&
      deps.length === prev.deps.length &&
      deps.every((val, i) => Object.is(val, prev.deps?.[i]));

    if (unchanged) {
      return;
    }
    if (prev?.cleanup) {
      prev.cleanup();
    }
    const nextCleanup = effect();
    hookState.effects[idx] = {
      effect,
      deps,
      cleanup: typeof nextCleanup === "function" ? nextCleanup : undefined,
      runCount: (prev?.runCount ?? 0) + 1,
    };
  },
}));

class FakeElement {
  attributes: Record<string, string> = {};
  children: FakeElement[] = [];
  focusCount = 0;
  selectorResult: FakeElement[] = [];
  private activeTarget: { value: FakeElement | null };

  constructor(
    public readonly label: string,
    activeTarget: { value: FakeElement | null },
  ) {
    this.activeTarget = activeTarget;
  }

  hasAttribute(name: string): boolean {
    return Object.hasOwn(this.attributes, name);
  }

  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }

  querySelectorAll<T = FakeElement>(_selector: string): T[] {
    return this.selectorResult as unknown as T[];
  }

  contains(target: unknown): boolean {
    return target === this || this.children.includes(target as FakeElement);
  }

  focus(): void {
    this.focusCount += 1;
    this.activeTarget.value = this;
  }
}

describe("useAccessibleModal hook", () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalHTMLElement = globalThis.HTMLElement;

  let activeRef: { value: FakeElement | null };
  let keydownListeners: Array<(event: KeyboardEvent) => void>;
  let timeouts: Array<() => void>;
  let fakeBodyStyle: { overflow: string };

  beforeEach(() => {
    hookState.refCursor = 0;
    hookState.effectCursor = 0;
    hookState.refs = [];
    hookState.effects = [];
    activeRef = { value: null };
    keydownListeners = [];
    timeouts = [];
    fakeBodyStyle = { overflow: "auto" };

    (globalThis as Record<string, unknown>).HTMLElement = FakeElement;
    (globalThis as Record<string, unknown>).document = {
      get activeElement() {
        return activeRef.value;
      },
      body: { style: fakeBodyStyle },
    };
    (globalThis as Record<string, unknown>).window = {
      setTimeout: (fn: () => void) => {
        timeouts.push(fn);
        return timeouts.length;
      },
      clearTimeout: () => undefined,
      addEventListener: (type: string, fn: (event: KeyboardEvent) => void) => {
        if (type === "keydown") keydownListeners.push(fn);
      },
      removeEventListener: (type: string, fn: (event: KeyboardEvent) => void) => {
        if (type === "keydown") {
          keydownListeners = keydownListeners.filter((listener) => listener !== fn);
        }
      },
    };
  });

  afterEach(() => {
    for (const rec of hookState.effects) {
      rec?.cleanup?.();
    }
    (globalThis as Record<string, unknown>).window = originalWindow;
    (globalThis as Record<string, unknown>).document = originalDocument;
    (globalThis as Record<string, unknown>).HTMLElement = originalHTMLElement;
  });

  function dispatchKey(key: string, shiftKey = false): boolean {
    let defaultPrevented = false;
    const event = {
      key,
      shiftKey,
      preventDefault: () => {
        defaultPrevented = true;
      },
    } as unknown as KeyboardEvent;
    for (const listener of keydownListeners) {
      listener(event);
    }
    return defaultPrevented;
  }

  it("locks scroll, traps Tab/Shift+Tab focus, preserves input focus across inline onClose changes, and restores focus on close", async () => {
    const { useAccessibleModal } = await import("./useAccessibleModal.js");

    const triggerButton = new FakeElement("trigger", activeRef);
    const closeButton = new FakeElement("close", activeRef);
    const confirmInput = new FakeElement("confirm-purge-input", activeRef);
    const container = new FakeElement("dialog", activeRef);
    container.children = [closeButton, confirmInput];
    container.selectorResult = [closeButton, confirmInput];

    triggerButton.focus();
    const modalRef = { current: container as unknown as HTMLElement };
    const closeV1 = vi.fn();

    // Render 1: modal opens
    hookState.refCursor = 0;
    hookState.effectCursor = 0;
    useAccessibleModal(true, modalRef, closeV1);
    expect(fakeBodyStyle.overflow).toBe("hidden");
    expect(hookState.effects[0]?.runCount).toBe(1);

    // Execute focus timer moving focus to first element
    timeouts.shift()?.();
    expect(activeRef.value).toBe(closeButton);

    // User focuses confirm input and types -> component re-renders with new inline onClose closure
    confirmInput.focus();
    const closeButtonInitialFocusCount = closeButton.focusCount;
    const closeV2 = vi.fn();

    hookState.refCursor = 0;
    hookState.effectCursor = 0;
    useAccessibleModal(true, modalRef, closeV2);

    // Effect must NOT re-run or steal focus back to closeButton when onClose changes identity
    expect(hookState.effects[0]?.runCount).toBe(1);
    expect(activeRef.value).toBe(confirmInput);
    expect(closeButton.focusCount).toBe(closeButtonInitialFocusCount);

    // Tab from last element wraps to first; Shift+Tab from first element wraps to last
    expect(dispatchKey("Tab", false)).toBe(true);
    expect(activeRef.value).toBe(closeButton);
    expect(dispatchKey("Tab", true)).toBe(true);
    expect(activeRef.value).toBe(confirmInput);

    // Escape invokes latest onClose callback (closeV2, not stale closeV1)
    expect(dispatchKey("Escape")).toBe(true);
    expect(closeV1).not.toHaveBeenCalled();
    expect(closeV2).toHaveBeenCalledTimes(1);

    // Render 3: modal closes -> restores overflow and returns focus to triggerButton
    hookState.refCursor = 0;
    hookState.effectCursor = 0;
    useAccessibleModal(false, modalRef, closeV2);
    expect(fakeBodyStyle.overflow).toBe("auto");
    expect(activeRef.value).toBe(triggerButton);
  });

  it("focuses the container itself when a modal has no focusable children", async () => {
    const { useAccessibleModal } = await import("./useAccessibleModal.js");

    const emptyContainer = new FakeElement("empty-dialog", activeRef);
    emptyContainer.selectorResult = [];
    const modalRef = { current: emptyContainer as unknown as HTMLElement };
    const onClose = vi.fn();

    hookState.refCursor = 0;
    hookState.effectCursor = 0;
    useAccessibleModal(true, modalRef, onClose);
    timeouts.shift()?.();
    expect(activeRef.value).toBe(emptyContainer);

    expect(dispatchKey("Tab", false)).toBe(true);
    expect(activeRef.value).toBe(emptyContainer);
  });
});
