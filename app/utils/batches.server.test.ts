import { expect, test } from 'vitest'
import { inBatches } from './batches.server.ts'

test('splits into batches no larger than size and keeps every row in order', async () => {
	const seen: Array<Array<number>> = []
	const items = Array.from({ length: 100 }, (_, i) => i)

	const rows = await inBatches(items, 45, async (batch) => {
		seen.push(batch)
		return batch.map((n) => n * 2)
	})

	expect(seen.map((batch) => batch.length)).toEqual([45, 45, 10])
	expect(rows).toEqual(items.map((n) => n * 2))
})

test('runs no query for an empty list', async () => {
	let calls = 0
	const rows = await inBatches([], 50, async () => {
		calls++
		return []
	})
	expect(calls).toBe(0)
	expect(rows).toEqual([])
})
