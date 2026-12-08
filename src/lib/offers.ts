import { z } from "zod";

/** Client-safe offer rules, shared by the admin form and the server. */

export const OFFER_IMAGE_BUCKET = "offer-images";
export const OFFER_IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
export const OFFER_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const OFFER_IMAGE_MIN = { width: 800, height: 400 };
export const OFFER_IMAGE_NAME = /^[A-Za-z0-9._-]+\.(jpg|png|webp)$/;

export type OfferType = "text" | "image";
export type OfferStatus = "active" | "inactive" | "scheduled" | "expired";

export type Offer = {
  id: string;
  title: string;
  offer_type: string;
  description: string | null;
  background_color: string | null;
  /** Object name inside the offer-images bucket. */
  image_url: string | null;
  image_alt: string | null;
  cta_label: string | null;
  cta_url: string | null;
  start_date: string | null;
  end_date: string | null;
  is_active: boolean;
  display_order: number;
  created_at: string;
  updated_at: string;
};

/** An offer plus a temporary viewable link for its image. */
export type OfferWithImage = Offer & { image_src: string | null };

export function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname.includes(".");
  } catch {
    return false;
  }
}

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date");

export const offerInputSchema = z
  .object({
    title: z.string().trim().min(1, "Title is required").max(80, "Title must be 80 characters or fewer"),
    offer_type: z.enum(["text", "image"]),
    description: z.string().trim().max(300, "Description must be 300 characters or fewer").nullable(),
    background_color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Pick a valid colour").nullable(),
    image_url: z.string().regex(OFFER_IMAGE_NAME, "Upload a JPG, PNG or WEBP image").nullable(),
    image_alt: z.string().trim().max(160, "Alt text must be 160 characters or fewer").nullable(),
    cta_label: z.string().trim().max(40, "Button label must be 40 characters or fewer").nullable(),
    cta_url: z.string().trim().max(500, "Link is too long").nullable(),
    start_date: dateString.nullable(),
    end_date: dateString.nullable(),
    is_active: z.boolean(),
    display_order: z
      .number({ message: "Enter a whole number" })
      .int("Enter a whole number")
      .min(0, "Display order can't be negative")
      .max(9999, "Display order must be 9999 or less"),
  })
  .superRefine((v, ctx) => {
    if (v.offer_type === "image" && !v.image_url) {
      ctx.addIssue({ code: "custom", path: ["image_url"], message: "Upload an image for this offer" });
    }
    if (v.cta_label && !v.cta_url) {
      ctx.addIssue({ code: "custom", path: ["cta_url"], message: "Add a link for the button" });
    }
    if (v.cta_url && !v.cta_label) {
      ctx.addIssue({ code: "custom", path: ["cta_label"], message: "Add a label for the button" });
    }
    if (v.cta_url && !isHttpUrl(v.cta_url)) {
      ctx.addIssue({ code: "custom", path: ["cta_url"], message: "Enter a full link starting with https://" });
    }
    if (v.start_date && v.end_date && v.end_date < v.start_date) {
      ctx.addIssue({ code: "custom", path: ["end_date"], message: "End date can't be before the start date" });
    }
  })
  .transform((v) => ({
    ...v,
    // Blank text is stored as "nothing", and each type keeps only its own fields.
    description: v.offer_type === "text" ? v.description || null : null,
    background_color: v.offer_type === "text" ? v.background_color : null,
    image_url: v.offer_type === "image" ? v.image_url : null,
    image_alt: v.offer_type === "image" ? v.image_alt || null : null,
    cta_label: v.cta_label || null,
    cta_url: v.cta_url || null,
  }));

export type OfferInput = z.infer<typeof offerInputSchema>;

/** Today's date (YYYY-MM-DD) in India, where the business runs. */
export function todayInIndia(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

type StatusFields = Pick<Offer, "is_active" | "start_date" | "end_date">;

export function offerStatus(o: StatusFields, today: string = todayInIndia()): OfferStatus {
  if (!o.is_active) return "inactive";
  if (o.start_date && o.start_date > today) return "scheduled";
  if (o.end_date && o.end_date < today) return "expired";
  return "active";
}

/** Offers clients should see right now, lowest display order first. */
export function liveOffers<T extends StatusFields & Pick<Offer, "display_order" | "created_at">>(
  offers: T[],
  today: string = todayInIndia(),
): T[] {
  return offers
    .filter((o) => offerStatus(o, today) === "active")
    .sort((a, b) => a.display_order - b.display_order || a.created_at.localeCompare(b.created_at));
}

/** Black or white, whichever reads better on the given #rrggbb background. */
export function readableTextColor(hex: string): "#111111" | "#ffffff" {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
  return lum > 0.4 ? "#111111" : "#ffffff";
}
