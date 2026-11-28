# Square connection for Pathibhara Trading

This Cloudflare Worker provides the storefront's `/api/status`, `/api/inventory`, and `/api/square-checkout` endpoints. It reads its catalog IDs from `assets/square-catalog.json`, regenerated from the storefront catalog before deployment.

## Deploy through Cloudflare Workers Builds

Connect the GitHub repository `path-trade/pathibhara-trading-storefront` from **Workers & Pages → Create application → Worker → Connect to Git**. Use the following build settings:

- Worker name: `pathibhara-square-api`
- Root directory: `square-worker`
- Build command: `npm install && npm run sync-catalog`
- Deploy command: `npm run deploy`

After the Worker is created, add these private secrets in **Settings → Variables and Secrets**:

- `SQUARE_ACCESS_TOKEN`
- `SQUARE_LOCATION_ID`

The public variables `SQUARE_ENVIRONMENT=production` and `SQUARE_ALLOWED_ORIGIN=https://path-trade.github.io` are defined in `wrangler.jsonc`. The Square access token needs `INVENTORY_READ`. Online checkout is off by default. To turn it on, use a token with `ORDERS_READ`, `ORDERS_WRITE`, and `PAYMENTS_WRITE`, then change `SQUARE_CHECKOUT_ENABLED` to `true` in `wrangler.jsonc` and deploy again.

Copy the deployed `workers.dev` origin into the public `window.PATHIBHARA_API_BASE` value in the storefront’s `config.js`. Never put Square credentials into a repository file.

## Local catalog update

From this directory, run `npm install && npm run sync-catalog` before deploying. The script reads the product catalog from `../index.html` and writes only product names, prices, stock snapshot, categories, and Square variation IDs into `assets/square-catalog.json`; it omits SKUs and product images.
