// __MISSING_ADMIN_GATE__: admin actions stay closed until the user permissions matrix
// (notes/dev/permissions.md) decides who may use them. Each gated control is marked with the
// same token so they can all be found when this gate gets a real check.
export function adminActionsEnabled(): boolean {
  return false;
}
