/**
 * Whether the wall's own Google account may write to the family calendar with
 * this role (Keeper's Desk · Setup M5). The roles are the writer's own; this
 * file exists so code outside `calendar/write/` can ask without importing the
 * writer, which only `calendar/write/*` may do.
 */
import { WALL_ROLES } from './writer.ts';

export function wallRoleAllowed(role: unknown): role is string {
  return typeof role === 'string' && WALL_ROLES.includes(role);
}
