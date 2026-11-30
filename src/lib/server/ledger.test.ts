import { beforeEach, describe, expect, it } from 'vitest';
import { openDb } from './db/open';
import { entries } from './db/schema';
import {
	createGroup,
	deleteGroup,
	getGroup,
	listDeletedGroups,
	listGroups,
	renameGroup,
	requireBank,
	restoreGroup
} from './groups';
import {
	addPlayer,
	balanceOf,
	listPlayers,
	moveTo,
	removePlayer,
	listGroupEntries,
	removeEntry
} from './ledger';

const BANK = 'bank@example.com';

let db: ReturnType<typeof openDb>;
let groupId: number;
let alice: number;

// Runs before each test, like a setup helper called at the top of every Go test.
beforeEach(() => {
	db = openDb(':memory:');
	groupId = createGroup(db, { name: 'Friday', bankEmail: BANK, defaultBuyinCents: 2000 });
	alice = addPlayer(db, groupId, 'Alice');
});

// Legacy ledger rows from before nights: buy-ins and cash-outs now go through nights.ts, but old
// `buyin` / `cashout` rows stay in `entries` and can still be removed.
const buyIn = (playerId: number, cents: number) =>
	db
		.insert(entries)
		.values({ playerId, deltaCents: cents, kind: 'buyin', byEmail: BANK })
		.returning({ id: entries.id })
		.get().id;
const cashOut = (playerId: number, cents: number) =>
	db.insert(entries).values({ playerId, deltaCents: -cents, kind: 'cashout', byEmail: BANK }).run();

/** Runs fn and returns the HTTP status it threw (from SvelteKit's error()), or undefined. */
function thrownStatus(fn: () => unknown): number | undefined {
	try {
		fn();
	} catch (e) {
		return (e as { status?: number }).status;
	}
}

describe('ledger', () => {
	it('starts players at zero', () => {
		expect(balanceOf(db, alice)).toBe(0);
	});

	it('adds up buy-ins', () => {
		buyIn(alice, 2000);
		buyIn(alice, 1500);
		expect(balanceOf(db, alice)).toBe(3500);
	});

	it('removes a mistaken buy-in', () => {
		buyIn(alice, 2000);
		const oops = buyIn(alice, 2000);
		removeEntry(db, groupId, oops);
		expect(balanceOf(db, alice)).toBe(2000);
		expect(thrownStatus(() => removeEntry(db, groupId, oops))).toBe(404); // already gone
	});

	it('removes several mis-taps in any order, even after a cash-out', () => {
		const real = buyIn(alice, 2000);
		const oops1 = buyIn(alice, 2000);
		const oops2 = buyIn(alice, 2000);
		cashOut(alice, 3000); // ended with $30 after a real $20 buy-in
		removeEntry(db, groupId, oops1);
		removeEntry(db, groupId, oops2);
		expect(balanceOf(db, alice)).toBe(-1000); // $10 in the green, as if the mis-taps never happened
		expect(listGroupEntries(db, groupId)[alice].map((e) => e.id)).toContain(real);
	});

	it('removes a mistaken cash-out', () => {
		buyIn(alice, 2000);
		cashOut(alice, 500);
		const cashout = listGroupEntries(db, groupId)[alice].find((e) => e.kind === 'cashout')!.id;
		removeEntry(db, groupId, cashout);
		expect(balanceOf(db, alice)).toBe(2000);
	});

	it('only removes buy-ins and cash-outs, and only within the group', () => {
		buyIn(alice, 2000);
		moveTo(db, groupId, alice, 1500, 'set', BANK);
		const set = listGroupEntries(db, groupId)[alice].find((e) => e.kind === 'set')!.id;
		expect(thrownStatus(() => removeEntry(db, groupId, set))).toBe(404);
		const buyin = buyIn(alice, 100);
		const other = createGroup(db, { name: 'Other', bankEmail: 'x@y.z', defaultBuyinCents: 500 });
		expect(thrownStatus(() => removeEntry(db, other, buyin))).toBe(404);
		expect(balanceOf(db, alice)).toBe(1600);
	});

	it("lists a player's history newest first, scoped to the group", () => {
		buyIn(alice, 2000);
		cashOut(alice, 500);
		moveTo(db, groupId, alice, 0, 'clear', BANK);
		expect(listGroupEntries(db, groupId)[alice].map((e) => [e.kind, e.deltaCents])).toEqual([
			['clear', -1500],
			['cashout', -500],
			['buyin', 2000]
		]);
		const other = createGroup(db, { name: 'Other', bankEmail: 'x@y.z', defaultBuyinCents: 500 });
		buyIn(addPlayer(db, other, 'Bob'), 500);
		expect(Object.keys(listGroupEntries(db, groupId))).toEqual([String(alice)]);
	});

	it('clears to zero without deleting history', () => {
		buyIn(alice, 2000);
		buyIn(alice, 2000);
		moveTo(db, groupId, alice, 0, 'clear', BANK);
		expect(balanceOf(db, alice)).toBe(0);
		expect(
			db
				.select()
				.from(entries)
				.all()
				.map((e) => e.deltaCents)
		).toEqual([2000, 2000, -4000]);
	});

	it.each([
		['above', 6000],
		['below', 500],
		['negative (bank owes player)', -1000]
	])('sets the balance %s the current value', (_, target) => {
		buyIn(alice, 2000);
		moveTo(db, groupId, alice, target, 'set', BANK);
		expect(balanceOf(db, alice)).toBe(target);
	});

	it('records nothing when set to the current balance', () => {
		buyIn(alice, 2000);
		moveTo(db, groupId, alice, 2000, 'set', BANK);
		expect(db.select().from(entries).all()).toHaveLength(1);
	});

	it('lists players with balances, sorted by name', () => {
		const bob = addPlayer(db, groupId, 'Bob');
		addPlayer(db, groupId, 'Aaron');
		buyIn(bob, 2000);
		expect(listPlayers(db, groupId)).toEqual([
			{ id: expect.any(Number), name: 'Aaron', balanceCents: 0 },
			{ id: alice, name: 'Alice', balanceCents: 0 },
			{ id: bob, name: 'Bob', balanceCents: 2000 }
		]);
	});

	it('removes a player and their entries', () => {
		buyIn(alice, 2000);
		removePlayer(db, groupId, alice);
		expect(listPlayers(db, groupId)).toEqual([]);
		expect(db.select().from(entries).all()).toEqual([]);
	});

	it("rejects players from another group (404), so one bank can't touch another's players", () => {
		const other = createGroup(db, { name: 'Other', bankEmail: 'x@y.z', defaultBuyinCents: 500 });
		expect(thrownStatus(() => moveTo(db, other, alice, 0, 'clear', 'x@y.z'))).toBe(404);
		expect(thrownStatus(() => removePlayer(db, other, alice))).toBe(404);
		expect(balanceOf(db, alice)).toBe(0);
		expect(listPlayers(db, groupId)).toHaveLength(1);
	});
});

