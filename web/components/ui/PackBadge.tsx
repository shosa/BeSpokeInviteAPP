import { Package } from "lucide-react";

// Segno «PACK» sui pulsanti che aggiungono più prodotti insieme (Invito VIP in console, credito invito dello studio Pro):
// dice a colpo d'occhio che dentro c'è più di una cosa. Il testo completo sta nel title e per gli screen reader.
export function PackBadge({ items, className = "" }: { items: string; className?: string }) {
  return (
    <span className={`pack-badge ${className}`.trim()} title={items}>
      <Package size={12} strokeWidth={2} aria-hidden="true" />
      PACK
      <span className="sr-only">: {items}</span>
    </span>
  );
}
