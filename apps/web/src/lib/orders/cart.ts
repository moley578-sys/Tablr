export type CartModifier = {
  id?: string;
  label: string;
  price_delta?: number;
};

export type CartLineInput = {
  name?: string;
  qty?: number;
  quantity?: number;
  price?: number;
  unitPrice?: number;
  modifiers?: CartModifier[];
};

export type PricedLine = {
  name: string;
  quantity: number;
  unitPriceCents: number;
  modifiers: { id?: string; label: string; priceDeltaCents: number }[];
};

export type PricedCart = {
  lines: PricedLine[];
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  taxMode: "unknown" | "inclusive" | "exclusive";
  taxRate: number;
};

const MAX_LINES = 40;
const MAX_QTY = 50;
const MIN_UNIT = 50;
const MAX_UNIT = 50_000;
const MAX_TOTAL = 500_000;

function dollarsToCents(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

export function priceCart(
  rawLines: CartLineInput[],
  tax: { mode?: string; rate?: number | string | null },
): PricedCart {
  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    throw new Error("Add items before checking out.");
  }
  if (rawLines.length > MAX_LINES) {
    throw new Error("Too many items in this cart.");
  }

  const lines: PricedLine[] = rawLines.map((raw, index) => {
    const name = String(raw.name || "").trim().slice(0, 120);
    const quantity = Math.round(Number(raw.qty ?? raw.quantity) || 0);
    if (!name) throw new Error(`Item ${index + 1} is missing a name.`);
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > MAX_QTY) {
      throw new Error(`Invalid quantity for ${name}.`);
    }
    const modifiers = Array.isArray(raw.modifiers)
      ? raw.modifiers
          .filter((m) => m && String(m.label || "").trim())
          .slice(0, 20)
          .map((m) => ({
            id: m.id ? String(m.id).slice(0, 40) : undefined,
            label: String(m.label).trim().slice(0, 80),
            priceDeltaCents: dollarsToCents(m.price_delta),
          }))
      : [];
    const unitPriceCents = dollarsToCents(raw.price ?? raw.unitPrice);
    if (unitPriceCents < MIN_UNIT || unitPriceCents > MAX_UNIT) {
      throw new Error(`Price for ${name} is not valid.`);
    }
    return { name, quantity, unitPriceCents, modifiers };
  });

  const subtotalCents = lines.reduce(
    (sum, line) => sum + line.unitPriceCents * line.quantity,
    0,
  );

  const modeRaw = String(tax.mode || "unknown").toLowerCase();
  const taxMode: PricedCart["taxMode"] =
    modeRaw === "exclusive" || modeRaw === "inclusive" ? modeRaw : "unknown";
  const parsedRate = Number(tax.rate);
  const taxRate =
    taxMode === "exclusive" &&
    Number.isFinite(parsedRate) &&
    parsedRate > 0 &&
    parsedRate <= 0.15
      ? parsedRate
      : 0;
  const taxCents =
    taxMode === "exclusive" && taxRate
      ? Math.round(subtotalCents * taxRate)
      : 0;
  const totalCents = subtotalCents + taxCents;

  if (totalCents < 50) throw new Error("Cart total is too small to check out.");
  if (totalCents > MAX_TOTAL) throw new Error("Cart total is too large.");

  return { lines, subtotalCents, taxCents, totalCents, taxMode, taxRate };
}
