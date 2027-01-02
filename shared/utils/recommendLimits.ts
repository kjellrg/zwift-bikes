/**
 * The recommend endpoints' paging bounds, in the one place every side reads
 * them from: the zod schemas that enforce them (`server/utils/apiQuerySchemas.ts`),
 * the MCP adapter's pre-clamps and pagination wording (`server/utils/mcp/`),
 * and the browser, which asks for exactly one page at a time.
 *
 * A module of its own because the schemas can't be the source: they import
 * zod and the route catalog, and neither may reach a client chunk (issue
 * #151). The offset cap was once tightened 1000->100 on the schema while the
 * adapter's hardcoded copy was missed, leaving MCP forwarding offsets the
 * endpoint 400s - one definition makes that class of drift impossible.
 */

/**
 * The most rows one recommend request may return, and the page size the
 * result pages use - deliberately the same number: a page asks for a full
 * page, so the client's "nine rows" and the server's cap can't drift apart.
 * Nine rows is one hero card plus four rows of two.
 */
export const RECOMMEND_MAX_LIMIT = 9

/**
 * The last `offset` a request may ask for. What a deep page simulates is
 * bounded and does not grow with the offset, though it can be more than the
 * first page's (see `server/utils/timedField.ts`), so this bounds how far a
 * list can be walked rather than what a request costs; `hasMore` is false where the
 * next page would be past it. The CPU bound is `RECOMMEND_MAX_SIMULATIONS`
 * against `cpu_ms` in `wrangler.jsonc`.
 */
export const RECOMMEND_MAX_OFFSET = 1000

/**
 * The most setups one Ranking request simulates, its notes included. The
 * Garage comparison, and a request for more than one page, are not bound by it.
 */
export const RECOMMEND_MAX_SIMULATIONS = 140
