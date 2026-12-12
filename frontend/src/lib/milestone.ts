// The app's version, and the name of the milestone it belongs to (decided
// 2026-11-12: only milestone versions get one — 1.6, 2.0 — the same in EN and
// FR, and it stays out of version.json). Read from package.json, which
// check_version_sync.py keeps equal to version.json: a named import, so Vite
// bundles that one field, not the dependency list.
import { version } from '../../package.json'

export const APP_VERSION: string = version

/** Milestone ("1.6") → its name. A non-breaking space before "!" so it never
 *  wraps alone onto the next line. */
export const MILESTONE_NAMES: Record<string, string> = {
  '1.6': "Ok Let's Go !",
}

/** "1.6.0-rc1" → "1.6". */
export function milestoneOf(v: string): string {
  const m = /^(\d+)\.(\d+)/.exec(v)
  return m ? `${m[1]}.${m[2]}` : v
}

/** "1.6 - Ok Let's Go !" for a named milestone, null otherwise. */
export function milestoneTitle(v: string = APP_VERSION): string | null {
  const milestone = milestoneOf(v)
  const name = MILESTONE_NAMES[milestone]
  return name ? `${milestone} - ${name}` : null
}
