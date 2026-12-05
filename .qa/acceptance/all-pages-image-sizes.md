# Feature: All-pages image size inventory

## Intent
Every crawled HTML page gets its referenced image file sizes probed (src/srcset/picture), independent of PageSpeed sample mode. Images ≥100 KB are marked; a table column lists each image with size.

## Happy Path
- [ ] Crawl any site with PageSpeed Sample — every page still has `images` / `imagesHeavyCount`
- [ ] Table column „Bilder Größe“ lists filenames + KB; ≥100 KB highlighted
- [ ] Drawer SEO shows full inventory list
- [ ] Filter „Bilder ≥100 KB“ works
- [ ] Export CSV/Excel includes „Bilder Größe“

## Notes
- Metric = HTML inventory Content-Length (HEAD/Range), not PageSpeed loaded viewport bytes
- Same asset URL probed once per crawl via shared cache