describe('groups', () => {
	it('totals what each group is owed', () => {
		const bob = addPlayer(db, groupId, 'Bob');
		buyIn(alice, 2000);
		buyIn(bob, 1000);
		createGroup(db, { name: 'Empty', bankEmail: BANK, defaultBuyinCents: 500 });
		expect(listGroups(db)).toEqual([
			{ id: expect.any(Number), name: 'Empty', bankEmail: BANK, playerCount: 0, totalCents: 0 },
			{ id: groupId, name: 'Friday', bankEmail: BANK, playerCount: 2, totalCents: 3000 }
		]);
	});

	it('404s on a missing group', () => {
		expect(thrownStatus(() => getGroup(db, 999))).toBe(404);
	});

	it('only lets the bank through', () => {
		const group = getGroup(db, groupId);
		expect(thrownStatus(() => requireBank(group, BANK))).toBeUndefined();
		expect(thrownStatus(() => requireBank(group, 'someone@else.com'))).toBe(403);
	});

	it('deletes a group so it disappears, and restores it with players and history intact', () => {
		buyIn(alice, 2000);
		deleteGroup(db, groupId);
		expect(listGroups(db)).toEqual([]);
		expect(thrownStatus(() => getGroup(db, groupId))).toBe(404);
		expect(listDeletedGroups(db, BANK)).toEqual([
			{ id: groupId, name: 'Friday', deletedAt: expect.any(Date) }
		]);

		restoreGroup(db, groupId, BANK);
		expect(getGroup(db, groupId).name).toBe('Friday');
		expect(listDeletedGroups(db, BANK)).toEqual([]);
		expect(balanceOf(db, alice)).toBe(2000);
	});

	it('renames only the given group', () => {
		const other = createGroup(db, { name: 'Other', bankEmail: BANK, defaultBuyinCents: 500 });
		renameGroup(db, groupId, 'Saturday');
		expect(getGroup(db, groupId).name).toBe('Saturday');
		expect(getGroup(db, other).name).toBe('Other');
	});

	it('only lets the bank see and restore its deleted groups', () => {
		deleteGroup(db, groupId);
		expect(listDeletedGroups(db, 'someone@else.com')).toEqual([]);
		expect(thrownStatus(() => restoreGroup(db, groupId, 'someone@else.com'))).toBe(404);
		expect(thrownStatus(() => getGroup(db, groupId))).toBe(404);
		restoreGroup(db, groupId, BANK);
		expect(thrownStatus(() => restoreGroup(db, groupId, BANK))).toBe(404); // not deleted any more
	});
});
