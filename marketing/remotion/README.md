# 3D vertical ads (Remotion + three.js)

Five 1080x1920, 30 fps ads for the dropship store's top products. Each one runs:
hook text over floating 3D shapes and snow → a wrapped gift box spins in and its lid
pops off → the product rises on a turning pedestal → three benefits → price with a
confetti burst and "Tap the link to shop".

```bash
cd marketing/remotion
npm install
npm run studio                       # preview and tweak in the browser
CHROME_PATH=/path/to/chromium node render.mjs out            # all ads
CHROME_PATH=/path/to/chromium node render.mjs out kids-camera  # one ad
```

- Edit copy, prices, colours and timings in `src/ads.ts`; the 3D scene is
  `src/Scene3D.tsx` and the text overlays `src/Ad.tsx`.
- Each product shows as a framed photo card when `photo` is set in `src/ads.ts`
  (file in `public/products/`), otherwise as a 3D emoji sticker. Shopify product
  images can be downloaded from cdn.shopify.com into `public/products/`.
- Videos are silent on purpose: add a trending sound inside TikTok or Instagram.
- WebGL renders in software (`REMOTION_GL=swangle`) so no GPU is needed. On a Mac,
  `REMOTION_GL=angle` is much faster.
- Remotion is free for individuals and companies of up to three people; larger
  companies need a Remotion company licence.
