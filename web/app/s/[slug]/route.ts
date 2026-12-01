import { publicPage } from "@/lib/publicPage";

export const dynamic = "force-dynamic";

// Save the date pubblicato (gli inviti sono su /i/: un link /s/ di un invito rimanda lì). Vedi lib/publicPage.
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return publicPage(req, slug, "s");
}
