# Apex Craft Lab — legal & product pages

Static site published with GitHub Pages. It hosts the privacy policies and
product pages for Apex Craft Lab browser tools, and is the URL the Chrome Web
Store listings point at.

| Path | What it is |
| --- | --- |
| `index.html` | Studio landing page, lists the products with a screenshot of each |
| `assets/` | Landing-page thumbnails: five 960×600 WebP files cut from each product's own capture set |
| `store-xray/privacy.html` | Shopify Store X-ray privacy policy (the URL for its Chrome Web Store listing) |
| `invoice-studio/` | Local Invoice Studio — the app itself, plus `privacy.html` |
| `pixelshield/` | PixelShield Studio — the app itself, plus `privacy.html` |
| `pdf-studio/` | Local PDF Studio — the app itself, plus `privacy.html` |
| `research-clipper/privacy.html` | Research Clipper privacy policy (the URL for its Chrome Web Store listing) |

Live: `https://apexcraftlab.com/`

## Source of truth

Each policy is a copy of the file in the studio repository:

| Here | Source |
| --- | --- |
| `store-xray/privacy.html` | `studio/01-shopify-xray/privacy.html` |
| `invoice-studio/privacy.html` | `studio/02-invoice-studio/privacy.html` |
| `pixelshield/privacy.html` | `studio/04-privacy-photo-studio/privacy.html` |
| `pdf-studio/privacy.html` | `studio/05-local-pdf-studio/privacy.html` |
| `research-clipper/privacy.html` | `studio/03-research-clipper/privacy.html` |

Change the file there first, then copy it here and push. A test in the studio
keeps each policy in sync with the code it describes, so the studio copy is the
one to edit.

Prices shown on the landing page and inside each app come from that app's
`src/config.js` (`store.priceLabel`). The All-Access Bundle ($39, all five
tools, five licence keys) is a single Polar checkout; every page links to it and
the link lives in one place, `store.bundleUrl` in each app's config plus the
`index.html` banner.

The pages are self-contained: no external stylesheet, font or script. The only
images are the five WebP thumbnails in `assets/`, which the landing page shows
next to each product (everything else draws its own pictures). `invoice-studio/`,
`pixelshield/` and `pdf-studio/` are served as static files; they have no build
step.
