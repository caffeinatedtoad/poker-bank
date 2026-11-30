import { fail, isHttpError, redirect } from '@sveltejs/kit';
import { db } from '#lib/server/db/index.ts';
import * as forms from '#lib/server/forms.ts';
import {
	deleteGroup,
	getGroupFromParam,
	renameGroup,
	requireBank,
	setDefaultBuyin
} from '#lib/server/groups.ts';
import {
	addPlayer,
	listGroupEntries,
	listPlayers,
	moveTo,
	removeEntry,
	removePlayer
} from '#lib/server/ledger.ts';
import {
	endNight,
	getOpenNight,
	nightBuyIn,
	nightCashOut,
	nightCount,
	openNight,
	removeNightBuyIn,
	startNight
} from '#lib/server/nights.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const group = getGroupFromParam(db, params.id);
	// Every player's history comes along with each 5-second refresh: it draws the chart behind each
	// row and fills the Ledger sheet, so both stay current without a separate fetch.
	return {
		group,
		players: listPlayers(db, group.id),
		history: listGroupEntries(db, group.id),
		night: getOpenNight(db, group.id), // null when no night is open
		nightCount: nightCount(db, group.id)
	};
};

/** Loads the group and throws 403 unless the signed-in user is its bank. First line of every action. */
function bankGroup(params: { id: string }, user: string) {
	const group = getGroupFromParam(db, params.id);
	requireBank(group, user);
	return group;
}

const badPlayer = () =>
	fail(400, { error: 'That player is missing from the form. Reload and try again.' });

/**
 * Runs fn, turning a broken night rule (an error(400) from nights.ts, like counts that don't add up)
 * into a fail() so the page shows the message instead of an error page. Like a Go handler mapping a
 * validation error to a 400 response while letting other errors through.
 */
function rule<T>(fn: () => T) {
	try {
		return fn();
	} catch (e) {
		if (isHttpError(e) && e.status === 400) return fail(400, { error: e.body.message });
		throw e;
	}
}

export const actions: Actions = {
	startNight: ({ params, locals }) => {
		const group = bankGroup(params, locals.user);
		return rule(() => {
			startNight(db, group.id, locals.user);
		});
	},

	// A buy-in for tonight. With `startNight` set (a chip tap when no night was open) it opens the
	// night first; the transaction means a failed buy-in doesn't leave an empty night behind.
	buyin: async ({ params, locals, request }) => {
		const group = bankGroup(params, locals.user);
		const form = await request.formData();
		const playerId = forms.id(form, 'playerId');
		const amount = forms.cents(form, 'amount', { positive: true });
		if (!playerId) return badPlayer();
		if (!amount) return fail(400, { error: 'Enter a buy-in amount above zero, like 20.' });
		return rule(() =>
			db.transaction((tx) => {
				if (forms.text(form, 'startNight') && !openNight(tx, group.id)) {
					startNight(tx, group.id, locals.user);
				}
				// Returned data reaches the page's use:enhance callback, which offers an Undo toast.
				return { entryId: nightBuyIn(tx, group.id, playerId, amount, locals.user) };
			})
		);
	},

	removeNightBuyIn: async ({ params, locals, request }) => {
		const group = bankGroup(params, locals.user);
		const entryId = forms.id(await request.formData(), 'entryId');
		if (!entryId)
			return fail(400, { error: 'That buy-in is missing from the form. Reload and try again.' });
		removeNightBuyIn(db, group.id, entryId);
	},

	// A player leaving early. Their chips can be $0 (busted), so this checks ≥ 0 rather than `positive`.
	cashout: async ({ params, locals, request }) => {
		const group = bankGroup(params, locals.user);
		const form = await request.formData();
		const playerId = forms.id(form, 'playerId');
		const amount = forms.cents(form, 'amount');
		if (!playerId) return badPlayer();
		if (amount === null || amount < 0)
			return fail(400, { error: 'Enter the chips they leave with, like 15 (or 0).' });
		return rule(() => nightCashOut(db, group.id, playerId, amount, locals.user));
	},

	// The count screen posts one `count:<playerId>` field per player in tonight.
	endNight: async ({ params, locals, request }) => {
		const group = bankGroup(params, locals.user);
		const form = await request.formData();
		const counts: { playerId: number; cents: number }[] = [];
		for (const key of form.keys()) {
			const playerId = Number(/^count:(\d+)$/.exec(key)?.[1]);
			if (!playerId) continue;
			const cents = forms.cents(form, key);
			if (cents === null || cents < 0)
				return fail(400, { error: 'Enter every count as an amount like 15, or 0.' });
			counts.push({ playerId, cents });
		}
		return rule(() => endNight(db, group.id, counts, locals.user));
	},

	// Removes a buy-in or cash-out from before nights (see removeEntry in ledger.ts).
	removeEntry: async ({ params, locals, request }) => {
		const group = bankGroup(params, locals.user);
		const entryId = forms.id(await request.formData(), 'entryId');
		if (!entryId)
			return fail(400, { error: 'That entry is missing from the form. Reload and try again.' });
		removeEntry(db, group.id, entryId);
	},

	clear: async ({ params, locals, request }) => {
		const group = bankGroup(params, locals.user);
		const playerId = forms.id(await request.formData(), 'playerId');
		if (!playerId) return badPlayer();
		moveTo(db, group.id, playerId, 0, 'clear', locals.user);
	},

	set: async ({ params, locals, request }) => {
		const group = bankGroup(params, locals.user);
		const form = await request.formData();
		const playerId = forms.id(form, 'playerId');
		const value = forms.cents(form, 'value');
		if (!playerId) return badPlayer();
		if (value === null) return fail(400, { error: 'Enter an amount like 40 or -12.50.' });
		moveTo(db, group.id, playerId, value, 'set', locals.user);
	},

	addPlayer: async ({ params, locals, request }) => {
		const group = bankGroup(params, locals.user);
		const name = forms.name(await request.formData());
		if (!name)
			return fail(400, { error: `Enter a player name (up to ${forms.MAX_NAME} characters).` });
		addPlayer(db, group.id, name);
	},

	removePlayer: async ({ params, locals, request }) => {
		const group = bankGroup(params, locals.user);
		const playerId = forms.id(await request.formData(), 'playerId');
		if (!playerId) return badPlayer();
		return rule(() => removePlayer(db, group.id, playerId));
	},

	setDefault: async ({ params, locals, request }) => {
		const group = bankGroup(params, locals.user);
		const amount = forms.cents(await request.formData(), 'amount', { positive: true });
		if (!amount) return fail(400, { error: 'Enter a buy-in amount above zero, like 20.' });
		setDefaultBuyin(db, group.id, amount);
	},

	rename: async ({ params, locals, request }) => {
		const group = bankGroup(params, locals.user);
		const name = forms.name(await request.formData());
		if (!name) return fail(400, { error: `Name the group (up to ${forms.MAX_NAME} characters).` });
		renameGroup(db, group.id, name);
	},

	deleteGroup: ({ params, locals }) => {
		const group = bankGroup(params, locals.user);
		deleteGroup(db, group.id);
		redirect(303, '/'); // the home page lists it under "Deleted groups" with a Restore button
	}
};
