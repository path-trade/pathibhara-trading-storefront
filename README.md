# Pathibhara Trading storefront

The shop is published on GitHub Pages. It includes the product catalog, shopping cart, languages, category filters, and guest delivery order form. Product SKUs are kept out of the customer view.

## Square Retail connection

The Cloudflare Worker in square-worker/ connects the storefront to Square. It reads stock at your selected Square location, and the shop refreshes stock when opened and about once a minute. The Worker can also create a Square hosted card checkout link. Online checkout is disabled until you choose to enable it.

The catalog variation IDs link website products to Square Retail inventory. Cloudflare builds refresh the Worker catalog map from index.html before deployment.

### Set up the free Cloudflare Worker

1. Create or sign in to Cloudflare and open Workers & Pages.
2. Choose Create application, then Worker, then Connect to Git. Connect the repository path-trade/pathibhara-trading-storefront. Limit the connection to this repository if that option appears.
3. Set the Worker root directory to square-worker. Enter npm install && npm run sync-catalog as the build command and npm run deploy as the deploy command. Keep the Worker name pathibhara-square-api.
4. After the first deploy, open the Worker Settings, then Variables and Secrets. Add these as private secrets:
   - SQUARE_ACCESS_TOKEN: production token with INVENTORY_READ for stock sync. Online card checkout also needs ORDERS_READ, ORDERS_WRITE, and PAYMENTS_WRITE.
   - SQUARE_LOCATION_ID: the Square location whose stock should appear on the website.
5. Deploy again. In Settings, enable the workers.dev address under Domains & Routes and copy the full Worker URL.
6. Add that public Worker URL to config.js as the value of window.PATHIBHARA_API_BASE, then commit the file to main.

Never put the Square token in GitHub, config.js, or website code. Enter it only in Cloudflare's private Secret field. The Worker allows requests from https://path-trade.github.io and uses Square production. SQUARE_CHECKOUT_ENABLED is false by default. Enable it only after you confirm your Square permissions and checkout settings.

Cloudflare Workers Free currently allows up to 100,000 requests per day. Monitor usage as the shop grows. The Worker briefly caches inventory responses; the storefront refreshes stock about once a minute.

### Stock, phone orders, and checkout

Sales rung into Square Retail update tracked Square inventory. This website reads Square's current IN_STOCK counts at the configured location. A customer who chooses Copy order & call the store makes a phone order; it will not change Square stock until the sale is entered in Square Retail. If you enable online checkout, Square processes payment using the linked catalog variations. The checkout page is hosted by Square, and available payment methods depend on your Square account settings. A customer's cash-on-delivery or card-on-delivery preference is included with the copied phone order.

## Project files

- index.html — customer storefront and product catalog.
- config.js — public Worker URL only; never put credentials here.
- square-worker/ — free Cloudflare Worker and catalog sync setup.
- server.mjs — optional Node version for local development or a Node host.
- .env.example — names of private variables for local Node development; actual .env is ignored by Git.

GitHub Pages cannot run server.mjs. The Cloudflare Worker is the free Square connection described above.
