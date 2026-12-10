// Focus trap for modal dialogs: where Tab (or Shift+Tab) should land, kept
// pure so it can be unit tested without a DOM.

/** Elements that Tab can reach (visibility is checked by the caller). */
export const FOCUSABLE =
  'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/**
 * Index of the element to focus when Tab is pressed inside a dialog with
 * `count` focusable elements while element `index` has focus (-1 = focus is
 * outside them, e.g. on the dialog itself). Returns null when the browser's
 * own Tab order should be used (moving between two elements inside), -1 when
 * nothing inside can take focus (keep focus on the dialog).
 */
export function trapTarget(index: number, count: number, back: boolean): number | null {
  if (count === 0) return -1;
  if (index < 0) return back ? count - 1 : 0;
  if (back && index === 0) return count - 1;
  if (!back && index === count - 1) return 0;
  return null;
}
