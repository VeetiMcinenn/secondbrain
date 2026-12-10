// Guards against a quick second click landing on something else: completing
// a task removes its row, so the next row slides under the cursor.

/**
 * Returns `allow(detail)`: false for the second click of a double-click
 * (`detail` > 1) and for any click within `ms` of the last allowed one.
 */
export function createClickGuard(ms: number, now: () => number = () => Date.now()): (detail?: number) => boolean {
  let last = -Infinity;
  return (detail = 1) => {
    const at = now();
    if (detail > 1 || at - last < ms) return false;
    last = at;
    return true;
  };
}
