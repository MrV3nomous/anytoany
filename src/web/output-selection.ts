export function resolveOutputTargets(
  groupTargets: readonly string[],
  fileOverride?: readonly string[],
): string[] {
  return fileOverride === undefined ? [...groupTargets] : [...fileOverride];
}
