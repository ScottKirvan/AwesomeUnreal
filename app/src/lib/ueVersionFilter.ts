export const UE_UNTAGGED = 'untagged';

export function matchesUeVersions(versions: readonly string[], selected: ReadonlySet<string>): boolean {
  if (selected.size === 0) return true;
  if (versions.length === 0) return selected.has(UE_UNTAGGED);
  return versions.some((v) => selected.has(v));
}
