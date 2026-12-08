import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, ImagePlus, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { saveOffer } from "@/lib/offers.functions";
import { removeOfferImage, uploadOfferImage } from "@/lib/offer-images";
import {
  OFFER_IMAGE_MAX_BYTES, OFFER_IMAGE_MIN, OFFER_IMAGE_TYPES, offerInputSchema,
  readableTextColor, type OfferType, type OfferWithImage,
} from "@/lib/offers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type FormState = {
  title: string;
  offer_type: OfferType;
  description: string;
  useBackground: boolean;
  background_color: string;
  image_alt: string;
  cta_label: string;
  cta_url: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
  display_order: string;
};

const DEFAULT_BG = "#1d4ed8";

function initialState(o: OfferWithImage | null): FormState {
  return {
    title: o?.title ?? "",
    offer_type: o?.offer_type === "image" ? "image" : "text",
    description: o?.description ?? "",
    useBackground: !!o?.background_color,
    background_color: o?.background_color ?? DEFAULT_BG,
    image_alt: o?.image_alt ?? "",
    cta_label: o?.cta_label ?? "",
    cta_url: o?.cta_url ?? "",
    start_date: o?.start_date ?? "",
    end_date: o?.end_date ?? "",
    is_active: o?.is_active ?? true,
    display_order: String(o?.display_order ?? 0),
  };
}

function FieldError({ id, message }: { id: string; message: string | undefined }) {
  if (!message) return null;
  return <p id={id} role="alert" className="text-xs text-destructive">{message}</p>;
}

