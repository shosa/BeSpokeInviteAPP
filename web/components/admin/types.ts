// Tipi condivisi della console admin.
export type Tab = "panoramica" | "eventi" | "ordini" | "clienti" | "inviti" | "savethedate" | "album" | "planner" | "template" | "template-std" | "musica" | "file" | "shopify" | "email" | "assistente" | "pro";
export type OrderRow = { id: string; title: string | null; email: string | null; amount_cents: number; source: string; status: string; created_at: string };
export type ShopifyState = { configured: boolean; demo: boolean };
// Apertura di un elemento da un'altra sezione (panoramica, ricerca): scheda cliente, invito o planner.
export type Go = (tab: Tab, target?: { userId?: string; invitationId?: string; plannerId?: string; albumId?: string; orderId?: string; eventKey?: string; view?: string }) => void;
