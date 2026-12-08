# 3D vertical ads (Remotion + three.js)

Ten 1080x1920, 30 fps ads for the Rovora store's UK-stock products, using the supplier photos. Each one runs:
hook text over floating 3D shapes and snow → a wrapped gift box spins in and its lid
pops off → the product photo rises on a turning pedestal → three benefits while the
other photos cross-fade in → price with a
confetti burst and "Tap the link to shop".

```bash
cd marketing/remotion
npm install
npm run studio                       # preview and tweak in the browser
CHROME_PATH=/path/to/chromium node render.mjs out            # all ads
CHROME_PATH=/path/to/chromium node render.mjs out milk-frother  # one ad
```

- Edit copy, prices, colours and timings in `src/ads.ts`; the 3D scene is
  `src/Scene3D.tsx` and the text overlays `src/Ad.tsx`.
- Photos live in `public/products/` (square JPGs, `<id>-1.jpg` is the hero) and are
  listed in each ad's `photos`. They are the supplier images from the Shopify
  products; replace them with your own shots whenever you have them.
- Videos are silent on purpose: add a trending sound inside TikTok or Instagram.
- WebGL renders in software (`REMOTION_GL=swangle`) so no GPU is needed. On a Mac,
  `REMOTION_GL=angle` is much faster.
- Remotion is free for individuals and companies of up to three people; larger
  companies need a Remotion company licence.
