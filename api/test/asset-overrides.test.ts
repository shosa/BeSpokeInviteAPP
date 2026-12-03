import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ADDON_KEYS } from "@inviteme/shared";
import { loadThemes, sampleConfig } from "../src/engine/themes";
import { renderInvitePage } from "../src/engine/page";
import { assetsFor } from "../src/invitationAssets";

// File del template sostituiti dall'amministratore per un solo invito.
const runtime = "";
const loaded = loadThemes();
const withEnvelope = loaded.themes.find((t) => t.manifest.envelope && t.manifest.kind !== "savethedate");
// Un template con la busta disegnata: se nessuno stile installato ce l'ha, lo stesso stile senza la busta-video.
const drawnTheme = loaded.themes.find((t) => !t.manifest.envelope && t.manifest.kind !== "savethedate");
const drawn = drawnTheme ?? (withEnvelope ? { ...withEnvelope, manifest: { ...withEnvelope.manifest, envelope: undefined } } : undefined);
const std = loaded.themes.find((t) => t.manifest.kind === "savethedate");
const render = (theme: NonNullable<typeof drawn>, assets?: Parameters<typeof renderInvitePage>[0]["assets"]) =>
  renderInvitePage({ theme, config: sampleConfig(theme.manifest), slug: "x", features: new Set(ADDON_KEYS), runtime, assets });

describe("sostituzioni dei file del template", () => {
  it("un file del template diventa quello caricato, ovunque compaia (src, poster, css)", { skip: !withEnvelope }, () => {
    const t = withEnvelope!;
    const key = t.manifest.envelope!.video;
    const html = render(t, { files: { [key]: "/api/media/aaaa.mp4" } });
    assert.ok(html.includes('src="/api/media/aaaa.mp4"'));
    assert.ok(!html.includes(`/api/themes/${t.manifest.id}/${key}"`));
  });

  it("busta-video propria su un template con la busta disegnata", { skip: !drawn }, () => {
    const t = drawn!;
    assert.match(render(t), /class="env-card"/);
    const html = render(t, { envelope: "/api/media/busta.mp4", envelopePoster: "/api/media/busta.jpg" });
    assert.match(html, /<video data-cover-video[^>]*poster="\/api\/media\/busta\.jpg"[^>]*src="\/api\/media\/busta\.mp4"/);
    assert.doesNotMatch(html, /class="env-card"/);
  });

  it("il Save the date non prende mai una busta", { skip: !std }, () => {
    assert.doesNotMatch(render(std!, { envelope: "/api/media/busta.mp4" }), /busta\.mp4/);
  });

  it("valori non validi vengono ignorati", { skip: !drawn }, () => {
    const t = drawn!;
    const html = render(t, { envelope: "https://evil.example/x.mp4", files: { "../theme.json": "/api/media/x.jpg", "assets/a.jpg": "javascript:alert(1)" } });
    assert.doesNotMatch(html, /evil\.example|javascript:/);
  });

  it("assetsFor prende solo i file del template in uso", () => {
    const stored = { envelope: "/api/media/e.mp4", files: { a: { "assets/x.jpg": "/api/media/1.jpg" }, b: { "assets/y.jpg": "/api/media/2.jpg" } } };
    assert.deepEqual(assetsFor(stored, "a"), { envelope: "/api/media/e.mp4", files: { "assets/x.jpg": "/api/media/1.jpg" } });
    assert.deepEqual(assetsFor(stored, "c"), { envelope: "/api/media/e.mp4" });
    assert.equal(assetsFor({}, "a"), undefined);
  });
});

describe("modifiche su misura e cambio di template", () => {
  it("hasOverrides riconosce busta propria e file sostituiti, non le sostituzioni tolte", async () => {
    const { hasOverrides } = await import("../src/invitationAssets");
    assert.equal(hasOverrides({}), false);
    assert.equal(hasOverrides(null), false);
    assert.equal(hasOverrides({ files: { a: {} } }), false);
    assert.equal(hasOverrides({ envelope: "/api/media/e.mp4" }), true);
    assert.equal(hasOverrides({ files: { a: { "assets/x.jpg": "/api/media/1.jpg" } } }), true);
  });
});
