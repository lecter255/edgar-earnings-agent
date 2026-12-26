import type { Unit } from "../sec/companies.ts";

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

/** Change from a year earlier: percent for amounts, points for percentages. Null when the base is zero or a
 * loss, where a percentage would mislead. */
export function change(now: number, before: number, unit: Unit): string | null {
  if (unit === "percent") return `${plus(now - before)} points`;
  if (before <= 0 || now < 0) return null;
  return `${plus((now / before - 1) * 100)}%`;
}

const plus = (value: number) => {
  const rounded = Number(value.toFixed(1));
  return `${rounded > 0 ? "+" : ""}${rounded}`;
};
