import type { SoundtrackState } from "../contracts.js";
import type { SoundtrackController } from "../soundtrack/controller.js";

/**
 * Subtle Czech autoplay hint at top-center. It appears only while the browser
 * blocks audio and stays until the first pointer or keyboard gesture actually
 * unlocks playback, so a failed unlock can be retried by the next gesture.
 */
export function createAutoplayHint(
  root: HTMLElement,
  soundtrack: SoundtrackController,
): () => void {
  let button: HTMLButtonElement | null = null;

  const unlock = (): void => {
    void soundtrack.unlock();
  };

  const attach = (): void => {
    if (button === null) {
      const element = document.createElement("button");
      element.type = "button";
      element.className = "autoplay-hint";
      element.textContent = "Kliknutím povolíte hudbu na pozadí";
      root.append(element);
      button = element;
    }
    document.addEventListener("pointerdown", unlock, { passive: true });
    document.addEventListener("keydown", unlock);
  };

  const detach = (): void => {
    document.removeEventListener("pointerdown", unlock);
    document.removeEventListener("keydown", unlock);
    button?.remove();
    button = null;
  };

  const render = (state: SoundtrackState): void => {
    if (state.autoplayBlocked) {
      attach();
      return;
    }
    detach();
  };

  const unsubscribe = soundtrack.subscribe(render);
  render(soundtrack.getState());

  return () => {
    unsubscribe();
    detach();
  };
}
