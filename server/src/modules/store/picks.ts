// Ten researched dropship picks for December 2026 (UK store), loaded on request into
// a business's product list. Costs are supplier list prices converted at
// 1 USD = £0.7695 (mid-market, 7 Dec 2026); shipping is an estimate for standard
// China-to-UK post. Both must be checked against the live supplier listing before
// a product goes on sale.

export interface Pick {
  title: string;
  category: string;
  description: string;
  supplier: string;
  supplierRef: string;
  shipsFrom: string;
  costMinor: number;
  shippingMinor: number;
  priceMinor: number;
  compareAtMinor: number | null;
  evidence: string;
}

export const DECEMBER_2026_PICKS: Pick[] = [
  {
    title: "Sherpa Wearable Blanket Hoodie",
    category: "Home & cosy",
    description: "Oversized sherpa-lined blanket hoodie with a front pocket. One size fits most. The gift for anyone who is always cold.",
    supplier: "CJ Dropshipping",
    supplierRef: "search: wearable blanket hoodie sherpa",
    shipsFrom: "CN",
    costMinor: 923,
    shippingMinor: 616,
    priceMinor: 3499,
    compareAtMinor: null,
    evidence: "TikTok Shop US Black Friday: Comfrt Dreamer Blanket #3 by GMV, 34,076 units (FastMoss, 1 Dec 2026). Wearable blanket wrap ~14K units/30 days on TikTok tracker (Dropified, 25 Nov 2026). Leading Amazon listing 1,000+ bought in 30 days (SourcinBox). 'Comfort blankets' searches +198% (Dropship.io).",
  },
  {
    title: "Galaxy Star Projector Night Light",
    category: "Lighting",
    description: "Turns any bedroom into a moving galaxy of stars and nebula clouds. Remote control, timer and Bluetooth speaker.",
    supplier: "CJ Dropshipping",
    supplierRef: "CJYS3157150",
    shipsFrom: "CN",
    costMinor: 599,
    shippingMinor: 308,
    priceMinor: 2799,
    compareAtMinor: null,
    evidence: "On CJ Dropshipping's '7 winning products for December 2026' (26 Nov 2026). Top AliExpress listing 6,600 sold (Dropified, 25 Nov 2026). Long-running TikTok room-makeover staple.",
  },
  {
    title: "Snowflake Curtain Fairy Lights",
    category: "Christmas decor",
    description: "3 m LED curtain of falling snowflakes with 8 light modes. USB powered, safe for windows and bedroom walls.",
    supplier: "AliExpress",
    supplierRef: "search: snowflake curtain lights USB 8 modes",
    shipsFrom: "CN",
    costMinor: 768,
    shippingMinor: 269,
    priceMinor: 2499,
    compareAtMinor: null,
    evidence: "~18K units in 30 days on TikTok tracker, top AliExpress listing 5,200 sold (Dropified, 25 Nov 2026). CJ lists wall silhouette lights as an early-December winner (26 Nov 2026).",
  },
  {
    title: "Christmas Cottage Flame Aroma Diffuser",
    category: "Home & cosy",
    description: "Cottage-shaped humidifier with a flickering flame-effect mist and warm light. Add a few drops of oil for a cosy room.",
    supplier: "CJ Dropshipping",
    supplierRef: "CJYD3525274",
    shipsFrom: "CN",
    costMinor: 671,
    shippingMinor: 308,
    priceMinor: 2699,
    compareAtMinor: null,
    evidence: "Christmas Cottage Aroma Diffuser is CJ's December 2026 pick #1, selling Dec to Jan (26 Nov 2026). Flame-effect diffusers: top AliExpress listing 1,000 sold (Dropified). Candle-warmer/cosy-home searches +102% with a December peak (Dropship.io).",
  },
  {
    title: "Kids' Mini Digital Camera",
    category: "Kids & gifts",
    description: "Pocket camera for kids with photos, video and fun frames. Rechargeable, 32 GB card included, drop-friendly silicone case.",
    supplier: "CJ Dropshipping",
    supplierRef: "search: kids digital camera 1080p silicone",
    shipsFrom: "CN",
    costMinor: 693,
    shippingMinor: 308,
    priceMinor: 2999,
    compareAtMinor: null,
    evidence: "Leading Amazon listing 3,000+ per month, Temu listings 14K-51K sold (SourcinBox, Oct 2026). Top AliExpress listing 19,300 sold (Dropified). 'Screen-free digital camera' searches +128% (Dropship.io). Needs UKCA/CE and EN71 toy safety papers.",
  },
  {
    title: "Stretchy Noodle Fidget Squishy",
    category: "Kids & gifts",
    description: "Super-stretchy, slow-rise sensory noodle toy. The stocking filler kids are filming on TikTok.",
    supplier: "AliExpress",
    supplierRef: "search: noodle squishy stretchy fidget",
    shipsFrom: "CN",
    costMinor: 390,
    shippingMinor: 231,
    priceMinor: 1299,
    compareAtMinor: null,
    evidence: "~45K units in 30 days on TikTok tracker, the highest of 50 products tracked (Dropified, 25 Nov 2026). Toys and Hobbies +52.6% units on TikTok Shop US in Black Friday week (FastMoss). Needs EN71 toy safety papers.",
  },
  {
    title: "Heatless Silk Curling Rod Set",
    category: "Beauty",
    description: "Overnight heatless curls with a satin rod, scrunchies and clip. No heat damage, works on all hair lengths.",
    supplier: "AliExpress",
    supplierRef: "search: heatless curling rod satin set",
    shipsFrom: "CN",
    costMinor: 192,
    shippingMinor: 192,
    priceMinor: 1499,
    compareAtMinor: null,
    evidence: "Sourcing $0.90-2.50 vs $5-15 retail (SourcinBox, Oct 2026). Heatless curling sets market ~$232M in 2026. Beauty units +42.9% on TikTok Shop US in Black Friday week (FastMoss). Light and cheap to post.",
  },
  {
    title: "Rotary Cheese Grater & Slicer",
    category: "Kitchen",
    description: "Hand-crank drum grater with 3 stainless blades for cheese, veg and nuts. Suction base, dishwasher safe.",
    supplier: "CJ Dropshipping",
    supplierRef: "search: rotary cheese grater 3 drums suction",
    shipsFrom: "CN",
    costMinor: 539,
    shippingMinor: 385,
    priceMinor: 2499,
    compareAtMinor: null,
    evidence: "Leading Amazon listing 10,000+ bought per month, two others 5,000+; Temu top listing 66,000 sold (SourcinBox, Oct 2026). Classic TikTok kitchen-gadget demo product.",
  },
  {
    title: "Heated Eye Massager with Music",
    category: "Wellness",
    description: "Warm compress eye mask with air pressure, vibration and Bluetooth music. Foldable, rechargeable. A self-care gift.",
    supplier: "AliExpress",
    supplierRef: "search: heated eye massager bluetooth foldable",
    shipsFrom: "CN",
    costMinor: 642,
    shippingMinor: 308,
    priceMinor: 2999,
    compareAtMinor: null,
    evidence: "AliExpress wholesale $8.34-13.41, top listing 878 sold (Dropified, 25 Nov 2026). Facial and beauty devices were 3 of the TikTok Shop US Black Friday top 20 (FastMoss). Battery item: check UK shipping line.",
  },
  {
    title: "Retro Handheld Game Console (400 games)",
    category: "Kids & gifts",
    description: "Pocket retro console with 400 built-in classic-style games, 3-inch screen and TV out. Rechargeable.",
    supplier: "AliExpress",
    supplierRef: "search: retro handheld console 400 games",
    shipsFrom: "CN",
    costMinor: 446,
    shippingMinor: 308,
    priceMinor: 2299,
    compareAtMinor: null,
    evidence: "~10K units in 30 days on TikTok tracker, top AliExpress listing 3,900 sold (Dropified, 25 Nov 2026). Phones and Electronics +40.9% units on TikTok Shop US Black Friday week (FastMoss). Avoid listings that name real game brands.",
  },
];
