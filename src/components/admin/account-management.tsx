import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { listClients, setClientActive } from "@/lib/clients.functions";
import { listEmployees, setEmployeeActive } from "@/lib/employees.functions";
import { listClientAssignments } from "@/lib/clients.functions";
import { assignedEmployeeNames } from "@/lib/client-assignments";
import { qk } from "@/lib/query-keys";
import { invalidateFor } from "@/lib/query-mutations";
import { PhoneDisplay } from "@/components/phone-display";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type Pending = { id: string; name: string; active: boolean; extra?: string } | null;

/** Confirmation that requires typing the account holder's name. */
function ConfirmDeactivate({ target, kind, busy, onCancel, onConfirm }: {
  target: Pending; kind: "client" | "employee"; busy: boolean; onCancel: () => void; onConfirm: () => void;
}) {
  const [typed, setTyped] = useState("");
  const deactivating = !!target?.active;
  const ok = !deactivating || typed.trim().toLowerCase() === (target?.name ?? "").trim().toLowerCase();
  return (
    <AlertDialog open={!!target} onOpenChange={(o) => { if (!o) { setTyped(""); onCancel(); } }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{deactivating ? `Delete ${target?.name}?` : `Restore ${target?.name}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {deactivating
              ? `This deactivates the ${kind} and blocks their sign-in. Past orders, invoices, payments and records are kept.${target?.extra ? " " + target.extra : ""}`
              : `This reactivates the ${kind} and lets them sign in again.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {deactivating && (
          <div className="space-y-1.5">
            <p className="text-sm">Type <span className="font-semibold">{target?.name}</span> to confirm.</p>
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={!ok || busy}
            className={deactivating ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" : ""}
            onClick={(e) => { e.preventDefault(); onConfirm(); setTyped(""); }}
          >
            {busy ? "Working…" : deactivating ? "Delete" : "Restore"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ClientManagementTab() {
  const listFn = useServerFn(listClients);
  const setFn = useServerFn(setClientActive);
  const qc = useQueryClient();
  const { data = [], isLoading } = useQuery({ queryKey: qk.clients, queryFn: () => listFn() });
  const [q, setQ] = useState("");
  const [target, setTarget] = useState<Pending>(null);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data as any[]).filter((c) => !s || c.business_name.toLowerCase().includes(s) || (c.phone ?? "").includes(s));
  }, [data, q]);
  const mut = useMutation({
    mutationFn: (v: { id: string; active: boolean }) => setFn({ data: v }),
    onSuccess: (_r, v) => { toast.success(v.active ? "Client restored" : "Client deleted (deactivated)"); setTarget(null); invalidateFor(qc, "client"); },
    onError: (e: any) => toast.error(e.message),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Client management</CardTitle>
        <CardDescription>Account, contact and assignment details. Deleting keeps all history.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Input placeholder="Search clients…" value={q} onChange={(e) => setQ(e.target.value)} className="sm:max-w-xs" />
        {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
        <ul className="divide-y divide-border rounded-md border border-border">
          {!isLoading && rows.length === 0 && <li className="p-4 text-sm text-muted-foreground">No clients found.</li>}
          {rows.map((c: any) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  {c.business_name}
                  {c.active ? <Badge variant="outline">Active</Badge> : <Badge variant="secondary">Deleted</Badge>}
                  {c.kyc_verified ? <Badge variant="outline">KYC verified</Badge> : <Badge variant="outline">KYC pending</Badge>}
                </div>
                <div className="text-xs text-muted-foreground">
                  {c.contact_person ?? "—"} · <PhoneDisplay phone={c.phone} canReveal /> {c.gst_number ? `· GST ${c.gst_number}` : ""}
                </div>
                <div className="text-xs">Assigned to <span className="font-medium">{assignedEmployeeNames(c)}</span></div>
              </div>
              <Button
                size="sm"
                variant={c.active ? "destructive" : "outline"}
                onClick={() => setTarget({ id: c.id, name: c.business_name, active: c.active })}
              >
                {c.active ? "Delete" : "Restore"}
              </Button>
            </li>
          ))}
        </ul>
        <ConfirmDeactivate
          target={target} kind="client" busy={mut.isPending}
          onCancel={() => setTarget(null)}
          onConfirm={() => target && mut.mutate({ id: target.id, active: !target.active })}
        />
      </CardContent>
    </Card>
  );
}

export function EmployeeManagementTab() {
  const listFn = useServerFn(listEmployees);
  const assignFn = useServerFn(listClientAssignments);
  const setFn = useServerFn(setEmployeeActive);
  const qc = useQueryClient();
  const { data = [], isLoading } = useQuery({ queryKey: qk.employees, queryFn: () => listFn() });
  const { data: assignments = [] } = useQuery({ queryKey: qk.clientAssignments(), queryFn: () => assignFn() });
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of assignments as any[]) m.set(a.employee_id, (m.get(a.employee_id) ?? 0) + 1);
    return m;
  }, [assignments]);
  const [target, setTarget] = useState<Pending>(null);
  const mut = useMutation({
    mutationFn: (v: { id: string; active: boolean }) => setFn({ data: v }),
    onSuccess: (r: any, v) => {
      toast.success(v.active ? "Employee restored" : `Employee deleted (deactivated)${r?.releasedClients ? ` — ${r.releasedClients} client(s) now unassigned` : ""}`);
      setTarget(null);
      qc.invalidateQueries({ queryKey: qk.employees });
      invalidateFor(qc, "clientAssignment");
    },
    onError: (e: any) => toast.error(e.message),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Employee management</CardTitle>
        <CardDescription>Account, contact and assignment details. Deleting keeps all history.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
        <ul className="divide-y divide-border rounded-md border border-border">
          {!isLoading && (data as any[]).length === 0 && <li className="p-4 text-sm text-muted-foreground">No employees yet.</li>}
          {(data as any[]).map((e: any) => {
            const name = e.profiles?.name ?? "Employee";
            const n = counts.get(e.id) ?? 0;
            return (
              <li key={e.id} className="flex flex-wrap items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-medium">
                    {name}
                    {e.active ? <Badge variant="outline">Active</Badge> : <Badge variant="secondary">Deleted</Badge>}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {e.profiles?.phone ? <PhoneDisplay phone={e.profiles.phone} canReveal /> : "—"} · {e.territory ?? "No territory"}
                  </div>
                  <div className="text-xs">{n} assigned client{n === 1 ? "" : "s"}</div>
                </div>
                <Button
                  size="sm"
                  variant={e.active ? "destructive" : "outline"}
                  onClick={() => setTarget({
                    id: e.id, name, active: e.active,
                    extra: n ? `Their ${n} assigned client(s) will become unassigned so you can reassign them.` : undefined,
                  })}
                >
                  {e.active ? "Delete" : "Restore"}
                </Button>
              </li>
            );
          })}
        </ul>
        <ConfirmDeactivate
          target={target} kind="employee" busy={mut.isPending}
          onCancel={() => setTarget(null)}
          onConfirm={() => target && mut.mutate({ id: target.id, active: !target.active })}
        />
      </CardContent>
    </Card>
  );
}
