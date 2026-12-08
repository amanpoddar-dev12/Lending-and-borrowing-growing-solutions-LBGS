CREATE TABLE public.offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 80),
  offer_type text NOT NULL CHECK (offer_type IN ('text', 'image')),
  description text CHECK (description IS NULL OR char_length(description) <= 300),
  background_color text CHECK (background_color IS NULL OR background_color ~ '^#[0-9a-fA-F]{6}$'),
  image_url text CHECK (image_url IS NULL OR image_url ~ '^[A-Za-z0-9._-]+\.(jpg|png|webp)$'),
  image_alt text CHECK (image_alt IS NULL OR char_length(image_alt) <= 160),
  cta_label text CHECK (cta_label IS NULL OR char_length(btrim(cta_label)) BETWEEN 1 AND 40),
  cta_url text CHECK (cta_url IS NULL OR (cta_url ~* '^https?://[^\s]+$' AND char_length(cta_url) <= 500)),
  start_date date,
  end_date date,
  is_active boolean NOT NULL DEFAULT true,
  display_order integer NOT NULL DEFAULT 0 CHECK (display_order BETWEEN 0 AND 9999),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT offers_date_window CHECK (start_date IS NULL OR end_date IS NULL OR end_date >= start_date),
  CONSTRAINT offers_image_required CHECK (offer_type <> 'image' OR image_url IS NOT NULL),
  CONSTRAINT offers_cta_pair CHECK ((cta_label IS NULL) = (cta_url IS NULL))
);
COMMENT ON COLUMN public.offers.image_url IS 'Object name inside the offer-images storage bucket.';

CREATE INDEX offers_live_idx ON public.offers (is_active, display_order);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.offers TO authenticated;
GRANT ALL ON public.offers TO service_role;

ALTER TABLE public.offers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins manage offers" ON public.offers
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Signed-in users read live offers" ON public.offers
  FOR SELECT TO authenticated
  USING (
    is_active
    AND (start_date IS NULL OR start_date <= (now() AT TIME ZONE 'Asia/Kolkata')::date)
    AND (end_date IS NULL OR end_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date)
  );

CREATE TRIGGER offers_set_updated_at BEFORE UPDATE ON public.offers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE POLICY "Signed-in users view offer images" ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id = 'offer-images');
CREATE POLICY "Admins upload offer images" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'offer-images' AND public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins update offer images" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'offer-images' AND public.has_role(auth.uid(), 'admin'))
  WITH CHECK (bucket_id = 'offer-images' AND public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins delete offer images" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'offer-images' AND public.has_role(auth.uid(), 'admin'));