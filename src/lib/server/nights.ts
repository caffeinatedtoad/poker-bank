import { error } from '@sveltejs/kit';
import { and, desc, eq, isNotNull, isNull, max } from 'drizzle-orm';
import { formatCents } from '#lib/money.ts';
import type { DB } from './db/open';
import { entries, nightEntries, nights, players } from './db/schema';
import { requirePlayer } from './ledger';

// Nights (game sessions). While a night is open its buy-ins and cash-outs go to night_entries only, so
// all-time balances don't move during the game. endNight() then writes one `night` row per player to the
// ledger. Rule breaks throw error(400) with a message for the bank; the actions turn that into a fail().

/** The group's open night, or null. There's at most one: a partial unique index enforces it. */
export function openNight(db: DB, groupId: number) {
	return (
		db
			.select()
			.from(nights)
			.where(and(eq(nights.groupId, groupId), isNull(nights.endedAt)))
			.get() ?? null
	);
}

function requireOpenNight(db: DB, groupId: number) {
	const night = openNight(db, groupId);
	if (!night) error(400, 'No night is open. Start one first.');
	return night;
}

/** How many nights the group has started (the highest number), so the next one is this + 1. */
export function nightCount(db: DB, groupId: number): number {
	return (
		db
			.select({ n: max(nights.number) })
			.from(nights)
			.where(eq(nights.groupId, groupId))
			.get()?.n ?? 0
	);
}

/** Opens night N + 1 for the group. Returns its id. */
export function startNight(db: DB, groupId: number, by: string): number {
	return db.transaction((tx) => {
		if (openNight(tx, groupId)) error(400, 'A night is already open.');
		return tx
			.insert(nights)
			.values({ groupId, number: nightCount(tx, groupId) + 1, startedBy: by })
			.returning({ id: nights.id })
			.get().id;
	});
}

/** A night's rows, newest first. */
function rowsOf(db: DB, nightId: number) {
	return db
		.select()
		.from(nightEntries)
		.where(eq(nightEntries.nightId, nightId))
		.orderBy(desc(nightEntries.id))
		.all();
}

const cashedOut = (rows: { playerId: number; kind: string }[], playerId: number) =>
	rows.some((r) => r.playerId === playerId && r.kind === 'cashout');

/** What's on the table: tonight's buy-ins minus tonight's cash-outs. */
const onTable = (rows: { kind: string; cents: number }[]) =>
	rows.reduce((sum, r) => sum + (r.kind === 'buyin' ? r.cents : -r.cents), 0);

/** Records a buy-in in the open night. Returns the new row's id so the bank can undo a mis-tap. */
export function nightBuyIn(
	db: DB,
	groupId: number,
	playerId: number,
	cents: number,
	by: string
): number {
	requirePlayer(db, groupId, playerId);
	const night = requireOpenNight(db, groupId);
	// shortcut: no rejoin after cash-out; allow a second buy-in/cash-out pair if players ask
	if (cashedOut(rowsOf(db, night.id), playerId)) error(400, 'They already cashed out tonight.');
	return db
		.insert(nightEntries)
		.values({ nightId: night.id, playerId, kind: 'buyin', cents, byEmail: by })
		.returning({ id: nightEntries.id })
		.get().id;
}

/** Deletes a mistaken buy-in. Only buy-ins, and only from this group's open night. */
export function removeNightBuyIn(db: DB, groupId: number, entryId: number): void {
	const night = openNight(db, groupId);
	const changes = night
		? db
				.delete(nightEntries)
				.where(
					and(
						eq(nightEntries.id, entryId),
						eq(nightEntries.kind, 'buyin'),
						eq(nightEntries.nightId, night.id)
					)
				)
				.run().changes
		: 0;
	if (changes === 0) error(404, 'That buy-in is already gone');
}

/**
 * Cashes out a player who leaves early: `cents` is the chips they leave with, from $0 up to what's on
 * the table. They must have bought in tonight and not cashed out already. The value can still be
 * corrected when the night ends.
 */
export function nightCashOut(
	db: DB,
	groupId: number,
	playerId: number,
	cents: number,
	by: string
): void {
	db.transaction((tx) => {
		requirePlayer(tx, groupId, playerId);
		const night = requireOpenNight(tx, groupId);
		const rows = rowsOf(tx, night.id);
		if (!rows.some((r) => r.playerId === playerId && r.kind === 'buyin'))
			error(400, "They haven't bought in tonight.");
		if (cashedOut(rows, playerId)) error(400, 'They already cashed out tonight.');
		const table = onTable(rows);
		if (cents < 0 || cents > table)
			error(400, `A cash-out can't be more than the ${formatCents(table)} on the table.`);
		tx.insert(nightEntries)
			.values({ nightId: night.id, playerId, kind: 'cashout', cents, byEmail: by })
			.run();
	});
}

/**
 * Ends the open night with every participant's final chip count (early leavers included, which is how a
 * miscounted cash-out gets fixed). All in one transaction: if any check fails nothing is written.
 * The counts must cover exactly the players with rows tonight and add up to tonight's buy-ins. Each
 * player gets one ledger row: buy-ins − chips, so positive means they owe the bank, as in `entries`.
 * A night nobody bought into is discarded rather than saved.
 */
