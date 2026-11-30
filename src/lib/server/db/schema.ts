import { sql } from 'drizzle-orm';
import { integer, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core';

// Each table definition is both the DDL (drizzle-kit turns it into a migration) and the
// TypeScript type of its rows, like a Go struct with `db:"..."` tags that also generates SQL.

const createdAt = () =>
	integer('created_at', { mode: 'timestamp' })
		.notNull()
		.default(sql`(unixepoch())`);

export const groups = sqliteTable('groups', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	name: text('name').notNull(),
	bankEmail: text('bank_email').notNull(),
	defaultBuyinCents: integer('default_buyin_cents').notNull(),
	createdAt: createdAt(),
	// Set when the bank deletes the group. The rows stay so the bank can restore it later.
	deletedAt: integer('deleted_at', { mode: 'timestamp' })
});

export const players = sqliteTable('players', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	groupId: integer('group_id')
		.notNull()
		.references(() => groups.id, { onDelete: 'cascade' }),
	name: text('name').notNull(),
	createdAt: createdAt()
});

// A game session. Its buy-ins and cash-outs live in night_entries until the bank ends it, which
// writes one `night` row per player to the ledger and sets ended_at.
export const nights = sqliteTable(
	'nights',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		groupId: integer('group_id')
			.notNull()
			.references(() => groups.id, { onDelete: 'cascade' }),
		number: integer('number').notNull(), // 1, 2, 3… per group
		startedAt: integer('started_at', { mode: 'timestamp' })
			.notNull()
			.default(sql`(unixepoch())`),
		endedAt: integer('ended_at', { mode: 'timestamp' }), // null while the night is open
		startedBy: text('started_by').notNull()
	},
	(t) => [
		unique().on(t.groupId, t.number),
		// A partial unique index: at most one row per group WHERE ended_at IS NULL, so one open night.
		uniqueIndex('nights_one_open')
			.on(t.groupId)
			.where(sql`${t.endedAt} IS NULL`)
	]
);

// Tonight's chip movements. No unique constraint on (night, player, kind): several cash-outs per
// player is allowed by the schema so rejoining can be added later.
export const nightEntries = sqliteTable('night_entries', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	nightId: integer('night_id')
		.notNull()
		.references(() => nights.id, { onDelete: 'cascade' }),
	playerId: integer('player_id')
		.notNull()
		.references(() => players.id, { onDelete: 'cascade' }),
	kind: text('kind', { enum: ['buyin', 'cashout'] }).notNull(),
	cents: integer('cents').notNull(), // always ≥ 0: a buy-in's chips, or the chips cashed out
	byEmail: text('by_email').notNull(),
	createdAt: createdAt()
});

// Append-only ledger: a player's balance is SUM(delta_cents). Nothing is ever updated in place.
// `buyin` and `cashout` rows are from before nights; ending a night now adds one `night` row per player.
export const entries = sqliteTable('entries', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	playerId: integer('player_id')
		.notNull()
		.references(() => players.id, { onDelete: 'cascade' }),
	deltaCents: integer('delta_cents').notNull(),
	kind: text('kind', { enum: ['buyin', 'cashout', 'clear', 'set', 'night'] }).notNull(),
	nightId: integer('night_id').references(() => nights.id), // set on `night` rows
	byEmail: text('by_email').notNull(),
	createdAt: createdAt()
});

export type Group = typeof groups.$inferSelect;
