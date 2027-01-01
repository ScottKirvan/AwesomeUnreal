/** A UE version as shown on a badge: "5.4" becomes "UE 5.4"; catalog labels such as "UE5" already name UE. */
export function ueVersionLabel(version: string): string {
  const trimmed = version.trim();
  return /^ue/i.test(trimmed) ? trimmed : `UE ${trimmed}`;
}
