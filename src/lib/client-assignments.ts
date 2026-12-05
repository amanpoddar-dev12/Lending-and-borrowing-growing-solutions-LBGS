/** Names of the employees assigned to a client (from the embedded list), or "Unassigned". */
export function assignedEmployeeNames(c: {
  client_employees?: Array<{ profiles?: { name?: string | null } | null }> | null;
} | null | undefined): string {
  const names = (c?.client_employees ?? [])
    .map((a) => a.profiles?.name?.trim())
    .filter((n): n is string => !!n);
  return names.length ? names.join(", ") : "Unassigned";
}
