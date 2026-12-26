import type { Unit } from "./sec/companies.ts";

/** Prints a value the way a person would quote it, with no more digits than the filing gives. */
export function display(value: number, unit: Unit, precision: number): string {
  const sign = value < 0 ? "-" : "";
  const size = Math.abs(value);
  if (unit === "percent") return `${value}%`;
  if (size === 0) return "$0";
  if (unit === "USD/share") return `${sign}$${size.toFixed(2)}`;
  const [divisor, suffix] = size >= 1e9 ? [1e9, " billion"] : [1e6, " million"];
  const digits = Math.min(3, Math.max(0, Math.round(Math.log10(divisor / precision))));
  const amount = (size / divisor)
    .toFixed(digits)
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "");
  return `${sign}$${amount}${suffix}`;
}

/** The same value in the least room: $92.3B, $978M, $1.22, 49.8%. */
export function short(value: number, unit: Unit, precision = 0): string {
  if (unit === "percent") return `${value.toFixed(Number.isInteger(value) ? 0 : 1)}%`;
  if (unit === "USD/share") return display(value, unit, 0.01);
  const sign = value < 0 ? "-" : "";
  const size = Math.abs(value);
  // 999.6 million would round up to $1000M.
  if (size >= 999.5e6) return `${sign}$${(size / 1e9).toFixed(size < 9.995e9 && precision < 1e8 ? 2 : 1)}B`;
  return `${sign}$${(size / 1e6).toFixed(size < 99.95e6 && size % 1e6 ? 1 : 0)}M`;
}

/** Change from a year earlier: percent for amounts, points for percentages. Null when the base is zero or a
 * loss, where a percentage would mislead, or when the filing rounds both amounts too much to tell. NVIDIA's $8.2
 * billion against $5.8 billion could be anything from 40% to 43%. */
export function change(now: number, before: number, unit: Unit, precision = 0): string | null {
  if (unit === "percent") return `${plus(now - before)} points`;
  if (before <= 0 || now < 0) return null;
  // How far the percentage could be off, when each amount may be off by half its last digit. Earnings per share are
  // defined to the cent, so theirs isn't.
  const doubt = (now / before) * (precision / 2 / Math.max(now, precision) + precision / 2 / before) * 100;
  if (doubt > 1 && unit === "USD") return null;
  return `${plus((now / before - 1) * 100, unit === "USD" && doubt > 0.3 ? 0 : 1)}%`;
}

const plus = (value: number, digits = 1) => {
  const rounded = Number(value.toFixed(digits));
  return `${rounded > 0 ? "+" : ""}${rounded}`;
};
