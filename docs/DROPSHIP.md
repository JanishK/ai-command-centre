# Dropship store

A business can track the products of an online store (dropshipping or not) on its
business page, under **Store products**.

- **Start a dropship store** (Businesses page) creates a business set up for
  e-commerce and loads ten researched December 2026 picks
  (`server/src/modules/store/picks.ts`). Any store-type business can load them from
  its empty product list too.
- Each product keeps its supplier, supplier SKU or search term, cost, post to the
  customer, selling price and the evidence for picking it. The list shows profit per
  sale before ads: price − cost − post − card fees (2% + 25p estimate) − VAT where it
  applies.
- VAT: goods of £135 or less sent from outside the UK straight to a UK customer carry
  UK VAT charged by the seller at the point of sale, so it is taken off the price for
  any product whose "Ships from" isn't GB.
- **Shopify CSV** downloads a Shopify product import file. Every product is a draft
  and unpublished; dropped products are left out. Import it in Shopify admin under
  Products > Import, then map each product to its supplier listing in the CJ or DSers
  app, check it, and publish.

Nothing here places supplier orders, takes payments or posts to social accounts.

## API

| Method | Path | Role |
| --- | --- | --- |
| GET | `/api/businesses/:id/store/products` | viewer |
| POST | `/api/businesses/:id/store/products` | admin |
| PATCH / DELETE | `/api/businesses/:id/store/products/:productId` | admin |
| POST | `/api/businesses/:id/store/load-picks` | admin |
| GET | `/api/businesses/:id/store/shopify.csv` | member |

## Marketing

- `marketing/SCRIPTS.md`: hook, shots, on-screen text and voiceover for all ten picks.
- `marketing/videos/`: renders 1080x1920 vertical teaser videos from `ads.json` with
  Playwright and ffmpeg: `node marketing/videos/render.cjs out/`. Add
  `"image": "file:///path/photo.jpg"` to an ad to use a real product photo.
