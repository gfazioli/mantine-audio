/** Seconds the arrows move the playback, as shortcuts and on the focused timeline. */
export const SEEK_STEP = 5;

/** Seconds J and L move the playback, and Page Up and Page Down on the focused timeline. */
export const SEEK_LARGE_STEP = 10;

/** Controls that hold a text caret or a list of their own: every key pressed there is theirs. */
const OWNS_EVERY_KEY =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="menu"], [role="listbox"]';

/** Controls that Space activates. */
const ACTIVATED_BY_SPACE = 'button, summary, [role="button"], [role="switch"]';

/**
 * Whether a key pressed inside the player already means something else, so that the player's
 * shortcuts must leave it alone.
 *
 * Mantine's `Slider` moves on the arrows and cancels them, so `defaultPrevented` covers it along with
 * any other control that handles a key by itself. A native button does not cancel Space, and a menu
 * does not cancel letters: those are told by the element. `Shift` is not a modifier here, since `>`
 * and `<` need it.
 */
export function isKeyTaken(event: React.KeyboardEvent): boolean {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
    return true;
  }
  // An element around the player is not the focused control, even when it matches.
  const isInside = (selector: string) => {
    const control = (event.target as HTMLElement).closest(selector);
    return control !== null && !control.contains(event.currentTarget);
  };
  return isInside(OWNS_EVERY_KEY) || (event.key === ' ' && isInside(ACTIVATED_BY_SPACE));
}
