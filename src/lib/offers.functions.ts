import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { OFFER_IMAGE_BUCKET, offerInputSchema, todayInIndia, type Offer } from "@/lib/offers";

type Ctx = { supabase: any; userId: string };

async function requireAdmin(ctx: Ctx) {
  const { data } = await ctx.supabase.rpc("has_role", { _user_id: ctx.userId, _role: "admin" });
  if (!data) throw new Error("Only an admin can manage offers.");
}

/** Deletes a stored image once no offer points at it (duplicates share one). */
async function removeImageIfUnused(ctx: Ctx, name: string | null) {
  if (!name) return;
  const { count } = await ctx.supabase
    .from("offers")
    .select("id", { count: "exact", head: true })
    .eq("image_url", name);
  if ((count ?? 0) > 0) return;
  const { error } = await ctx.supabase.storage.from(OFFER_IMAGE_BUCKET).remove([name]);
  if (error) console.error("offer image cleanup failed", error.message);
}

/** Every offer, for the admin page. */
export const listOffers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { data, error } = await context.supabase
      .from("offers")
      .select("*")
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []) as Offer[];
  });

/** Offers that are switched on and inside their dates, for the dashboard. */
export const listLiveOffers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const today = todayInIndia();
    const { data, error } = await context.supabase
      .from("offers")
      .select("*")
      .eq("is_active", true)
      .or(`start_date.is.null,start_date.lte.${today}`)
      .or(`end_date.is.null,end_date.gte.${today}`)
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []) as Offer[];
  });

export const saveOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid().nullable(), offer: offerInputSchema }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { id, offer } = data;

    if (offer.image_url) {
      // Never save an offer whose image did not actually arrive.
      const { data: files, error } = await context.supabase.storage
        .from(OFFER_IMAGE_BUCKET)
        .list("", { search: offer.image_url, limit: 5 });
      if (error || !(files ?? []).some((f: { name: string }) => f.name === offer.image_url)) {
        throw new Error("The image didn't upload. Please choose it again and save.");
      }
    }

    if (!id) {
      const { data: row, error } = await context.supabase.from("offers").insert(offer).select().single();
      if (error) throw new Error(error.message);
      return row as Offer;
    }

    const { data: before, error: readErr } = await context.supabase
      .from("offers")
      .select("image_url")
      .eq("id", id)
      .maybeSingle();
    if (readErr) throw new Error(readErr.message);
    if (!before) throw new Error("This offer no longer exists.");

    const { data: row, error } = await context.supabase
      .from("offers")
      .update(offer)
      .eq("id", id)
      .select()
      .single();
    if (error) throw new Error(error.message);
    if (before.image_url !== offer.image_url) await removeImageIfUnused(context, before.image_url);
    return row as Offer;
  });

export const setOfferActive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), is_active: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { data: row, error } = await context.supabase
      .from("offers")
      .update({ is_active: data.is_active })
      .eq("id", data.id)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("This offer no longer exists.");
    return { ok: true };
  });

export const duplicateOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { data: src, error: readErr } = await context.supabase
      .from("offers")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (readErr) throw new Error(readErr.message);
    if (!src) throw new Error("This offer no longer exists.");
    const { id: _id, created_at: _c, updated_at: _u, ...rest } = src as Offer;
    const suffix = " (copy)";
    const { data: row, error } = await context.supabase
      .from("offers")
      .insert({
        ...rest,
        title: rest.title.slice(0, 80 - suffix.length) + suffix,
        // Copies start switched off so clients never see two of the same offer.
        is_active: false,
      })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return row as Offer;
  });

export const deleteOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { data: row, error } = await context.supabase
      .from("offers")
      .delete()
      .eq("id", data.id)
      .select("image_url")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("This offer no longer exists.");
    await removeImageIfUnused(context, row.image_url);
    return { ok: true };
  });
