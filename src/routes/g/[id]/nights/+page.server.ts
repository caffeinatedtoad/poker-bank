import { db } from '#lib/server/db/index.ts';
import { getGroupFromParam } from '#lib/server/groups.ts';
import { listNights } from '#lib/server/nights.ts';
import type { PageServerLoad } from './$types';

// Saved nights, read-only for everyone. A saved night can't be edited: fix a result with Set amount.
export const load: PageServerLoad = ({ params }) => {
	const group = getGroupFromParam(db, params.id);
	return { group, nights: listNights(db, group.id) };
};
