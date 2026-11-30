import { redirect } from '@sveltejs/kit';
import { db } from '#lib/server/db/index.ts';
import { getGroupFromParam } from '#lib/server/groups.ts';
import { listGroupEntries, listPlayers } from '#lib/server/ledger.ts';
import { getOpenNight, nightCount } from '#lib/server/nights.ts';
import type { PageServerLoad } from './$types';

// The same data as the group page. Anyone signed in can view it; the bank's buttons post to the group
// page's actions. It only exists while a night is open, so with none (or once the bank ends it, which
// re-runs this on the next refresh) it sends everyone to the group page.
export const load: PageServerLoad = ({ params }) => {
	const group = getGroupFromParam(db, params.id);
	const night = getOpenNight(db, group.id);
	if (!night) redirect(303, `/g/${group.id}`);
	return {
		group,
		players: listPlayers(db, group.id),
		history: listGroupEntries(db, group.id),
		night,
		nightCount: nightCount(db, group.id)
	};
};
