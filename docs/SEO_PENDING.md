# SEO: what is pending

The code side is done in the pull request that added this file. Everything below needs an account, a
decision, or content, so code alone cannot finish it. Tick items off as they are done.

Live measurements below are from 24 December 2026, before that pull request was deployed.

## 1. Right after the merge (free, about 30 minutes)

- [ ] Deploy both sites (`frontend-web` and `frontend-art`) on Vercel.
- [ ] **Google Search Console, galleryzone.in.** The verification tag is already in the site.
      Open Sitemaps and submit `https://www.galleryzone.in/sitemap.xml`.
- [ ] Use URL Inspection, then "Request indexing", for `/`, `/marketplace`, `/artists` and each artwork.
- [ ] **Google Search Console, galleryzone.art.** Add it as a new property, verify it by DNS, and submit
      `https://www.galleryzone.art/sitemap.xml`.
- [ ] In Vercel, check that `NEXT_PUBLIC_SITE_URL` for the .art project is unset or
      `https://www.galleryzone.art` (with `www`).
- [ ] Paste an artwork link into Google's Rich Results Test and confirm "Product" is found.

## 2. External accounts to set up

| What | Why | Cost | Needed to finish |
|---|---|---|---|
| Bing Webmaster Tools | Bing search, which also feeds Copilot | Free | Microsoft account, import from Search Console |
| IndexNow | Tells Bing about new artworks at once | Free | A key file in `frontend-web/public`, then a small backend call when a piece is published |
| Google Analytics 4 | See which searches bring visitors. No analytics is installed today | Free | Measurement ID, a consent choice in the cookie banner, a Cookie Policy update |
| PageSpeed Insights API | Real visitor speed numbers in reports | Free | Google Cloud API key |
| Google Merchant Center | Artworks in Google Shopping | Free listings | Business details, shipping and return policy |
| Google Business Profile | Shows on Maps | Free | Only if customers can visit or be served locally |
| DataForSEO | Keyword volumes, rankings, competitor links | Paid | Account and API login |
| PostHog | Alternative to Google Analytics | Free tier | Project key. Pick this or GA4, not both |

Keep keys in Vercel or on your own machine. Never commit them: this repository is public.

## 3. Decisions for the client

- [ ] **Home page title.** It is still "GalleryZone | Your Art Deserves an Identity", which contains no
      words people search for. Suggested: "GalleryZone | Buy Original Indian Art with a Digital Passport".
- [ ] **Price given to Google.** It matches the price shown on the page. Where GST is added at checkout,
      Google Shopping in India expects the tax-inclusive price. Settle this before using Merchant Center.
- [ ] **Shipping and returns.** Google can show both next to a product. We need the exact policy first.
- [ ] **`/artist-survey`.** It is public but left out of the sitemap. Should Google list it?
- [ ] **X (Twitter) profile.** Send the link if there is one. Instagram and LinkedIn are already linked.

## 4. Content only people can write

- [ ] **Artwork descriptions.** One live piece is described with the single word "Riding". Aim for 80 to 150
      words: subject, medium, size, story. This is likely the biggest remaining gain.
- [ ] **Remove the test blog post** `/blogs/the-insane-website` if it is not a real article.
- [ ] **Publish real articles**, for example "How to check if a painting is original", "What is a certificate
      of authenticity" and "Madhubani, Warli and Pichwai explained".
- [ ] **Artist bios** of 100 words or more, with city, style and training.
- [ ] **Links from other sites:** artists linking to their GalleryZone profile, art colleges, local press.
- [ ] **A share image for galleryzone.art** (1200 x 630). galleryzone.in already has one.

## 5. Code work for later

- [ ] **Home page speed on phones.** Lighthouse gave 44/100, with about 2.6 s of blocked time from
      JavaScript. Firebase sign-in no longer loads for signed-out visitors, which takes the JavaScript from
      614 KB to 522 KB. Measure again after deploy. The next largest pieces are the error reporting (Sentry)
      and animation libraries.
- [ ] **Readable artwork addresses**, such as `/marketplace/tigress-glare-DKum6...`. The old addresses are on
      QR codes and must keep working.
- [ ] **Links to page 2 and beyond of the marketplace.** Paging uses buttons, so Google finds later artworks
      through the sitemap only. This matters once there are more than 20 pieces.

## 6. Check again two to four weeks after deploy

- [ ] Search Console, Pages: artworks and artists move to "Indexed".
- [ ] Run the audit again and compare with these "before" numbers:

| Page | Words Google received | Lighthouse speed (phone) | Lighthouse SEO |
|---|---|---|---|
| Home | 571 | 44 | 100 |
| Marketplace | 3 | 49 (11 MB download) | 92 |
| Artists | 24 | not measured | not measured |
| Blogs | 2 | not measured | not measured |
| Contact | 2 | not measured | not measured |
| FAQ | 65 | not measured | not measured |
