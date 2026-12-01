export interface OutputSelectionChange<T extends { targetId: string }> {
  retainedResults: T[];
  removedResults: T[];
  addedTargetIds: string[];
  targetsToConvert: string[];
}

export function resolveOutputTargets(
  groupTargets: readonly string[],
  fileOverride?: readonly string[],
): string[] {
  return fileOverride === undefined ? [...groupTargets] : [...fileOverride];
}

export function reconcileOutputSelection<T extends { targetId: string }>(
  currentTargetIds: readonly string[],
  nextTargetIds: readonly string[],
  existingResults: readonly T[],
): OutputSelectionChange<T> {
  const currentTargets = new Set(currentTargetIds);
  const nextTargets = new Set(nextTargetIds);

  const retainedResults = existingResults.filter((result) => nextTargets.has(result.targetId));
  const retainedTargetIds = new Set(retainedResults.map((result) => result.targetId));

  return {
    retainedResults,
    removedResults: existingResults.filter((result) => !nextTargets.has(result.targetId)),
    addedTargetIds: nextTargetIds.filter((targetId) => !currentTargets.has(targetId)),
    targetsToConvert: nextTargetIds.filter((targetId) => !retainedTargetIds.has(targetId)),
  };
}

export interface GroupOutputSelectionItem<T extends { targetId: string }> {
  id: string;
  targetOverride?: readonly string[];
  results?: readonly T[];
}

export interface GroupOutputSelectionChange<T extends { targetId: string }>
  extends OutputSelectionChange<T> {
  itemId: string;
}

export function reconcileGroupOutputSelection<T extends { targetId: string }>(
  currentGroupTargetIds: readonly string[],
  nextGroupTargetIds: readonly string[],
  items: readonly GroupOutputSelectionItem<T>[],
): GroupOutputSelectionChange<T>[] {
  return items.map((item) => ({
    itemId: item.id,
    ...reconcileOutputSelection(
      resolveOutputTargets(currentGroupTargetIds, item.targetOverride),
      resolveOutputTargets(nextGroupTargetIds, item.targetOverride),
      item.results ?? [],
    ),
  }));
}
