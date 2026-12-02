// Formattazione per la console: importi in euro e date nella lingua della pagina (<html lang>, impostata dal layout).
const locale = () => (typeof document !== "undefined" && document.documentElement.lang === "en" ? "en-GB" : "it-IT");
export const fmtEuro = (cents: number) => new Intl.NumberFormat(locale(), { style: "currency", currency: "EUR" }).format(cents / 100);
export const fmtDate = (iso: string) => new Date(iso).toLocaleString(locale(), { dateStyle: "short", timeStyle: "short" });

// Data corta per le tabelle: «12 nov» quest'anno, «12/11/25» negli altri.
export const fmtShort = (iso: string) => {
  const d = new Date(iso);
  return d.getFullYear() === new Date().getFullYear()
    ? d.toLocaleDateString(locale(), { day: "numeric", month: "short" })
    : d.toLocaleDateString(locale(), { day: "2-digit", month: "2-digit", year: "2-digit" });
};
