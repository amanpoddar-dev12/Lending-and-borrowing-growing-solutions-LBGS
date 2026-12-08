import { supabase } from "@/integrations/supabase/client";
import { OFFER_IMAGE_BUCKET, OFFER_IMAGE_TYPES, type Offer, type OfferWithImage } from "@/lib/offers";

/** How long a viewing link lasts; lists refetch well before this. */
const LINK_SECONDS = 60 * 60;
export const OFFER_REFETCH_MS = 30 * 60_000;

/** Browser-only: attaches a temporary viewing link to each offer's image. */
export async function withImageLinks(offers: Offer[]): Promise<OfferWithImage[]> {
  const names = [...new Set(offers.map((o) => o.image_url).filter((n): n is string => !!n))];
  const links = new Map<string, string>();
  if (names.length) {
    const { data } = await supabase.storage.from(OFFER_IMAGE_BUCKET).createSignedUrls(names, LINK_SECONDS);
    for (const row of data ?? []) {
      if (row.path && row.signedUrl) links.set(row.path, row.signedUrl);
    }
  }
  return offers.map((o) => ({ ...o, image_src: o.image_url ? (links.get(o.image_url) ?? null) : null }));
}

/** Uploads under a unique name and returns that name. */
export async function uploadOfferImage(file: File): Promise<string> {
  const ext = OFFER_IMAGE_TYPES[file.type];
  if (!ext) throw new Error("Only JPG, PNG or WEBP images are allowed.");
  const name = `${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage
    .from(OFFER_IMAGE_BUCKET)
    .upload(name, file, { contentType: file.type, cacheControl: "31536000", upsert: false });
  if (error) throw new Error(error.message);
  return name;
}

export async function removeOfferImage(name: string): Promise<void> {
  await supabase.storage.from(OFFER_IMAGE_BUCKET).remove([name]);
}
