import { beforeEach, describe, expect, it } from 'vitest';
import { openDb } from './db/open';
import { entries, nightEntries } from './db/schema';
import { createGroup } from './groups';
import { addPlayer, balanceOf, listGroupEntries, listPlayers, removePlayer } from './ledger';
import {
	endNight,
	getOpenNight,
	listNights,
	nightBuyIn,
	nightCashOut,
	nightCount,
	openNight,
	removeNightBuyIn,
	startNight
} from './nights';

const BANK = 'bank@example.com';

let db: ReturnType<typeof openDb>;
let groupId: number;
let alex: number;
let brooke: number;

beforeEach(() => {
	db = openDb(':memory:');
	groupId = createGroup(db, { name: 'Friday', bankEmail: BANK, defaultBuyinCents: 2000 });
	alex = addPlayer(db, groupId, 'Alex');
	brooke = addPlayer(db, groupId, 'Brooke');
});

/** Runs fn and returns the HTTP status and message it threw (from SvelteKit's error()), or undefined. */
function thrown(fn: () => unknown) {
	try {
		fn();
	} catch (e) {
		const { status, body } = e as { status: number; body: { message: string } };
		return { status, message: body.message };
	}
}

const buy = (playerId: number, cents = 2000) => nightBuyIn(db, groupId, playerId, cents, BANK);

