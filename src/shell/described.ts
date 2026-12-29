/**
 * The XP tooltip (#140) is drawn for the mouse only. Where its text says more than the
 * element's name (a folder's full path, "Back to bakery-site"), screen readers get it as an
 * `aria-description`, as they used to from `title`.
 *
 * Spread as props: `aria-description` is a global ARIA 1.3 attribute (WebKit reads it), but the
 * role tables in eslint-plugin-jsx-a11y's aria-query 5.3 do not list it yet and flag it on
 * every role.
 */
export function described(text: string | null | undefined): { 'aria-description'?: string } {
  return text ? { 'aria-description': text } : {};
}
