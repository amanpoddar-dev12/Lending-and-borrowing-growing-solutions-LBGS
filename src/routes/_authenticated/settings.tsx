import { PhoneDisplay } from "@/components/phone-display";
import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery, useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { toast } from "sonner";

import { getMe } from "@/lib/me.functions";
import { getUserSettings, upsertUserSettings, updateMyName } from "@/lib/user-settings.functions";
import { Loader2, Save } from "lucide-react";
import { createAdminUser, listAdmins, setAdminDisabled } from "@/lib/admin-users.functions";
import { Badge } from "@/components/ui/badge";
import { useTheme } from "@/components/theme-provider";
import { LANG_STORAGE_KEY } from "@/i18n";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDate } from "@/lib/format";
import { qk } from "@/lib/query-keys";
import { ClientManagementTab, EmployeeManagementTab } from "@/components/admin/account-management";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { title: "Settings — LBGS" },
      { name: "description", content: "Update your LBGS profile name, appearance, language, and admin accounts." },
      { property: "og:title", content: "Settings — LBGS" },
      { property: "og:description", content: "Update your LBGS profile name, appearance, language, and admin accounts." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: SettingsPage,
});

function SettingsPage() {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery({ queryKey: qk.me, queryFn: () => getMe() });
  const isAdmin = me.role === "admin";

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="font-display text-xl font-semibold sm:text-2xl">{t("settings.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("settings.subtitle")}</p>
      </div>
      <ProfileName name={me.profile?.name ?? ""} />
      <Tabs defaultValue="appearance">
        <TabsList className="h-auto flex-wrap">
          <TabsTrigger value="appearance">{t("settings.tabs.appearance")}</TabsTrigger>
          {isAdmin && <TabsTrigger value="admins">{t("settings.tabs.admins")}</TabsTrigger>}
          {isAdmin && <TabsTrigger value="clients">Client Management</TabsTrigger>}
          {isAdmin && <TabsTrigger value="employees">Employee Management</TabsTrigger>}
        </TabsList>
        <TabsContent value="appearance" className="mt-4">
          <AppearanceTab />
        </TabsContent>
        {isAdmin && (
          <TabsContent value="admins" className="mt-4">
            <AdminsTab />
          </TabsContent>
        )}
        {isAdmin && (
          <TabsContent value="clients" className="mt-4">
            <ClientManagementTab />
          </TabsContent>
        )}
        {isAdmin && (
          <TabsContent value="employees" className="mt-4">
            <EmployeeManagementTab />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}

function ProfileName({ name }: { name: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const save = useServerFn(updateMyName);
  const [value, setValue] = useState(name);
  const [error, setError] = useState("");
  useEffect(() => { setValue(name); }, [name]);
  const mutation = useMutation({
    mutationFn: (next: string) => save({ data: { name: next } }),
    onSuccess: async (profile) => {
      qc.setQueryData<Awaited<ReturnType<typeof getMe>>>(qk.me, (current) =>
        current && current.profile ? { ...current, profile: { ...current.profile, name: profile.name } } : current);
      toast.success(t("settings.profile.saved", { defaultValue: "Name updated" }));
      await qc.invalidateQueries();
    },
    onError: (e: Error) => setError(e.message),
  });
  return (
    <section className="border-b pb-6">
      <h2 className="mb-4 font-display text-lg font-semibold">{t("settings.profile.title", { defaultValue: "Your profile" })}</h2>
      <form className="flex flex-col items-start gap-3 sm:flex-row sm:items-end" onSubmit={(e) => {
        e.preventDefault();
        setError("");
        const next = value.trim();
        if (next.length < 2 || next.length > 100) {
          setError(t("settings.profile.invalid", { defaultValue: "Enter a name between 2 and 100 characters" }));
          return;
        }
        mutation.mutate(next);
      }}>
        <div className="w-full space-y-1.5 sm:max-w-sm">
          <Label htmlFor="profile-name">{t("settings.admins.name", { defaultValue: "Name" })}</Label>
          <Input id="profile-name" autoComplete="name" maxLength={100} value={value} disabled={mutation.isPending}
            aria-invalid={Boolean(error)} aria-describedby={error ? "profile-name-error" : undefined}
            onChange={(e) => { setValue(e.target.value); setError(""); }} />
        </div>
        <Button type="submit" disabled={mutation.isPending || value.trim() === name.trim()}>
          {mutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
          {mutation.isPending ? t("settings.profile.saving", { defaultValue: "Saving…" }) : t("settings.profile.save", { defaultValue: "Save name" })}
        </Button>
      </form>
      {error && <p id="profile-name-error" role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
    </section>
  );
}

function AppearanceTab() {
  const { t, i18n } = useTranslation();
  const { theme, setTheme } = useTheme();
  const save = useServerFn(upsertUserSettings);
  const getSettings = useServerFn(getUserSettings);
  const { data: remote } = useQuery({ queryKey: qk.userSettings, queryFn: () => getSettings() });

  // Hydrate from remote once on load (fall back to local values already applied)
  useEffect(() => {
    if (!remote) return;
    if (remote.language && remote.language !== i18n.language) {
      i18n.changeLanguage(remote.language);
      try { localStorage.setItem(LANG_STORAGE_KEY, remote.language); } catch {}
    }
    if (remote.theme && remote.theme !== theme) {
      setTheme(remote.theme as "light" | "dark" | "system");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remote]);

  async function onThemeChange(v: string) {
    const next = v as "light" | "dark" | "system";
    setTheme(next);
    try { await save({ data: { theme: next } }); toast.success(t("settings.appearance.saved")); }
    catch (e: any) { toast.error(e.message ?? "Failed"); }
  }

  async function onLangChange(v: string) {
    i18n.changeLanguage(v);
    try { localStorage.setItem(LANG_STORAGE_KEY, v); } catch {}
    try { await save({ data: { language: v } }); toast.success(t("settings.appearance.saved")); }
    catch (e: any) { toast.error(e.message ?? "Failed"); }
  }

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>{t("settings.appearance.theme")}</CardTitle>
          <CardDescription>{t("settings.appearance.themeDesc")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Select value={theme} onValueChange={onThemeChange}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="light">{t("settings.appearance.light")}</SelectItem>
              <SelectItem value="dark">{t("settings.appearance.dark")}</SelectItem>
              <SelectItem value="system">{t("settings.appearance.system")}</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("settings.appearance.language")}</CardTitle>
          <CardDescription>{t("settings.appearance.languageDesc")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Select value={i18n.language.slice(0, 2)} onValueChange={onLangChange}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="en">English</SelectItem>
              <SelectItem value="hi">हिन्दी (Hindi)</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>
    </div>
  );
}

const adminFormSchema = z.object({
  name: z.string().trim().min(2, "Name too short").max(100),
  phone: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{7,14}$/, "Phone must be in E.164 format, e.g. +919876543210"),
});

function AdminsTab() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const list = useServerFn(listAdmins);
  const create = useServerFn(createAdminUser);
  const { data: admins, isLoading } = useQuery({ queryKey: qk.admins, queryFn: () => list() });
  const setDisabled = useServerFn(setAdminDisabled);
  const toggle = useMutation({
    mutationFn: (v: { userId: string; disabled: boolean }) => setDisabled({ data: v }),
    onSuccess: (_r, v) => {
      toast.success(v.disabled ? "Admin disabled" : "Admin enabled");
      qc.invalidateQueries({ queryKey: qk.admins });
    },
    onError: (e: any) => toast.error(e.message ?? "Failed"),
  });

  const [form, setForm] = useState({ name: "", phone: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrors({});
    const parsed = adminFormSchema.safeParse(form);
    if (!parsed.success) {
      const fieldErrs: Record<string, string> = {};
      for (const issue of parsed.error.issues) fieldErrs[issue.path[0] as string] = issue.message;
      setErrors(fieldErrs);
      return;
    }
    setSubmitting(true);
    try {
      await create({
        data: {
          name: form.name,
          phone: form.phone,
        },
      });
      toast.success(t("settings.admins.success"));
      setForm({ name: "", phone: "" });
      qc.invalidateQueries({ queryKey: qk.admins });
    } catch (e: any) {
      toast.error(e.message ?? "Failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t("settings.admins.title")}</CardTitle>
          <CardDescription>{t("settings.admins.desc")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="a-name">{t("settings.admins.name")}</Label>
              <Input id="a-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              {errors.name && <p className="text-xs text-destructive">{errors.name}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="a-phone">Phone number</Label>
              <Input id="a-phone" type="tel" placeholder="+919876543210" autoComplete="off" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              {errors.phone && <p className="text-xs text-destructive">{errors.phone}</p>}
            </div>
            <div className="md:col-span-2">
              <p className="mb-2 text-xs text-muted-foreground">E.164 format, including country code. This phone is used for OTP sign-in.</p>
              <Button type="submit" disabled={submitting}>
                {submitting ? t("settings.admins.creating") : t("settings.admins.create")}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>




      <Card>
        <CardHeader>
          <CardTitle>{t("settings.admins.existing")}</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>Since</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(admins ?? []).map((a) => (
                  <TableRow key={a.user_id}>
                    <TableCell>{a.name}{a.is_self && <span className="ml-1 text-xs text-muted-foreground">(you)</span>}</TableCell>
                    <TableCell>{a.phone ? <PhoneDisplay phone={a.phone} canReveal /> : <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell>{fmtDate(a.created_at)}</TableCell>
                    <TableCell>{a.disabled ? <Badge variant="destructive">Disabled</Badge> : <Badge>Active</Badge>}</TableCell>
                    <TableCell className="text-right">
                      {!a.is_self && (
                        <Button
                          size="sm"
                          variant={a.disabled ? "outline" : "destructive"}
                          disabled={toggle.isPending}
                          onClick={() => {
                            if (!a.disabled && !confirm(`Disable ${a.name || "this admin"}? They will be signed out and unable to sign in.`)) return;
                            toggle.mutate({ userId: a.user_id, disabled: !a.disabled });
                          }}
                        >
                          {a.disabled ? "Enable" : "Disable"}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {(admins ?? []).length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-sm text-muted-foreground">No admins yet</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>

          )}
        </CardContent>
      </Card>
    </div>
  );
}
