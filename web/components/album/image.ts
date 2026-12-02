// Foto ridotte nel browser prima del caricamento: JPEG con il lato lungo al massimo `side` px. Ridisegnarla toglie i
// metadati (posizione GPS compresa); l'orientamento della fotocamera è già applicato dal browser.
export async function decodeImage(file: File): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
}

export function toJpeg(src: ImageBitmap | HTMLImageElement, side: number, quality: number): Promise<Blob> {
  const w0 = "naturalWidth" in src ? src.naturalWidth : src.width;
  const h0 = "naturalHeight" in src ? src.naturalHeight : src.height;
  const k = Math.min(1, side / Math.max(w0, h0));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w0 * k));
  canvas.height = Math.max(1, Math.round(h0 * k));
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.reject(new Error("canvas"));
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("jpeg"))), "image/jpeg", quality));
}

// Copertina dell'album: la foto ridotta (lato lungo 2000 px) caricata sul server; ritorna l'errore o null.
export async function uploadAlbumCover(albumId: string, file: File, en: boolean): Promise<{ error: string | null; cover?: string }> {
  let blob: Blob;
  try {
    const img = await decodeImage(file);
    blob = await toJpeg(img, 2000, 0.88);
    if ("close" in img) img.close();
  } catch {
    return { error: en ? "Unsupported format: choose a photo" : "Formato non supportato: scegli una foto" };
  }
  const form = new FormData();
  form.append("photo", blob, "cover.jpg");
  const res = await fetch(`/api/albums/${albumId}/cover`, { method: "POST", body: form });
  const out = (await res.json().catch(() => ({}))) as { error?: string; cover?: string };
  if (!res.ok) return { error: out.error ?? (en ? "Upload failed" : "Caricamento non riuscito") };
  return { error: null, cover: out.cover };
}
