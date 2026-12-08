import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronLeft, ChevronRight, ExternalLink, Pause, Play } from "lucide-react";
import { listLiveOffers } from "@/lib/offers.functions";
import { OFFER_REFETCH_MS, withImageLinks } from "@/lib/offer-images";
import { readableTextColor, type OfferWithImage } from "@/lib/offers";
import { qk } from "@/lib/query-keys";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const ROTATE_MS = 5000;

/** Client dashboard: current offers. Renders nothing when there are none. */
export function OffersSection() {
  const listFn = useServerFn(listLiveOffers);
  const { data, isLoading } = useQuery({
    queryKey: qk.liveOffers,
    queryFn: async () => withImageLinks(await listFn()),
    refetchInterval: OFFER_REFETCH_MS,
  });

  if (isLoading) {
    return (
      <section aria-label="Special offers" aria-busy="true" className="space-y-2">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </section>
    );
  }
  // An image offer whose picture can't be shown is skipped rather than shown broken.
  const offers = (data ?? []).filter((o) => o.offer_type !== "image" || o.image_src);
  if (offers.length === 0) return null;
  return <OffersCarousel offers={offers} />;
}

function OffersCarousel({ offers }: { offers: OfferWithImage[] }) {
  const count = offers.length;
  const many = count > 1;
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [held, setHeld] = useState(false); // hover or keyboard focus
  const headingId = useId();
  const current = Math.min(index, count - 1);

  // Decided after mount: the server can't know the visitor's motion setting.
  useEffect(() => {
    setPlaying(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, []);

  useEffect(() => {
    if (!many || !playing || held) return;
    const id = setTimeout(() => setIndex((i) => (Math.min(i, count - 1) + 1) % count), ROTATE_MS);
    return () => clearTimeout(id);
  }, [many, playing, held, current, count]);

  const go = (step: number) => setIndex((current + step + count) % count);

  return (
    <section
      aria-labelledby={headingId}
      aria-roledescription={many ? "carousel" : undefined}
      className="space-y-2"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setHeld(false);
      }}
      onKeyDown={(e) => {
        if (!many) return;
        if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
        if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id={headingId} className="font-display text-lg font-semibold">Special Offers</h2>
        {many && (
          <div className="flex shrink-0 items-center gap-1">
            <Button type="button" size="icon" variant="ghost" className="size-8" onClick={() => setPlaying((p) => !p)}
              aria-label={playing ? "Pause offers" : "Play offers"}>
              {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
            </Button>
            <Button type="button" size="icon" variant="outline" className="size-8" onClick={() => go(-1)} aria-label="Previous offer">
              <ChevronLeft className="size-4" />
            </Button>
            <Button type="button" size="icon" variant="outline" className="size-8" onClick={() => go(1)} aria-label="Next offer">
              <ChevronRight className="size-4" />
            </Button>
          </div>
        )}
      </div>

      {/* All slides share one grid cell, so the height never jumps between offers. */}
      <div className="grid" aria-live={many && playing && !held ? "off" : "polite"}>
        {offers.map((o, i) => (
          <div
            key={o.id}
            role={many ? "group" : undefined}
            aria-roledescription={many ? "slide" : undefined}
            aria-label={many ? `Offer ${i + 1} of ${count}: ${o.title}` : undefined}
            aria-hidden={i !== current}
            inert={i !== current}
            className={cn(
              "col-start-1 row-start-1 min-w-0 transition-opacity duration-500 motion-reduce:transition-none",
              i === current ? "opacity-100" : "pointer-events-none opacity-0",
            )}
          >
            <OfferCard offer={o} first={i === 0} />
          </div>
        ))}
      </div>

      {many && (
        <div className="flex justify-center gap-1.5">
          {offers.map((o, i) => (
            <button
              key={o.id}
              type="button"
              onClick={() => setIndex(i)}
              aria-label={`Show offer ${i + 1}: ${o.title}`}
              aria-current={i === current ? "true" : undefined}
              className="grid size-6 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className={cn("block h-2 rounded-full transition-all", i === current ? "w-5 bg-primary" : "w-2 bg-muted-foreground/40")} />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function CtaLink({ offer, colors }: { offer: OfferWithImage; colors?: { background: string; color: string } }) {
  if (!offer.cta_label || !offer.cta_url) return null;
  return (
    <Button asChild size="sm" className="shrink-0" style={colors}>
      <a href={offer.cta_url} target="_blank" rel="noopener noreferrer">
        {offer.cta_label}
        <ExternalLink className="ml-1 size-3.5" aria-hidden />
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </Button>
  );
}

function OfferCard({ offer, first }: { offer: OfferWithImage; first: boolean }) {
  if (offer.offer_type === "image" && offer.image_src) {
    return (
      <article className="h-full overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-sm">
        <img
          src={offer.image_src}
          alt={offer.image_alt || offer.title}
          width={800}
          height={400}
          fetchPriority={first ? "high" : "low"}
          className="aspect-[2/1] w-full bg-muted object-contain"
        />
        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="min-w-0 font-display text-base font-semibold break-words">{offer.title}</h3>
          <CtaLink offer={offer} />
        </div>
      </article>
    );
  }

  const bg = offer.background_color;
  const fg = bg ? readableTextColor(bg) : null;
  return (
    <article
      className={cn(
        "flex h-full flex-col justify-center gap-3 rounded-xl border border-border p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-6",
        !bg && "bg-primary/5 text-card-foreground",
      )}
      style={bg && fg ? { backgroundColor: bg, color: fg } : undefined}
    >
      <div className="min-w-0 space-y-1">
        <h3 className="font-display text-lg font-semibold break-words">{offer.title}</h3>
        {offer.description && (
          <p className={cn("text-sm whitespace-pre-line break-words", bg ? "opacity-90" : "text-muted-foreground")}>
            {offer.description}
          </p>
        )}
      </div>
      {/* On a custom colour the button swaps the two colours so it always stands out. */}
      <CtaLink offer={offer} {...(bg && fg ? { colors: { background: fg, color: bg } } : {})} />
    </article>
  );
}
