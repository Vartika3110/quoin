/**
 * Builds the site-wide Open Graph card.
 *
 *   npm run images:og
 *
 * ## Why there is a card at all
 *
 * A link to quoin.co.in pasted into WhatsApp previewed as a bare URL —
 * no picture, no title, nothing but the hostname. WhatsApp is the channel
 * this business actually runs on (it is how orders are notified; see
 * `src/lib/whatsapp/`), so a shared catalogue link arriving as grey text
 * is the single cheapest piece of reach the storefront was giving away.
 *
 * ## Why this picture
 *
 * It is a crop of `public/hero/under-construction.webp`, which is the
 * photograph the home page already opens with. Two reasons, and neither
 * is taste:
 *
 *   - **The preview should match the page.** Someone who taps a Quoin
 *     link sees this building; a card showing something else would be a
 *     different shop's card.
 *   - **It shows the goods.** The foreground is cement bags, concrete
 *     blocks, brick and steel, which is literally what the catalogue
 *     sells. A wordmark on a coloured field would say "a brand exists"
 *     and nothing else — and `og:title` already carries the words.
 *
 * Anchored to the **bottom** of the source rather than the centre. The
 * centre crop is a handsome picture of a frame against a sky and throws
 * away every bag and block; the materials are the part that says what
 * this is.
 *
 * ## Why JPEG, when everything else here is WebP
 *
 * `src/lib/images/` and `build-nav-thumbnails.ts` write WebP because the
 * consumer is a browser rendering a `<Photo>`. The consumer here is a
 * link-preview crawler, and WhatsApp's and Facebook's are documented
 * against JPEG and PNG. A WebP `og:image` is the kind of thing that
 * works in one client, silently shows nothing in another, and is noticed
 * months later. 1200x630 is the size both of those crawlers scale to.
 *
 * Output is committed, like `public/catalogue/` and the nav thumbnails:
 * it is one 150KB file and not worth a build step that has to run before
 * a shared link previews correctly.
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const PUBLIC = path.join(process.cwd(), "public");
const SOURCE = path.join(PUBLIC, "hero", "under-construction.webp");
const OUT = path.join(PUBLIC, "og", "quoin.jpg");

/** What Facebook, WhatsApp, LinkedIn, Slack and X all scale their card to. */
const WIDTH = 1200;
const HEIGHT = 630;

async function main(): Promise<void> {
  await mkdir(path.dirname(OUT), { recursive: true });

  const info = await sharp(SOURCE)
    .resize(WIDTH, HEIGHT, { fit: "cover", position: "bottom" })
    .jpeg({ quality: 82, mozjpeg: true })
    .toFile(OUT);

  console.log(
    `${path.relative(process.cwd(), OUT)} — ${info.width}x${info.height}, ` +
      `${Math.round(info.size / 1024)}KB`,
  );

  /* WhatsApp declines to fetch a card much over 600KB and shows the bare
     URL instead, which is the exact failure this file exists to fix. The
     crop lands around 150KB; the guard is here so a future source
     photograph cannot quietly reintroduce it. */
  if (info.size > 600_000) {
    throw new Error(
      `${OUT} is ${Math.round(info.size / 1024)}KB. WhatsApp will not ` +
        `preview a card that large — lower the quality or crop tighter.`,
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