describe('nights', () => {
	it('numbers nights per group and only opens one at a time', () => {
		startNight(db, groupId, BANK);
		expect(openNight(db, groupId)?.number).toBe(1);
		expect(thrown(() => startNight(db, groupId, BANK))?.status).toBe(400);
		const other = createGroup(db, { name: 'Other', bankEmail: BANK, defaultBuyinCents: 500 });
		startNight(db, other, BANK); // another group's night is separate
		expect(openNight(db, other)?.number).toBe(1);
	});

	it('needs an open night to buy in', () => {
		expect(thrown(() => buy(alex))?.status).toBe(400);
		expect(db.select().from(nightEntries).all()).toEqual([]);
	});

	it("doesn't touch all-time balances while the night is open", () => {
		startNight(db, groupId, BANK);
		buy(alex);
		buy(alex);
		buy(brooke);
		nightCashOut(db, groupId, alex, 1000, BANK);
		expect(balanceOf(db, alex)).toBe(0);
		expect(listPlayers(db, groupId).map((p) => p.balanceCents)).toEqual([0, 0]);
		expect(db.select().from(entries).all()).toEqual([]);
		const night = getOpenNight(db, groupId)!;
		expect(night.boughtInCents).toBe(6000);
		expect(night.onTableCents).toBe(5000);
		expect(night.players[alex].inCents).toBe(4000);
		expect(night.players[alex].cashOut?.deltaCents).toBe(-1000);
	});

	it('rejects a cash-out over what is on the table, and a buy-in after cashing out', () => {
		startNight(db, groupId, BANK);
		buy(alex);
		buy(brooke);
		expect(thrown(() => nightCashOut(db, groupId, alex, 4001, BANK))?.status).toBe(400);
		nightCashOut(db, groupId, alex, 4000, BANK); // took the whole table
		expect(thrown(() => buy(alex))?.message).toBe('They already cashed out tonight.');
		expect(thrown(() => nightCashOut(db, groupId, alex, 0, BANK))?.status).toBe(400);
	});

	it("rejects a cash-out for someone who hasn't bought in, and other groups' players", () => {
		startNight(db, groupId, BANK);
		buy(alex);
		expect(thrown(() => nightCashOut(db, groupId, brooke, 0, BANK))?.status).toBe(400);
		const other = createGroup(db, { name: 'Other', bankEmail: 'x@y.z', defaultBuyinCents: 500 });
		startNight(db, other, 'x@y.z');
		expect(thrown(() => nightBuyIn(db, other, alex, 2000, 'x@y.z'))?.status).toBe(404);
		expect(thrown(() => nightCashOut(db, other, alex, 0, 'x@y.z'))?.status).toBe(404);
	});

	it("removes a mistaken buy-in from the open night only, and only this group's", () => {
		startNight(db, groupId, BANK);
		const oops = buy(alex);
		const other = createGroup(db, { name: 'Other', bankEmail: BANK, defaultBuyinCents: 500 });
		expect(thrown(() => removeNightBuyIn(db, other, oops))?.status).toBe(404);
		removeNightBuyIn(db, groupId, oops);
		expect(thrown(() => removeNightBuyIn(db, groupId, oops))?.status).toBe(404);
		expect(getOpenNight(db, groupId)!.entries).toEqual([]);
	});

	it('writes nothing when the counts do not add up', () => {
		startNight(db, groupId, BANK);
		buy(alex);
		buy(brooke);
		const counts = [
			{ playerId: alex, cents: 2500 },
			{ playerId: brooke, cents: 2000 }
		];
		expect(thrown(() => endNight(db, groupId, counts, BANK))).toEqual({
			status: 400,
			message: 'The counts add up to $45 of the $40 bought in.'
		});
		// A missing count fails too.
		expect(thrown(() => endNight(db, groupId, [counts[0]], BANK))?.status).toBe(400);
		expect(openNight(db, groupId)).not.toBeNull();
		expect(db.select().from(entries).all()).toEqual([]);
		expect(db.select().from(nightEntries).all()).toHaveLength(2); // no cash-outs written
	});

	it('saves one night row per player, closes the night and allows the next one', () => {
		startNight(db, groupId, BANK);
		buy(alex);
		buy(alex);
		buy(brooke);
		endNight(
			db,
			groupId,
			[
				{ playerId: alex, cents: 1000 }, // down $30
				{ playerId: brooke, cents: 5000 } // up $30
			],
			BANK
		);
		expect(openNight(db, groupId)).toBeNull();
		expect(balanceOf(db, alex)).toBe(3000);
		expect(balanceOf(db, brooke)).toBe(-3000);
		const history = listGroupEntries(db, groupId);
		expect(history[alex].map((e) => [e.kind, e.night])).toEqual([['night', 1]]);

		startNight(db, groupId, BANK);
		expect(openNight(db, groupId)?.number).toBe(2);
		expect(nightCount(db, groupId)).toBe(2);
	});

	it('uses the corrected value of an early cash-out, and a $0 count works', () => {
		startNight(db, groupId, BANK);
		buy(alex);
		buy(brooke);
		buy(brooke);
		nightCashOut(db, groupId, alex, 3000, BANK); // a miscount when he left
		endNight(
			db,
			groupId,
			[
				{ playerId: alex, cents: 6000 }, // the real count when he left
				{ playerId: brooke, cents: 0 } // busted
			],
			BANK
		);
		expect(balanceOf(db, alex)).toBe(-4000); // up $40
		expect(balanceOf(db, brooke)).toBe(4000); // down $40
		const cashOuts = db
			.select()
			.from(nightEntries)
			.all()
			.filter((r) => r.kind === 'cashout');
		expect(cashOuts.map((r) => [r.playerId, r.cents])).toEqual([
			[alex, 6000], // replaced, not duplicated
			[brooke, 0]
		]);
	});

	it('discards a night nobody bought into', () => {
		startNight(db, groupId, BANK);
		endNight(db, groupId, [], BANK);
		expect(openNight(db, groupId)).toBeNull();
		expect(nightCount(db, groupId)).toBe(0);
		expect(listNights(db, groupId)).toEqual([]);
	});

	it('blocks removing a player who is in tonight', () => {
		startNight(db, groupId, BANK);
		buy(alex);
		expect(thrown(() => removePlayer(db, groupId, alex))?.status).toBe(400);
		removePlayer(db, groupId, brooke); // not in tonight
		endNight(db, groupId, [{ playerId: alex, cents: 2000 }], BANK);
		removePlayer(db, groupId, alex); // fine once the night is saved
		expect(listPlayers(db, groupId)).toEqual([]);
	});

	it('lists saved nights newest first with results, early leavers marked', () => {
		startNight(db, groupId, BANK);
		buy(alex);
		buy(brooke);
		// An early cash-out from a while back (rows are timestamped to the second).
		nightCashOut(db, groupId, alex, 3000, BANK);
		db.update(nightEntries)
			.set({ createdAt: new Date(Date.now() - 60_000) })
			.run();
		endNight(
			db,
			groupId,
			[
				{ playerId: alex, cents: 3000 },
				{ playerId: brooke, cents: 1000 }
			],
			BANK
		);
		startNight(db, groupId, BANK);
		buy(alex);
		endNight(db, groupId, [{ playerId: alex, cents: 2000 }], BANK);

		const [second, first] = listNights(db, groupId);
		expect(second).toMatchObject({ number: 2, potCents: 2000, buyIns: 1 });
		expect(first).toMatchObject({ number: 1, potCents: 4000, buyIns: 2 });
		expect(first.players).toEqual([
			{
				playerId: alex,
				name: 'Alex',
				buyIns: 1,
				inCents: 2000,
				resultCents: 1000,
				leftAt: expect.any(Date)
			},
			{
				playerId: brooke,
				name: 'Brooke',
				buyIns: 1,
				inCents: 2000,
				resultCents: -1000,
				leftAt: null
			}
		]);
		expect(
			listNights(db, createGroup(db, { name: 'X', bankEmail: BANK, defaultBuyinCents: 1 }))
		).toEqual([]);
	});
});
