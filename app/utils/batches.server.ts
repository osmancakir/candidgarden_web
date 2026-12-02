/**
 * D1 binds at most 100 parameters per statement.
 *
 * Prisma splits a long `in` list on its own, but not one that shares a query
 * with `take` or other conditions, and never an OR of tuples. Local SQLite and
 * PostgreSQL allow tens of thousands, so tests do not catch an overrun: it
 * shows up in production as "The query parameter limit supported by your
 * database is exceeded". Any query fed by Vectorize matches (up to 100) goes
 * through `inBatches`.
 */

/** Run `query` over `items` in batches of `size`, concatenating the rows. */
export async function inBatches<T, R>(
	items: Array<T>,
	size: number,
	query: (batch: Array<T>) => Promise<Array<R>>,
): Promise<Array<R>> {
	const batches: Array<Array<T>> = []
	for (let i = 0; i < items.length; i += size) {
		batches.push(items.slice(i, i + size))
	}
	return (await Promise.all(batches.map(query))).flat()
}
