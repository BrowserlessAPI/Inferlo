/**
 * One warning per process for a deprecated export, naming its replacement (docs/support.md, "Deprecations").
 * Kept apart from the deprecated wrappers so the AI entry point can use it without loading other modules.
 */
const warned = new Set<string>();

/** Logs "Inferlo: <name> is deprecated ..." once per process and name. */
export function warnDeprecated(name: string, replacement: string): void {
  if (warned.has(name)) return;
  warned.add(name);
  console.warn(`Inferlo: ${name} is deprecated and will be removed before Inferlo 1.0. ${replacement}`);
}
