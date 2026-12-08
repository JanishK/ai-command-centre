// One entry per vertical ad. Timings are in seconds; the composition runs at 30 fps.
// Copy comes from each product's Shopify description: keep claims to what it says.
export interface Ad {
  id: string;
  duration: number;
  beats: [number, number, number]; // ends of: hook, reveal, benefits (price runs to the end)
  colors: { top: string; bottom: string; accent: string; box: string; ribbon: string };
  snow: boolean;
  stars?: boolean;
  kicker: string;
  hook: string; // *word* is highlighted
  photos: string[]; // files in public/: first is the hero, the rest show during the benefits
  name: string;
  benefits: string[];
  offerKicker: string;
  price: string;
  offer: string;
  note?: string; // small print under the offer
  cta: string;
}

const BEATS: Ad["beats"] = [2.8, 6.6, 11.4];
const OFFER = "Ships from the UK · free delivery over £50";
const CTA = "Tap the link to shop";
const p = (id: string) => [1, 2, 3].map((n) => `products/${id}-${n}.jpg`);

export const ADS: Ad[] = [
  {
    id: "nail-file", duration: 15, beats: BEATS, snow: true,
    colors: { top: "#f9a8d4", bottom: "#4a044e", accent: "#fbcfe8", box: "#db2777", ribbon: "#fdf2f8" },
    kicker: "Manicure night in", hook: "Salon-style nails *at home*.",
    photos: p("nail-file"), name: "Cordless Electric Nail File Kit",
    benefits: ["Cordless and USB rechargeable", "Adjustable speed", "Swap-in sanding and polishing heads"],
    offerKicker: "Gift idea", price: "£19.99", offer: OFFER, cta: CTA,
  },
  {
    id: "shaver", duration: 15, beats: BEATS, snow: false,
    colors: { top: "#fbcfe8", bottom: "#3b0764", accent: "#f0abfc", box: "#a855f7", ribbon: "#faf5ff" },
    kicker: "Wash-bag essential", hook: "Quick touch-ups, *anywhere*.",
    photos: p("shaver"), name: "2-in-1 Women's Shaver & Trimmer",
    benefits: ["Shaver and precision trimmer in one", "USB rechargeable, no batteries", "Small enough for a handbag"],
    offerKicker: "Stocking filler", price: "£17.99", offer: OFFER, cta: CTA,
  },
  {
    id: "selfie-stick", duration: 15, beats: BEATS, snow: true,
    colors: { top: "#38bdf8", bottom: "#082f49", accent: "#7dd3fc", box: "#0284c7", ribbon: "#f0f9ff" },
    kicker: "Christmas group photo?", hook: "Get *everyone* in the shot.",
    photos: p("selfie-stick"), name: "Selfie Stick Tripod with Wireless Remote",
    benefits: ["Extends, then folds out into a tripod", "Wireless remote shutter", "360° holder, portrait or landscape"],
    offerKicker: "Party ready", price: "£15.99", offer: OFFER, cta: CTA,
  },
  {
    id: "charger", duration: 15, beats: BEATS, snow: false,
    colors: { top: "#818cf8", bottom: "#0f172a", accent: "#a5b4fc", box: "#4f46e5", ribbon: "#eef2ff" },
    kicker: "Bedside upgrade", hook: "Snap it on. *It charges.*",
    photos: p("charger"), name: "15W Magnetic Wireless Charger Pad",
    benefits: ["Up to 15W wireless charging", "Magnetic fit for iPhone 12 and newer", "Works with other Qi phones too"],
    offerKicker: "Desk gift", price: "£14.99", offer: OFFER, note: "Plug adapter not included", cta: CTA,
  },
  {
    id: "humidifier", duration: 15, beats: BEATS, snow: true,
    colors: { top: "#c084fc", bottom: "#1e1b4b", accent: "#fde68a", box: "#7c3aed", ribbon: "#fde68a" },
    kicker: "Dry winter air?", hook: "A *cosy* glow for your room.",
    photos: p("humidifier"), name: "Mini Colour-Changing Humidifier",
    benefits: ["Fine cool mist", "7-colour glow, or light off", "USB powered, quiet for bedtime"],
    offerKicker: "Student room gift", price: "£12.99", offer: OFFER, cta: CTA,
  },
  {
    id: "speaker", duration: 15, beats: BEATS, snow: false,
    colors: { top: "#22d3ee", bottom: "#1e1b4b", accent: "#f0abfc", box: "#c026d3", ribbon: "#ecfeff" },
    kicker: "Desk setup", hook: "Big sound, *tiny* speaker.",
    photos: p("speaker"), name: "Mini USB Stereo Speaker",
    benefits: ["Stereo with a punchy mini subwoofer", "USB powered, no apps or pairing", "Fits on any desk"],
    offerKicker: "Under £13", price: "£12.99", offer: OFFER, cta: CTA,
  },
  {
    id: "earbuds", duration: 15, beats: BEATS, snow: false,
    colors: { top: "#94a3b8", bottom: "#020617", accent: "#e2e8f0", box: "#334155", ribbon: "#f8fafc" },
    kicker: "Everyday earbuds", hook: "See-through case. *No* cables.",
    photos: p("earbuds"), name: "Wireless Earbuds with Clear Charging Case",
    benefits: ["Bluetooth for phones and tablets", "Charging case tops them up", "For music, calls and videos"],
    offerKicker: "Stocking filler", price: "£12.99", offer: OFFER, cta: CTA,
  },
  {
    id: "curling-rod", duration: 15, beats: BEATS, snow: true,
    colors: { top: "#fda4af", bottom: "#4c0519", accent: "#fecdd3", box: "#e11d48", ribbon: "#fff1f2" },
    kicker: "Overnight hair hack", hook: "Sleep in it. Wake up *wavy*.",
    photos: p("curling-rod"), name: "Heatless Curling Rod Set (3 pcs)",
    benefits: ["No heat, so no heat damage", "Soft enough to sleep in", "Best on medium to long hair"],
    offerKicker: "Under £10", price: "£9.99", offer: OFFER, cta: CTA,
  },
  {
    id: "nail-lamp", duration: 15, beats: BEATS, snow: false,
    colors: { top: "#c4b5fd", bottom: "#2e1065", accent: "#ddd6fe", box: "#7c3aed", ribbon: "#f5f3ff" },
    kicker: "Gel nails on the go", hook: "A nail lamp that fits *in your bag*.",
    photos: p("nail-lamp"), name: "Mini Rechargeable Nail Lamp",
    benefits: ["UV/LED cures gel polish", "USB rechargeable, cordless", "Fits in a make-up bag"],
    offerKicker: "Under £10", price: "£9.99", offer: OFFER, cta: CTA,
  },
  {
    id: "milk-frother", duration: 15, beats: BEATS, snow: true,
    colors: { top: "#d97706", bottom: "#1c0f0a", accent: "#fde68a", box: "#92400e", ribbon: "#fef3c7" },
    kicker: "Skip the coffee queue", hook: "Coffee-shop foam *at home*.",
    photos: p("milk-frother"), name: "Handheld Electric Milk Frother",
    benefits: ["Creamy froth in seconds", "Lattes, hot chocolate, matcha", "Easy to rinse clean"],
    offerKicker: "Coffee lover gift", price: "£8.99", offer: OFFER, cta: CTA,
  },
];