export function endNight(
	db: DB,
	groupId: number,
	counts: { playerId: number; cents: number }[],
	by: string
): void {
	db.transaction((tx) => {
		const night = requireOpenNight(tx, groupId);
		const rows = rowsOf(tx, night.id);
		if (rows.length === 0) {
			tx.delete(nights).where(eq(nights.id, night.id)).run();
			return;
		}
		const bought = new Map<number, number>();
		for (const r of rows) {
			bought.set(r.playerId, (bought.get(r.playerId) ?? 0) + (r.kind === 'buyin' ? r.cents : 0));
		}
		const given = new Set(counts.map((c) => c.playerId));
		if (
			given.size !== counts.length ||
			given.size !== bought.size ||
			[...bought.keys()].some((id) => !given.has(id))
		) {
			error(400, 'Every player in tonight needs exactly one count. Reload and try again.');
		}
		if (counts.some((c) => !Number.isSafeInteger(c.cents) || c.cents < 0)) {
			error(400, "A count can't be negative.");
		}
		const total = [...bought.values()].reduce((sum, c) => sum + c, 0);
		const counted = counts.reduce((sum, c) => sum + c.cents, 0);
		if (counted !== total) {
			error(
				400,
				`The counts add up to ${formatCents(counted)} of the ${formatCents(total)} bought in.`
			);
		}

		// The same timestamp on the night's end and its final counts: a cash-out from before it is an early leaver.
		const endedAt = new Date();
		for (const { playerId, cents } of counts) {
			const { changes } = tx
				.update(nightEntries)
				.set({ cents })
				.where(
					and(
						eq(nightEntries.nightId, night.id),
						eq(nightEntries.playerId, playerId),
						eq(nightEntries.kind, 'cashout')
					)
				)
				.run();
			if (changes === 0) {
				tx.insert(nightEntries)
					.values({
						nightId: night.id,
						playerId,
						kind: 'cashout',
						cents,
						byEmail: by,
						createdAt: endedAt
					})
					.run();
			}
			tx.insert(entries)
				.values({
					playerId,
					nightId: night.id,
					kind: 'night',
					deltaCents: bought.get(playerId)! - cents,
					byEmail: by
				})
				.run();
		}
		tx.update(nights).set({ endedAt }).where(eq(nights.id, night.id)).run();
	});
}

/**
 * The open night for the group page and TV view, or null: its rows newest first, signed like the
 * ledger (a buy-in is +, a cash-out −) so the night chart can draw them, and each player's part.
 * Players who haven't bought in tonight are absent from `players`.
 */
export function getOpenNight(db: DB, groupId: number) {
	const night = openNight(db, groupId);
	if (!night) return null;
	const rows = rowsOf(db, night.id).map((r) => ({
		id: r.id,
		playerId: r.playerId,
		kind: r.kind,
		deltaCents: r.kind === 'buyin' ? r.cents : -r.cents,
		createdAt: r.createdAt
	}));
	const byPlayer: Record<
		number,
		{ inCents: number; entries: typeof rows; cashOut: (typeof rows)[number] | null }
	> = {};
	for (const row of rows) {
		const p = (byPlayer[row.playerId] ??= { inCents: 0, entries: [], cashOut: null });
		p.entries.push(row);
		if (row.kind === 'buyin') p.inCents += row.deltaCents;
		else p.cashOut ??= row; // the newest one; there's only one until rejoining exists
	}
	const boughtInCents = rows.reduce((sum, r) => sum + Math.max(0, r.deltaCents), 0);
	return {
		id: night.id,
		number: night.number,
		startedAt: night.startedAt,
		entries: rows,
		players: byPlayer,
		boughtInCents,
		onTableCents: rows.reduce((sum, r) => sum + r.deltaCents, 0)
	};
}

export type OpenNight = NonNullable<ReturnType<typeof getOpenNight>>;

/**
 * Saved nights, newest first, each with every player's result (chips − buy-ins, from their side:
 * positive is up). The chips they counted back aren't returned: the Nights page never shows them.
 */
export function listNights(db: DB, groupId: number) {
	const saved = db
		.select()
		.from(nights)
		.where(and(eq(nights.groupId, groupId), isNotNull(nights.endedAt)))
		.orderBy(desc(nights.number))
		.all();
	const rows = db
		.select({
			nightId: nightEntries.nightId,
			playerId: nightEntries.playerId,
			name: players.name,
			kind: nightEntries.kind,
			cents: nightEntries.cents,
			createdAt: nightEntries.createdAt
		})
		.from(nightEntries)
		.innerJoin(nights, eq(nights.id, nightEntries.nightId))
		.innerJoin(players, eq(players.id, nightEntries.playerId))
		.where(and(eq(nights.groupId, groupId), isNotNull(nights.endedAt)))
		.all();
	return saved.map((night) => {
		const results = new Map<
			number,
			{
				playerId: number;
				name: string;
				buyIns: number;
				inCents: number;
				resultCents: number;
				leftAt: Date | null;
			}
		>();
		for (const r of rows) {
			if (r.nightId !== night.id) continue;
			const p = results.get(r.playerId) ?? {
				playerId: r.playerId,
				name: r.name,
				buyIns: 0,
				inCents: 0,
				resultCents: 0,
				leftAt: null
			};
			results.set(r.playerId, p);
			if (r.kind === 'buyin') {
				p.buyIns += 1;
				p.inCents += r.cents;
				p.resultCents -= r.cents;
			} else {
				p.resultCents += r.cents;
				// Final counts carry the night's end time; anything earlier was an early cash-out.
				if (r.createdAt < night.endedAt!) p.leftAt = r.createdAt;
			}
		}
		const list = [...results.values()].sort((a, b) => b.resultCents - a.resultCents);
		return {
			id: night.id,
			number: night.number,
			startedAt: night.startedAt,
			endedAt: night.endedAt!,
			potCents: list.reduce((sum, p) => sum + p.inCents, 0),
			buyIns: list.reduce((sum, p) => sum + p.buyIns, 0),
			players: list
		};
	});
}