export function OfferFormDialog({
  open, offer, onOpenChange, onSaved,
}: {
  open: boolean;
  offer: OfferWithImage | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const saveFn = useServerFn(saveOffer);
  const [form, setForm] = useState<FormState>(() => initialState(offer));
  const [storedImage, setStoredImage] = useState<string | null>(offer?.image_url ?? null);
  const [storedSrc, setStoredSrc] = useState<string | null>(offer?.image_src ?? null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [sizeWarning, setSizeWarning] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);

  // Reset whenever the dialog opens for a different offer.
  useEffect(() => {
    if (!open) return;
    setForm(initialState(offer));
    setStoredImage(offer?.image_url ?? null);
    setStoredSrc(offer?.image_src ?? null);
    setFile(null);
    setImageError(null);
    setSizeWarning(null);
    setShowErrors(false);
  }, [open, offer]);

  // Local preview of a newly chosen file, released when it changes.
  useEffect(() => {
    if (!file) { setPreview(null); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  const payload = useMemo(() => {
    const order = form.display_order.trim() === "" ? Number.NaN : Number(form.display_order);
    return {
      title: form.title,
      offer_type: form.offer_type,
      description: form.description || null,
      background_color: form.useBackground ? form.background_color : null,
      // A chosen-but-not-yet-uploaded file counts as "has an image" for validation.
      image_url: file ? "pending.jpg" : storedImage,
      image_alt: form.image_alt || null,
      cta_label: form.cta_label.trim() || null,
      cta_url: form.cta_url.trim() || null,
      start_date: form.start_date || null,
      end_date: form.end_date || null,
      is_active: form.is_active,
      display_order: order,
    };
  }, [form, file, storedImage]);

  const errors = useMemo(() => {
    const out: Record<string, string> = {};
    const parsed = offerInputSchema.safeParse(payload);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "form");
        if (!out[key]) out[key] = issue.message;
      }
    }
    return out;
  }, [payload]);
  const shown = (key: string) => (showErrors ? errors[key] : undefined);

  function onPickFile(picked: File | undefined) {
    if (fileInput.current) fileInput.current.value = "";
    if (!picked) return;
    setSizeWarning(null);
    if (!OFFER_IMAGE_TYPES[picked.type]) {
      setImageError("Only JPG, PNG or WEBP images are allowed.");
      return;
    }
    if (picked.size > OFFER_IMAGE_MAX_BYTES) {
      setImageError(`This image is ${(picked.size / 1024 / 1024).toFixed(1)} MB. The limit is 5 MB.`);
      return;
    }
    setImageError(null);
    setFile(picked);
    const probeUrl = URL.createObjectURL(picked);
    const probe = new Image();
    probe.onload = () => {
      if (probe.naturalWidth < OFFER_IMAGE_MIN.width || probe.naturalHeight < OFFER_IMAGE_MIN.height) {
        setSizeWarning(
          `This image is ${probe.naturalWidth}×${probe.naturalHeight} px. It may look blurry — use at least ${OFFER_IMAGE_MIN.width}×${OFFER_IMAGE_MIN.height} px.`,
        );
      }
      URL.revokeObjectURL(probeUrl);
    };
    probe.onerror = () => {
      setFile(null);
      setImageError("This file couldn't be read as an image. Please choose another.");
      URL.revokeObjectURL(probeUrl);
    };
    probe.src = probeUrl;
  }

  function removeImage() {
    setFile(null);
    setStoredImage(null);
    setStoredSrc(null);
    setImageError(null);
    setSizeWarning(null);
  }

  const save = useMutation({
    mutationFn: async () => {
      let imageName = storedImage;
      let uploaded: string | null = null;
      if (form.offer_type === "image" && file) {
        try {
          uploaded = await uploadOfferImage(file);
        } catch {
          // Nothing is saved when the picture didn't make it.
          throw new Error("Image upload failed, so the offer was not saved. Please try again.");
        }
        imageName = uploaded;
      }
      const parsed = offerInputSchema.safeParse({ ...payload, image_url: imageName });
      if (!parsed.success) {
        if (uploaded) await removeOfferImage(uploaded);
        throw new Error(parsed.error.issues[0]?.message ?? "Please check the form.");
      }
      try {
        return await saveFn({ data: { id: offer?.id ?? null, offer: parsed.data } });
      } catch (err) {
        if (uploaded) await removeOfferImage(uploaded);
        throw err;
      }
    },
    onSuccess: () => {
      toast.success(offer ? "Offer updated" : "Offer created");
      onSaved();
      onOpenChange(false);
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Couldn't save the offer"),
  });

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setShowErrors(true);
    if (Object.keys(errors).length > 0 || imageError) {
      toast.error("Please fix the highlighted fields.");
      return;
    }
    save.mutate();
  }

  const imageSrc = preview ?? storedSrc;
  const previewText = readableTextColor(form.background_color);

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!save.isPending) onOpenChange(v); }}>
      <DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{offer ? "Edit offer" : "New offer"}</DialogTitle>
          <DialogDescription>Clients see active offers at the top of their dashboard.</DialogDescription>
        </DialogHeader>

        <form onSubmit={onSubmit} noValidate className="grid gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="offer-title">Title *</Label>
              <span className="text-xs text-muted-foreground">{form.title.length}/80</span>
            </div>
            <Input id="offer-title" value={form.title} maxLength={80}
              aria-invalid={!!shown("title")} aria-describedby="offer-title-error"
              onChange={(e) => set("title", e.target.value)} />
            <FieldError id="offer-title-error" message={shown("title")} />
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Offer type</legend>
            <RadioGroup value={form.offer_type} onValueChange={(v) => set("offer_type", v === "image" ? "image" : "text")} className="flex gap-6">
              <div className="flex items-center gap-2">
                <RadioGroupItem value="text" id="offer-type-text" />
                <Label htmlFor="offer-type-text" className="font-normal">Text</Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem value="image" id="offer-type-image" />
                <Label htmlFor="offer-type-image" className="font-normal">Image</Label>
              </div>
            </RadioGroup>
          </fieldset>

          {form.offer_type === "text" ? (
            <>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="offer-description">Description</Label>
                  <span className="text-xs text-muted-foreground">{form.description.length}/300</span>
                </div>
                <Textarea id="offer-description" rows={3} maxLength={300} value={form.description}
                  aria-invalid={!!shown("description")} aria-describedby="offer-description-error"
                  onChange={(e) => set("description", e.target.value)} />
                <FieldError id="offer-description-error" message={shown("description")} />
              </div>
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Switch id="offer-use-bg" checked={form.useBackground} onCheckedChange={(v) => set("useBackground", v)} />
                  <Label htmlFor="offer-use-bg" className="font-normal">Use a background colour</Label>
                </div>
                {form.useBackground && (
                  <div className="flex items-center gap-3">
                    <input id="offer-bg" type="color" aria-label="Background colour" value={form.background_color}
                      onChange={(e) => set("background_color", e.target.value)}
                      className="h-9 w-14 cursor-pointer rounded-md border border-input bg-background p-1" />
                    <span className="rounded-md border border-border px-3 py-1.5 text-sm"
                      style={{ backgroundColor: form.background_color, color: previewText }}>
                      Preview text
                    </span>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="offer-image">Image *</Label>
                <input ref={fileInput} id="offer-image" type="file" className="sr-only"
                  accept="image/jpeg,image/png,image/webp"
                  aria-describedby="offer-image-help offer-image-error"
                  onChange={(e) => onPickFile(e.target.files?.[0])} />
                {imageSrc ? (
                  <div className="relative overflow-hidden rounded-lg border border-border">
                    <img src={imageSrc} alt={form.image_alt || form.title || "Offer image preview"}
                      className="aspect-[2/1] w-full bg-muted object-cover" />
                    <div className="absolute right-2 top-2 flex gap-2">
                      <Button type="button" size="sm" variant="secondary" onClick={() => fileInput.current?.click()}>Replace</Button>
                      <Button type="button" size="sm" variant="destructive" onClick={removeImage}>
                        <X className="mr-1 size-4" />Remove
                      </Button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => fileInput.current?.click()}
                    className="flex aspect-[2/1] w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-input bg-muted/40 text-sm text-muted-foreground transition hover:border-primary hover:text-foreground">
                    <ImagePlus className="size-6" />
                    Choose an image
                  </button>
                )}
                <p id="offer-image-help" className="text-xs text-muted-foreground">JPG, PNG or WEBP, up to 5 MB. Best at 800×400 px or larger.</p>
                <FieldError id="offer-image-error" message={imageError ?? shown("image_url")} />
                {sizeWarning && (
                  <p role="status" className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-xs text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{sizeWarning}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="offer-alt">Image description (optional)</Label>
                <Input id="offer-alt" value={form.image_alt} maxLength={160} placeholder="Defaults to the title"
                  aria-invalid={!!shown("image_alt")} onChange={(e) => set("image_alt", e.target.value)} />
                <p className="text-xs text-muted-foreground">Read aloud to people who can't see the image.</p>
                <FieldError id="offer-alt-error" message={shown("image_alt")} />
              </div>
            </>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="offer-cta-label">Button label (optional)</Label>
              <Input id="offer-cta-label" value={form.cta_label} maxLength={40} placeholder="Shop now"
                aria-invalid={!!shown("cta_label")} aria-describedby="offer-cta-label-error"
                onChange={(e) => set("cta_label", e.target.value)} />
              <FieldError id="offer-cta-label-error" message={shown("cta_label")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="offer-cta-url">Button link (optional)</Label>
              <Input id="offer-cta-url" type="url" inputMode="url" value={form.cta_url} placeholder="https://"
                aria-invalid={!!shown("cta_url")} aria-describedby="offer-cta-url-error"
                onChange={(e) => set("cta_url", e.target.value)} />
              <FieldError id="offer-cta-url-error" message={shown("cta_url")} />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="offer-start">Start date (optional)</Label>
              <Input id="offer-start" type="date" value={form.start_date}
                aria-invalid={!!shown("start_date")} onChange={(e) => set("start_date", e.target.value)} />
              <FieldError id="offer-start-error" message={shown("start_date")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="offer-end">End date (optional)</Label>
              <Input id="offer-end" type="date" value={form.end_date} min={form.start_date || undefined}
                aria-invalid={!!shown("end_date")} aria-describedby="offer-end-error"
                onChange={(e) => set("end_date", e.target.value)} />
              <FieldError id="offer-end-error" message={shown("end_date")} />
            </div>
            <p className="text-xs text-muted-foreground sm:col-span-2">Leave both empty to run the offer until you switch it off.</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="offer-order">Display order</Label>
              <Input id="offer-order" type="number" min={0} max={9999} step={1} value={form.display_order}
                aria-invalid={!!shown("display_order")} aria-describedby="offer-order-help offer-order-error"
                onChange={(e) => set("display_order", e.target.value)} />
              <p id="offer-order-help" className="text-xs text-muted-foreground">Lower numbers show first.</p>
              <FieldError id="offer-order-error" message={shown("display_order")} />
            </div>
            <div className="flex items-center gap-2 sm:pt-7">
              <Switch id="offer-active" checked={form.is_active} onCheckedChange={(v) => set("is_active", v)} />
              <Label htmlFor="offer-active" className="font-normal">Active</Label>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Loader2 className="mr-1 size-4 animate-spin" />}
              {save.isPending ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
