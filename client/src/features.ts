/**
 * The features the house turned off at the Keeper's Desk (Setup, M6), as the
 * menu addresses of their screens. The session answer brings them
 * (`off_hrefs`); the shell and the desk read them while they render.
 *
 * Kept here rather than in the shell's state: the shell's states are counted in
 * order by its tests, and this changes only when the session (and with it the
 * menu, which is state) is read again, so a render always sees the list that
 * came with its menu.
 */
let offHrefs: readonly string[] = [];

export function rememberFeatureOffHrefs(list: readonly string[] | undefined): void {
  offHrefs = list ?? [];
}

export function featureOffHrefs(): readonly string[] {
  return offHrefs;
}
