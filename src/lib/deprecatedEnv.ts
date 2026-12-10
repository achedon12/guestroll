/**
 * Environment variables on their way out (see docs/stability.md): a renamed
 * one keeps working under its old name, as an alias, with a `[config]`
 * warning at every start, until the next major version removes it.
 *
 * To rename a variable, read the new name in config.ts and add an entry here:
 * `{ name: "OLD_NAME", replacement: "NEW_NAME", since: "1.2.0" }`. Say so in
 * the CHANGELOG's Upgrading section and in docs/configuration.md.
 */

export interface DeprecatedVariable {
  /** The name going away. */
  name: string;
  /** Its new name. The old one is read in its place while the new one is unset. */
  replacement?: string;
  /** The release that deprecated it, e.g. `1.2.0`. */
  since: string;
  /** What to do instead, for a variable removed without a replacement. */
  hint?: string;
}

/** Every deprecated variable. Empty: nothing is on its way out. */
export const DEPRECATED_VARIABLES: readonly DeprecatedVariable[] = [];

/** The major version that may remove what `since` deprecated: 1.2.0 → 2.0.0. */
export function removalVersion(since: string): string {
  const major = /^v?(\d+)\./.exec(since.trim());
  return major ? `${Number(major[1]) + 1}.0.0` : "the next major version";
}

const isSet = (value: string | undefined): value is string => value !== undefined && value.trim() !== "";

/**
 * Copies each deprecated variable that is set to its replacement when that
 * one is unset (so config.ts only reads the new names), and returns one
 * warning per deprecated variable found. A blank value counts as unset, as
 * everywhere in the configuration.
 */
export function applyDeprecatedVariables(
  env: Record<string, string | undefined>,
  list: readonly DeprecatedVariable[] = DEPRECATED_VARIABLES,
): string[] {
  const warnings: string[] = [];
  for (const variable of list) {
    const value = env[variable.name];
    if (!isSet(value)) continue;
    const removal = removalVersion(variable.since);
    if (!variable.replacement) {
      warnings.push(
        `[config] ${variable.name} is deprecated since ${variable.since} and will be removed in ${removal}${variable.hint ? `: ${variable.hint}` : "."}`,
      );
    } else if (isSet(env[variable.replacement])) {
      warnings.push(
        `[config] ${variable.name} is deprecated since ${variable.since} and ignored: ${variable.replacement} is set too. Remove ${variable.name}, which will stop working in ${removal}.`,
      );
    } else {
      env[variable.replacement] = value;
      warnings.push(
        `[config] ${variable.name} is deprecated since ${variable.since}: rename it ${variable.replacement}. It is read as ${variable.replacement} until ${removal} removes it.`,
      );
    }
  }
  return warnings;
}

const applied = globalThis as unknown as { guestrollDeprecatedEnvApplied?: boolean };

/**
 * Applies the aliases to `process.env` and logs the warnings, once per
 * process: each server bundle evaluates config.ts on its own, and after the
 * first pass the old and the new name would both look set.
 */
export function applyDeprecatedEnv(warn: (message: string) => void = console.warn): void {
  if (applied.guestrollDeprecatedEnvApplied) return;
  applied.guestrollDeprecatedEnvApplied = true;
  for (const message of applyDeprecatedVariables(process.env)) warn(message);
}
