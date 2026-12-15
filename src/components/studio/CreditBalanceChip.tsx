import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Coins } from "lucide-react";
import { useUiText } from "@/lib/i18n/ui";
import { platformApi } from "@/lib/platform-api";

// The Dashboard and editor headers can both be mounted. Only CSS chooses
// which is visible. Share each read, without retaining any account balance.
const headers = new Set<(value: number | null) => void>();
let latest = 0;
function refreshBalance() {
  const request = ++latest;
  const publish = (value: number | null) => {
    if (request === latest) headers.forEach(update => update(value));
  };
  publish(null);
  // Coalesce headers mounted in the same commit, including Strict Mode.
  queueMicrotask(() => {
    if (request !== latest) return;
    void platformApi.billingSummary()
      .then(result => publish(result.billing.availableCredits))
      .catch(() => publish(null));
  });
}

export function CreditBalanceChip({ refreshKey }: { refreshKey: string }) {
  const ui = useUiText();
  const { i18n } = useTranslation();
  const [credits, setCredits] = useState<number | null>(null);

  useEffect(() => {
    if (!headers.size)
      window.addEventListener("reelassati:credits-changed", refreshBalance);
    headers.add(setCredits);
    refreshBalance();
    return () => {
      headers.delete(setCredits);
      if (!headers.size) {
        latest++;
        window.removeEventListener("reelassati:credits-changed", refreshBalance);
      }
    };
  }, [refreshKey]);

  return (
    <Link
      to="/dashboard/billing"
      aria-label={
        credits === null
          ? ui("Open plan and credits")
          : ui("Available credits: {{credits}}", {
              credits: credits.toLocaleString(i18n.resolvedLanguage),
            })
      }
      className="group hidden items-center gap-2 rounded-pill border border-border bg-surface px-3 py-1.5 text-xs transition-all hover:border-primary/35 hover:shadow-sm sm:flex"
    >
      <span className="relative flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Coins className="h-3 w-3" />
      </span>
      <span className="font-mono font-medium">
        {credits === null
          ? ui("Credits")
          : credits.toLocaleString(i18n.resolvedLanguage)}
      </span>
    </Link>
  );
}
