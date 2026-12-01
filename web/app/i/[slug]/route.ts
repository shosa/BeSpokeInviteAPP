import { publicPage } from "@/lib/publicPage";

export const dynamic = "force-dynamic";

// Invito pubblicato (i Save the date sono su /s/: un link /i/ di un Save the date rimanda lì). Vedi lib/publicPage.
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return publicPage(req, slug, "i");
}
