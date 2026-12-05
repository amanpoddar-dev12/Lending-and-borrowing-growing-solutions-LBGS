import { Input } from "@/components/ui/input";
import { normalizeIndianPhone } from "@/lib/phone";

/** Local 10 digits from any stored phone (+91XXXXXXXXXX → XXXXXXXXXX). */
export function toLocalDigits(phone: string | null | undefined): string {
  const n = normalizeIndianPhone(phone ?? "");
  return n.startsWith("+91") ? n.slice(3) : (phone ?? "").replace(/\D/g, "").slice(-10);
}

/**
 * Indian mobile field with a fixed +91 prefix. The value passed in/out is the
 * full +91XXXXXXXXXX form so storage stays consistent everywhere.
 */
export function InPhoneInput({
  value,
  onChange,
  id,
}: {
  value: string;
  onChange: (fullPhone: string) => void;
  id?: string;
}) {
  const local = toLocalDigits(value);
  return (
    <div className="flex">
      <span className="inline-flex items-center rounded-l-md border border-r-0 border-input bg-muted px-3 text-sm text-muted-foreground">
        +91
      </span>
      <Input
        id={id}
        className="rounded-l-none"
        inputMode="numeric"
        autoComplete="tel-national"
        maxLength={10}
        placeholder="9876543210"
        value={local}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "").slice(0, 10);
          onChange(digits ? `+91${digits}` : "");
        }}
      />
    </div>
  );
}
