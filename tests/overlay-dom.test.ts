import { afterEach, describe, expect, it, vi } from "vitest";
import type { Overlay } from "../src/contracts.js";
import { renderOverlay, updateOverlay } from "../src/ui/overlay.js";

class FakeElement {
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  parent: FakeElement | null = null;
  className = "";
  private text: string | null = null;

  constructor(readonly tagName: string) {}

  set textContent(value: string) {
    this.text = value;
    this.children.length = 0;
  }

  get textContent(): string {
    if (this.text !== null) {
      return this.text;
    }
    return this.children.map((child) => child.textContent).join("");
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) {
      node.remove();
      node.parent = this;
      this.children.push(node);
    }
  }

  prepend(...nodes: FakeElement[]): void {
    for (const node of [...nodes].reverse()) {
      node.remove();
      node.parent = this;
      this.children.unshift(node);
    }
  }

  insertBefore(node: FakeElement, reference: FakeElement): void {
    node.remove();
    const index = this.children.indexOf(reference);
    node.parent = this;
    if (index < 0) {
      this.children.push(node);
    } else {
      this.children.splice(index, 0, node);
    }
  }

  replaceChildren(...nodes: FakeElement[]): void {
    for (const child of this.children) {
      child.parent = null;
    }
    this.children.length = 0;
    this.text = null;
    this.append(...nodes);
  }

  remove(): void {
    if (this.parent === null) {
      return;
    }
    const index = this.parent.children.indexOf(this);
    if (index >= 0) {
      this.parent.children.splice(index, 1);
    }
    this.parent = null;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const requiredClasses = selector
      .split(".")
      .filter((part) => part !== "");
    const matches: FakeElement[] = [];
    const visit = (element: FakeElement): void => {
      const classes = element.className.split(/\s+/).filter(Boolean);
      if (requiredClasses.every((name) => classes.includes(name))) {
        matches.push(element);
      }
      for (const child of element.children) {
        visit(child);
      }
    };
    visit(this);
    return matches;
  }
}

function createRoot(): FakeElement {
  const root = new FakeElement("div");
  vi.stubGlobal("document", {
    createElement: (tagName: string) => new FakeElement(tagName),
  });
  return root;
}

function liveOverlay(): Overlay {
  return {
    name: "Lysá hora (Rokytnice n. J.)",
    region: "Krkonoše",
    feedType: "live",
    elevationMeters: 1312,
    operator: "NETAIR, s.r.o.",
    localTime: "22:00",
  };
}

function recordedOverlay(): Overlay {
  return {
    name: "Sněžka – horní stanice",
    region: "Krkonoše",
    feedType: "recorded",
    elevationMeters: 1603,
    operator: "Lanová dráha Sněžka, a.s.",
    localTime: "22:00",
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Overlay feed badge rendering", () => {
  it("renders LIVE with the live indicator dot for live Spots", () => {
    const root = createRoot();
    renderOverlay(root as unknown as HTMLElement, liveOverlay());

    const badge = root.querySelector(".live-badge");
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe("LIVE");
    expect(badge?.getAttribute("data-feed-type")).toBe("live");
    expect(badge?.className.split(/\s+/)).not.toContain("recorded");
    expect(badge?.querySelector(".live-badge-dot")).not.toBeNull();
  });

  it("renders a muted RECORDED badge without a live dot or timestamp suffix for recorded Spots", () => {
    const root = createRoot();
    renderOverlay(root as unknown as HTMLElement, recordedOverlay());

    const badge = root.querySelector(".live-badge");
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe("RECORDED");
    expect(badge?.textContent).not.toMatch(/\d/);
    expect(badge?.getAttribute("data-feed-type")).toBe("recorded");
    expect(badge?.className.split(/\s+/)).toContain("recorded");
    expect(badge?.querySelector(".live-badge-dot")).toBeNull();
    expect(root.querySelector(".live-badge-dot")).toBeNull();
  });

  it("updates the badge in place when transitioning live to recorded and back", () => {
    const root = createRoot();
    renderOverlay(root as unknown as HTMLElement, liveOverlay());
    const bar = root.querySelector(".lower-third");
    expect(root.querySelector(".live-badge-dot")).not.toBeNull();

    updateOverlay(root as unknown as HTMLElement, { ...liveOverlay(), feedType: "recorded" });
    expect(root.querySelector(".lower-third")).toBe(bar);
    expect(root.querySelector(".live-badge")?.textContent).toBe("RECORDED");
    expect(root.querySelector(".live-badge")?.className.split(/\s+/)).toContain(
      "recorded",
    );
    expect(root.querySelector(".live-badge-dot")).toBeNull();

    updateOverlay(root as unknown as HTMLElement, liveOverlay());
    expect(root.querySelector(".lower-third")).toBe(bar);
    expect(root.querySelector(".live-badge")?.textContent).toBe("LIVE");
    expect(root.querySelector(".live-badge")?.className.split(/\s+/)).not.toContain(
      "recorded",
    );
    expect(root.querySelector(".live-badge-dot")).not.toBeNull();
  });
});
