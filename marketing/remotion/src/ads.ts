// One entry per vertical ad. Timings are in seconds; the composition runs at 30 fps.
export interface Ad {
  id: string;
  duration: number;
  beats: [number, number, number]; // ends of: hook, reveal, benefits (price runs to the end)
  colors: { top: string; bottom: string; accent: string; box: string; ribbon: string };
  snow: boolean;
  stars?: boolean;
  kicker: string;
  hook: string; // *word* is highlighted
  emoji: string; // shown when there is no photo yet
  photo?: string; // product photo in public/, e.g. "products/star-projector.jpg"
  name: string;
  benefits: [string, string][];
  offerKicker: string;
  price: string;
  offer: string;
  cta: string;
}

export const ADS: Ad[] = [
  {
    id: "blanket-hoodie", duration: 18, beats: [3.2, 7.6, 13.2],
    colors: { top: "#f472b6", bottom: "#1e1b4b", accent: "#fde68a", box: "#7c3aed", ribbon: "#fde68a" },
    snow: true,
    kicker: "POV: your heating bill", hook: "Wear the *blanket*. Turn the heating down.",
    emoji: "🧥", name: "Sherpa Wearable Blanket Hoodie",
    benefits: [["☁️", "Thick sherpa lining, head to knees"], ["🎁", "One size fits most. Easy gift"], ["🫶", "Giant pocket for phone and snacks"]],
    offerKicker: "Cosy season price", price: "£34.99", offer: "Free UK delivery", cta: "Tap the link to shop",
  },
  {
    id: "star-projector", duration: 17, beats: [3.0, 7.2, 12.6],
    colors: { top: "#0e7490", bottom: "#020617", accent: "#67e8f9", box: "#a21caf", ribbon: "#67e8f9" },
    snow: false, stars: true,
    kicker: "Bedroom glow-up in 5 seconds", hook: "Your ceiling, but make it a *galaxy*.",
    emoji: "🌌", photo: "products/star-projector.jpg", name: "Star Projector Night Light",
    benefits: [["✨", "Rotating stars fill a 20 m² room"], ["🎨", "White, yellow and blue light"], ["🔋", "Rechargeable, with remote"]],
    offerKicker: "Gift-boxed", price: "£16.99", offer: "Free UK delivery", cta: "Tap the link to shop",
  },
  {
    id: "kids-camera", duration: 17, beats: [3.0, 7.2, 12.6],
    colors: { top: "#fb923c", bottom: "#7c2d12", accent: "#fef08a", box: "#0ea5e9", ribbon: "#fef08a" },
    snow: true,
    kicker: "The screen-free gift", hook: "Their first *real* camera.",
    emoji: "📷", name: "Kids' Mini Digital Camera",
    benefits: [["🖼️", "Photos, video and fun frames"], ["💾", "32 GB card in the box"], ["🛡️", "Soft case for little hands"]],
    offerKicker: "Stocking-ready", price: "£29.99", offer: "Free UK delivery", cta: "Tap the link to shop",
  },
  {
    id: "eye-massager", duration: 18, beats: [3.2, 7.6, 13.2],
    colors: { top: "#a78bfa", bottom: "#1f1147", accent: "#f9a8d4", box: "#ec4899", ribbon: "#fdf2f8" },
    snow: false,
    kicker: "Screen-tired eyes?", hook: "10 minutes of *warm* quiet.",
    emoji: "😌", name: "Heated Eye Massager",
    benefits: [["🔥", "Gentle warmth and air pressure"], ["🎧", "Plays your music over Bluetooth"], ["🔋", "Rechargeable and foldable"]],
    offerKicker: "Self-care gift", price: "£29.99", offer: "Free UK delivery", cta: "Tap the link to shop",
  },
  {
    id: "cottage-diffuser", duration: 17, beats: [3.0, 7.2, 12.6],
    colors: { top: "#f59e0b", bottom: "#1c0f0a", accent: "#fdba74", box: "#dc2626", ribbon: "#fef3c7" },
    snow: true,
    kicker: "Christmas in a cottage", hook: "A fire that's really *mist*.",
    emoji: "🏡", name: "Cottage Flame Aroma Diffuser",
    benefits: [["🕯️", "Flickering flame-effect mist"], ["🌲", "Add oils: pine, cinnamon, orange"], ["🌙", "Warm night light, quiet running"]],
    offerKicker: "Cosy for less", price: "£26.99", offer: "Free UK delivery", cta: "Tap the link to shop",
  },
];
