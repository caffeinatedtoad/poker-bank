import { db } from '#lib/server/db/index.ts';
import { getGroupFromParam } from '#lib/server/groups.ts';
import { listGroupEntries, listPlayers } from '#lib/server/ledger.ts';
import type { PageServerLoad } from './$types';

// Read-only: the same data as the group page, and no actions. Anyone signed in can view it.
export const load: PageServerLoad = ({ params }) => {
	const group = getGroupFromParam(db, params.id);
	return { group, players: listPlayers(db, group.id), history: listGroupEntries(db, group.id) };
};
