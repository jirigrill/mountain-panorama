import type { SoundtrackState } from "../contracts.js";

export const AUTOPLAY_HINT_TEXT = "Kliknutím povolíte hudbu na pozadí";

/**
 * Subtle frosted Czech pill at top-center. It is intentionally non-interactive:
 * the first pointer or keyboard gesture anywhere unlocks the Soundtrack.
 */
export function renderSoundtrackHint(root: HTMLElement, state: SoundtrackState): void {
  const existing = root.querySelector<HTMLElement>(".soundtrack-hint");
  if (!state.hintVisible) {
    existing?.remove();
    return;
  }
  if (existing) {
    return;
  }

  const pill = document.createElement("div");
  pill.className = "soundtrack-hint";
  pill.setAttribute("role", "status");
  pill.setAttribute("aria-live", "polite");
  pill.textContent = AUTOPLAY_HINT_TEXT;
  root.append(pill);
}
