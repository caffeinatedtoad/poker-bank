<script lang="ts">
	import { describeBalance, formatCents, parseCents, toInputValue } from '#lib/money.ts';
	import {
		day,
		entryLabel,
		signedCents,
		timeRange,
		when,
		type HistoryEntry
	} from '#lib/history.ts';
	import { enhance } from '$app/forms';
	import ActionSheet from './ActionSheet.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import NightChart from './NightChart.svelte';
	import type { BuyInAmount } from './amount.svelte.ts';
	import type { PageData } from './$types';

	// The bank's sheets and dialogs: buying a player in, their Ledger menu (cash out, tonight's buy-ins,
	// set, clear, remove, history), the buy-in amount and the end-of-night count. The group page and the
	// TV view both mount this and open sheets through the functions exported below (like methods on a
	// struct), and every form posts to the group page's actions, so both pages behave the same.
	interface Props {
		data: Pick<PageData, 'group' | 'players' | 'history' | 'night' | 'nightCount'>;
		amount: BuyInAmount;
	}
	let { data, amount }: Props = $props();

	type Player = PageData['players'][number];
	type NightEntry = NonNullable<PageData['night']>['entries'][number];

	// Absolute, so the TV page (at /g/12/tv) posts to the same actions as the group page.
	const action = (name: string) => `/g/${data.group.id}?/${name}`;

	// Which sheet or confirmation is open, if any. 'menu' is the Ledger sheet for a player.
	// 'chart' is the bigger, interactive chart a tap on a row's background chart opens.
	// 'count' and 'review' are the two steps of ending the night.
	type PlayerSheet = 'buyin' | 'menu' | 'chart' | 'cashout' | 'set' | 'clear' | 'remove';
	let pending = $state<
		| { kind: PlayerSheet; playerId: number }
		| { kind: 'removeEntry'; playerId: number; entry: HistoryEntry }
		| { kind: 'removeNightBuyIn'; playerId: number; entry: NightEntry }
		| { kind: 'amount' | 'count' | 'review' }
		| null
	>(null);
	let pendingPlayerId = $derived(pending && 'playerId' in pending ? pending.playerId : null);
	let pendingPlayer = $derived(data.players.find((p) => p.id === pendingPlayerId));

	/** A player's part in the open night, or undefined if they haven't bought in (or no night is open). */
	const tonight = (playerId: number) => data.night?.players[playerId];

	let setValue = $state('');
	let setCents = $derived(parseCents(setValue));
	let cashoutValue = $state('');
	let cashoutCents = $derived(parseCents(cashoutValue));
	let onTable = $derived(data.night?.onTableCents ?? 0);
	let cashoutValid = $derived(
		cashoutCents !== null && cashoutCents >= 0 && cashoutCents <= onTable
	);
	let amountDraft = $state('');
	let amountDraftCents = $derived(parseCents(amountDraft));
	let amountDraftValid = $derived(amountDraftCents !== null && amountDraftCents > 0);
	let makeDefault = $state(false);
	let defaultForm = $state<HTMLFormElement>();

	export function open(kind: PlayerSheet, player: { id: number; balanceCents: number }) {
		setValue = toInputValue(player.balanceCents);
		cashoutValue = '';
		pending = { kind, playerId: player.id };
	}

	export function openAmount() {
		amountDraft = amount.text;
		makeDefault = false;
		pending = { kind: 'amount' };
	}

	function applyAmount() {
		amount.text = amountDraft;
		// requestSubmit() posts the hidden form below as if its button were pressed (use:enhance included).
		if (makeDefault) queueMicrotask(() => defaultForm?.requestSubmit());
	}

	// The end-of-night count: one typed value per player in tonight, keyed by player id. Early leavers
	// start at what they cashed out with, and stay editable: that's how a miscount gets fixed.
	let counts = $state<Record<number, string>>({});
	let participants = $derived(
		data.players.flatMap((p) => {
			const t = tonight(p.id);
			return t ? [{ ...p, ...t }] : [];
		})
	);
	let countCents = $derived(
		participants.map((p) => {
			const cents = parseCents(counts[p.id] ?? '');
			return cents !== null && cents >= 0 ? cents : null;
		})
	);
	let allCounted = $derived(countCents.every((c) => c !== null));
	let countDiff = $derived(
		countCents.reduce<number>((sum, c) => sum + (c ?? 0), 0) - (data.night?.boughtInCents ?? 0)
	);
	let countsMatch = $derived(allCounted && countDiff === 0);
	// What saving writes, best night first: result is chips − buy-ins, from the player's side.
	let review = $derived(
		participants
			.map((p, i) => ({
				...p,
				chips: countCents[i] ?? 0,
				resultCents: (countCents[i] ?? 0) - p.inCents
			}))
			.sort((a, b) => b.resultCents - a.resultCents)
	);
	let earlyLeavers = $derived(review.filter((p) => p.cashOut));

	export function endNight() {
		counts = Object.fromEntries(
			participants.map((p) => [p.id, p.cashOut ? toInputValue(-p.cashOut.deltaCents) : ''])
		);
		pending = { kind: 'count' };
	}

	// Every buy-in is confirmed first, then offers Undo for a few seconds. Anything that still slips
	// through can be removed from tonight's buy-ins in the player's Ledger sheet.
	let toast = $state<{ text: string; undoEntryId?: number } | null>(null);
	let toastTimer: ReturnType<typeof setTimeout>;

	function showToast(text: string, undoEntryId?: number) {
		clearTimeout(toastTimer);
		toast = { text, undoEntryId };
		toastTimer = setTimeout(() => (toast = null), 6000);
	}

	function buyInAdded(player: { name: string }, cents: number, result?: Record<string, unknown>) {
		navigator.vibrate?.(10); // a light tick on Android; iPhones ignore it
		if (typeof result?.entryId === 'number') {
			showToast(`Added ${formatCents(cents)} to ${player.name}`, result.entryId);
		}
	}

	const inTonight = (cents: number) => `${formatCents(cents)} in tonight`;
	const buyIns = (n: number) => `${n} ${n === 1 ? 'buy-in' : 'buy-ins'}`;
</script>

<!-- One line of a history list, with a remove button when `onremove` is given. -->
{#snippet historyRow(label: string, at: Date, deltaCents: number, onremove?: () => void)}
	<li class="flex min-h-12 items-center gap-3">
		<span class="min-w-0 flex-1 py-1">
			<span class="block">{label}</span>
			<span class="block text-sm opacity-75">{when(at)}</span>
		</span>
		<span class="font-display text-xl tabular-nums">{signedCents(deltaCents)}</span>
		{#if onremove}
			<button
				class="btn btn-square size-11 btn-ghost text-error"
				aria-label="Remove the {formatCents(Math.abs(deltaCents))} {label.toLowerCase()} from {when(
					at
				)}"
				onclick={onremove}
			>
				<svg
					viewBox="0 0 24 24"
					class="size-5"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					aria-hidden="true"
				>
					<path
						d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"
						stroke-linecap="round"
						stroke-linejoin="round"
					/>
				</svg>
			</button>
		{:else}
			<span class="size-11 shrink-0" aria-hidden="true"></span>
		{/if}
	</li>
{/snippet}

<!-- Hidden form the amount dialog submits when "make this the default" is ticked. -->
<form method="POST" action={action('setDefault')} use:enhance bind:this={defaultForm} hidden>
	<input type="hidden" name="amount" value={amount.text} />
</form>

{#if toast}
	<div
		role="status"
		class="fixed inset-x-0 z-20 mx-auto flex max-w-xl px-4"
		style="bottom: calc(max(0.75rem, env(safe-area-inset-bottom)) + 6rem)"
	>
		<div
			class="flex w-full items-center gap-3 rounded-box bg-neutral py-2 pr-2 pl-4 text-neutral-content shadow-lg"
		>
			<span class="min-h-12 min-w-0 flex-1 content-center truncate">{toast.text}</span>
			{#if toast.undoEntryId}
				<form
					method="POST"
					action={action('removeNightBuyIn')}
					use:enhance={() => {
						toast = null;
						return async ({ update }) => update();
					}}
				>
					<input type="hidden" name="entryId" value={toast.undoEntryId} />
					<button class="btn btn-ghost text-neutral-content">Undo</button>
				</form>
			{/if}
		</div>
	</div>
{/if}

<!-- One sheet or dialog at a time, mounted only while pending. -->
{#if pending?.kind === 'amount'}
	<ConfirmDialog
		title="Buy-in amount"
		confirmLabel={amountDraftValid ? `Use ${formatCents(amountDraftCents!)}` : 'Use amount'}
		disabled={!amountDraftValid}
		position="top"
		onconfirm={applyAmount}
		onclose={() => (pending = null)}
	>
		<label class="grid gap-1">
			<span>Each chip tap adds this much ($)</span>
			<input
				bind:value={amountDraft}
				inputmode="decimal"
				enterkeyhint="go"
				autocomplete="off"
				class="input w-full font-display text-2xl font-bold tabular-nums"
			/>
		</label>
		{#if amountDraftValid && amountDraftCents !== data.group.defaultBuyinCents}
			<label class="flex min-h-11 items-center gap-3">
				<input type="checkbox" bind:checked={makeDefault} class="checkbox" />
				<span>Make {formatCents(amountDraftCents!)} the group's default</span>
			</label>
		{/if}
	</ConfirmDialog>
{:else if pending?.kind === 'count' && data.night && participants.length === 0}
	<ConfirmDialog
		title="End night {data.night.number}?"
		action={action('endNight')}
		confirmLabel="Discard night {data.night.number}"
		cancelLabel="Keep playing"
		onsuccess={() => (pending = null)}
		onclose={() => (pending = null)}
	>
		<p class="text-lg">Nobody bought in tonight, so there's nothing to save. Ending discards it.</p>
	</ConfirmDialog>
{:else if pending?.kind === 'count' && data.night}
	<!-- Step 1: count. A browser-only confirm that moves on to the review below. -->
	<ConfirmDialog
		title="Count the chips"
		confirmLabel={!allCounted
			? 'Save night'
			: countDiff === 0
				? `Review night ${data.night.number}`
				: `Save night: ${formatCents(Math.abs(countDiff))} ${countDiff > 0 ? 'over' : 'short'}`}
		cancelLabel="Keep playing"
		disabled={!countsMatch}
		onconfirm={() => (pending = { kind: 'review' })}
		onclose={() => {
			if (pending?.kind === 'count') pending = null; // not when it closed to move on to the review
		}}
	>
		<p class="-mt-2 text-sm opacity-85">
			Enter what each player currently has on hand. All counts, early cash-outs included, must add
			up to the {formatCents(data.night.boughtInCents)} bought in.
		</p>
		<div
			class="grid max-h-[50dvh] grid-cols-[minmax(0,1fr)_auto_7rem] items-center gap-x-3 overflow-y-auto"
		>
			<span class="pb-1 text-xs opacity-80">Player</span>
			<span class="pb-1 text-right text-xs opacity-80">In tonight</span>
			<span class="pb-1 text-right text-xs opacity-80">Chips ($)</span>
			{#each participants as p, i (p.id)}
				<label for="count-{p.id}" class="min-w-0 border-t border-base-300 py-1.5">
					<span class="block font-bold break-words">{p.name}</span>
					{#if p.cashOut}
						<span class="block text-xs opacity-80"
							>Cashed out early, {when(p.cashOut.createdAt)}</span
						>
					{/if}
				</label>
				<span class="border-t border-base-300 py-1.5 text-right font-display text-xl tabular-nums"
					>{formatCents(p.inCents)}</span
				>
				<span class="border-t border-base-300 py-1.5">
					<input
						id="count-{p.id}"
						bind:value={counts[p.id]}
						inputmode="decimal"
						autocomplete="off"
						class="input w-full font-display text-xl font-bold tabular-nums"
						class:input-error={counts[p.id] && countCents[i] === null}
					/>
				</span>
			{/each}
		</div>
		{#if allCounted && countDiff !== 0}
			<div role="alert" class="flex gap-3 rounded-box bg-error p-3 text-error-content">
				<div>
					<p class="font-display text-2xl leading-none font-bold tabular-nums">
						{formatCents(Math.abs(countDiff))}
						{countDiff > 0 ? 'over' : 'short'}
					</p>
					<p class="mt-1 text-sm">
						The counts add up to {formatCents(data.night.boughtInCents + countDiff)} of the {formatCents(
							data.night.boughtInCents
						)} bought in. Recount, or fix an early cash-out if someone miscounted when they left.
					</p>
				</div>
			</div>
		{/if}
	</ConfirmDialog>
{:else if pending?.kind === 'review' && data.night}
	{@const night = data.night}
	<!-- review is best first, so the ends are the biggest winner and loser; ties share the tile. -->
	{@const best = review[0]?.resultCents ?? 0}
	{@const worst = review.at(-1)?.resultCents ?? 0}
	{@const names = (cents: number) =>
		new Intl.ListFormat('en').format(
			review.filter((p) => p.resultCents === cents).map((p) => p.name)
		)}
	<!-- Step 2: review, then save. Cancelling goes back to the counts, which are kept. -->
	<ConfirmDialog
		title="Count the chips"
		action={action('endNight')}
		confirmLabel="Save night {night.number}"
		cancelLabel="Back to counts"
		onsuccess={() => (pending = null)}
		onclose={() => (pending = data.night ? { kind: 'count' } : null)}
	>
		{#each review as p (p.id)}
			<input type="hidden" name="count:{p.id}" value={counts[p.id]} />
		{/each}
		<p class="-mt-2 text-sm opacity-80">
			Night {night.number} · {day(night.startedAt)} · {timeRange(night.startedAt, new Date())}
		</p>
		<p class="rounded-box bg-base-200 px-3 py-2.5">
			{#if earlyLeavers.length > 0}
				The counts and {new Intl.ListFormat('en').format(
					earlyLeavers.map((p) => `${p.name}'s ${formatCents(p.chips)}`)
				)}
				{earlyLeavers.length === 1 ? 'cash-out add' : 'cash-outs add'} up to the {formatCents(
					night.boughtInCents
				)} bought in.
			{:else}
				The counts add up to the {formatCents(night.boughtInCents)} bought in.
			{/if}
		</p>
		<div class="max-h-[40dvh] overflow-y-auto">
			<p class="mb-1 text-sm">Saving adds one line per player to the long-term history:</p>
			<table class="w-full">
				<thead>
					<tr class="text-left text-xs opacity-80">
						<th class="pb-1 font-normal">Player</th>
						<th class="pb-1 text-right font-normal">Night {night.number}</th>
						<th class="pb-1 text-right font-normal">All-time after</th>
					</tr>
				</thead>
				<tbody>
					{#each review as p (p.id)}
						<tr class="border-t border-base-300">
							<td class="py-2 font-bold break-words">{p.name}</td>
							<td
								class="py-2 text-right font-display text-xl tabular-nums"
								class:text-primary={p.resultCents > 0}
								class:text-error={p.resultCents < 0}
								>{p.resultCents === 0 ? '$0' : signedCents(p.resultCents)}</td
							>
							<td class="py-2 text-right">{describeBalance(p.balanceCents - p.resultCents)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<div class="grid grid-cols-2 gap-3">
			<div class="rounded-box border border-base-300 bg-base-200 px-3 py-2.5">
				<span class="block text-xs">Biggest winner</span>
				{#if best > 0}
					<span class="flex flex-wrap items-baseline gap-x-2 font-display text-xl leading-tight">
						<span class="min-w-0 font-bold break-words">{names(best)}</span>
						<span class="text-primary tabular-nums">{signedCents(best)}</span>
					</span>
				{:else}
					<span class="block text-sm font-bold">Nobody came out ahead</span>
				{/if}
			</div>
			<div class="rounded-box border border-base-300 bg-base-200 px-3 py-2.5">
				<span class="block text-xs">Biggest loser</span>
				{#if worst < 0}
					<span class="flex flex-wrap items-baseline gap-x-2 font-display text-xl leading-tight">
						<span class="min-w-0 font-bold break-words">{names(worst)}</span>
						<span class="text-error tabular-nums">{signedCents(worst)}</span>
					</span>
				{:else}
					<span class="block text-sm font-bold">Nobody lost</span>
				{/if}
			</div>
		</div>
	</ConfirmDialog>
{:else if pending && pendingPlayer}
	{@const p = pendingPlayer}
	{@const history = data.history[p.id] ?? []}
	{@const t = tonight(p.id)}
	{#if pending.kind === 'chart'}
		<ActionSheet
			title={p.name}
			subtitle={describeBalance(p.balanceCents)}
			options={[]}
			closeLabel="Close"
			onclose={() => (pending = null)}
		>
			<NightChart name={p.name} entries={history} balanceCents={p.balanceCents} height={240} />
		</ActionSheet>
	{:else if pending.kind === 'menu'}
		<ActionSheet
			title={p.name}
			subtitle={describeBalance(p.balanceCents) + (t ? ` · ${inTonight(t.inCents)}` : '')}
			onclose={() => (pending = null)}
			options={[
				// Only while they're still in: there's no undo, a mistake is fixed at the end-of-night count.
				...(t && !t.cashOut
					? [{ label: 'Cash out', tone: 'primary' as const, onselect: () => open('cashout', p) }]
					: []),
				{ label: 'Set amount', onselect: () => open('set', p) },
				{
					label: 'Clear balance',
					disabled: p.balanceCents === 0,
					onselect: () => open('clear', p)
				},
				// Blocked while they're in tonight: the count at the end of the night needs them.
				{ label: 'Remove player', tone: 'danger', disabled: !!t, onselect: () => open('remove', p) }
			]}
		>
			{#if t}
				<section aria-labelledby="tonight-heading" class="max-h-48 overflow-y-auto">
					<h3 id="tonight-heading" class="text-sm opacity-75">Tonight</h3>
					<ul class="divide-y divide-base-300 border-y border-base-300">
						{#each t.entries as entry (entry.id)}
							{#if entry.kind === 'buyin'}
								{@render historyRow(
									'Buy-in',
									entry.createdAt,
									entry.deltaCents,
									() => (pending = { kind: 'removeNightBuyIn', playerId: p.id, entry })
								)}
							{:else}
								{@render historyRow('Cash out', entry.createdAt, entry.deltaCents)}
							{/if}
						{/each}
					</ul>
				</section>
				<h3 class="text-sm opacity-75">Long-term history</h3>
			{/if}
			{#if history.length > 0}
				<NightChart name={p.name} entries={history} balanceCents={p.balanceCents} />
			{/if}
			<section aria-label="History" class="mb-2 max-h-48 overflow-y-auto border-y border-base-300">
				{#if history.length === 0}
					<p class="py-3 opacity-75">No history yet.</p>
				{:else}
					<ul class="divide-y divide-base-300">
						{#each history as entry (entry.id)}
							{@render historyRow(
								entryLabel(entry),
								entry.createdAt,
								entry.deltaCents,
								// Rows from before nights; night results and sets are fixed with another set.
								entry.kind === 'buyin' || entry.kind === 'cashout'
									? () => (pending = { kind: 'removeEntry', playerId: p.id, entry })
									: undefined
							)}
						{/each}
					</ul>
				{/if}
			</section>
		</ActionSheet>
	{:else if pending.kind === 'removeEntry'}
		{@const entry = pending.entry}
		{@const what = `${formatCents(Math.abs(entry.deltaCents))} ${entryLabel(entry).toLowerCase()}`}
		<!-- Closing (confirmed or not) goes back to the player's sheet, so several mis-taps can be removed in a row. -->
		<ConfirmDialog
			title="Remove this {entryLabel(entry).toLowerCase()}?"
			action={action('removeEntry')}
			confirmLabel="Remove {entryLabel(entry).toLowerCase()}"
			danger
			onsuccess={() => showToast(`Removed ${what} from ${p.name}`)}
			onclose={() => open('menu', p)}
		>
			<input type="hidden" name="entryId" value={entry.id} />
			<p class="text-lg">
				{p.name}'s {what} from {when(entry.createdAt)}.
			</p>
			<dl class="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1">
				<dt>Now</dt>
				<dd class="font-display text-2xl tabular-nums">{describeBalance(p.balanceCents)}</dd>
				<dt>After</dt>
				<dd class="font-display text-2xl font-bold tabular-nums">
					{describeBalance(p.balanceCents - entry.deltaCents)}
				</dd>
			</dl>
		</ConfirmDialog>
	{:else if pending.kind === 'removeNightBuyIn'}
		{@const entry = pending.entry}
		{@const what = `${formatCents(entry.deltaCents)} buy-in`}
		{@const now = t?.inCents ?? 0}
		<ConfirmDialog
			title="Remove this buy-in?"
			action={action('removeNightBuyIn')}
			confirmLabel="Remove buy-in"
			danger
			onsuccess={() => showToast(`Removed ${what} from ${p.name}`)}
			onclose={() => open('menu', p)}
		>
			<input type="hidden" name="entryId" value={entry.id} />
			<p class="text-lg">{p.name}'s {what} from {when(entry.createdAt)}.</p>
			<dl class="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1">
				<dt>Now</dt>
				<dd class="font-display text-2xl tabular-nums">{inTonight(now)}</dd>
				<dt>After</dt>
				<dd class="font-display text-2xl font-bold tabular-nums">
					{inTonight(now - entry.deltaCents)}
				</dd>
			</dl>
		</ConfirmDialog>
	{:else if pending.kind === 'buyin'}
		{@const next = data.nightCount + 1}
		<ConfirmDialog
			title={data.night ? `Buy in ${p.name}?` : `Start night ${next}?`}
			action={action('buyin')}
			confirmLabel={!amount.valid
				? 'Add'
				: data.night
					? `Add ${formatCents(amount.cents!)}`
					: `Start night ${next}, add ${formatCents(amount.cents!)}`}
			disabled={!amount.valid}
			onsuccess={(result) => buyInAdded(p, amount.cents!, result)}
			onclose={() => (pending = null)}
		>
			<input type="hidden" name="playerId" value={p.id} />
			<input type="hidden" name="amount" value={amount.text} />
			{#if data.night}
				<dl class="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1">
					<dt>Now</dt>
					<dd class="font-display text-2xl tabular-nums">{inTonight(t?.inCents ?? 0)}</dd>
					<dt>After</dt>
					<dd class="font-display text-2xl font-bold tabular-nums">
						{amount.valid ? inTonight((t?.inCents ?? 0) + amount.cents!) : '—'}
					</dd>
				</dl>
			{:else}
				<!-- Buy-ins only happen inside a night, so this one opens it. -->
				<input type="hidden" name="startNight" value="1" />
				<p class="text-lg">
					No night is open. {p.name}'s {amount.valid ? formatCents(amount.cents!) : ''} buy-in starts
					night {next}.
				</p>
			{/if}
		</ConfirmDialog>
	{:else if pending.kind === 'cashout' && t}
		<ConfirmDialog
			title="Cash out {p.name}"
			action={action('cashout')}
			confirmLabel={cashoutValid ? `Cash out ${formatCents(cashoutCents!)}` : 'Cash out'}
			disabled={!cashoutValid}
			position="top"
			onclose={() => (pending = null)}
		>
			<input type="hidden" name="playerId" value={p.id} />
			<label class="grid gap-1">
				<span>{p.name}'s chips ($)</span>
				<input
					name="amount"
					bind:value={cashoutValue}
					inputmode="decimal"
					enterkeyhint="go"
					autocomplete="off"
					class="input w-full font-display text-2xl font-bold tabular-nums"
				/>
			</label>
			<dl class="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1">
				<dt>In tonight</dt>
				<dd class="font-display text-2xl tabular-nums">
					{formatCents(t.inCents)} · {buyIns(t.entries.filter((e) => e.kind === 'buyin').length)}
				</dd>
				<dt>Result</dt>
				<dd
					class="font-display text-2xl font-bold tabular-nums"
					class:text-primary={cashoutValid && cashoutCents! > t.inCents}
					class:text-error={cashoutValid && cashoutCents! < t.inCents}
				>
					{#if cashoutValid}
						{@const result = cashoutCents! - t.inCents}
						{result > 0
							? `Up ${formatCents(result)}`
							: result < 0
								? `Down ${formatCents(-result)}`
								: 'Even'}
					{:else}
						—
					{/if}
				</dd>
				<dt>On the table</dt>
				<dd class="font-display text-2xl tabular-nums">
					{formatCents(onTable)} → {cashoutValid ? formatCents(onTable - cashoutCents!) : '—'}
				</dd>
			</dl>
			<p class="text-sm opacity-80">
				Can't be more than the {formatCents(onTable)} on the table. If the counts don't add up at the
				end of the night, this cash-out can be changed there.
			</p>
		</ConfirmDialog>
	{:else if pending.kind === 'clear'}
		<ConfirmDialog
			title="Clear {p.name}?"
			action={action('clear')}
			confirmLabel="Clear balance"
			onclose={() => (pending = null)}
		>
			<input type="hidden" name="playerId" value={p.id} />
			<p class="text-lg">
				{p.name} goes from
				<strong class="font-display text-xl tabular-nums">{describeBalance(p.balanceCents)}</strong>
				to <strong class="font-display text-xl">even</strong>. Their history is kept.
			</p>
		</ConfirmDialog>
	{:else if pending.kind === 'set'}
		<ConfirmDialog
			title="Set {p.name}'s amount"
			action={action('set')}
			confirmLabel={setCents === null ? 'Set amount' : `Set to ${formatCents(setCents)}`}
			disabled={setCents === null || setCents === p.balanceCents}
			position="top"
			onclose={() => (pending = null)}
		>
			<input type="hidden" name="playerId" value={p.id} />
			<label class="grid gap-1">
				<span>New amount ($). Positive is in the red; use a minus sign for in the green.</span>
				<input
					name="value"
					bind:value={setValue}
					inputmode="text"
					enterkeyhint="go"
					autocomplete="off"
					class="input w-full font-display text-2xl font-bold tabular-nums"
				/>
			</label>
			<dl class="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1">
				<dt>Now</dt>
				<dd class="font-display text-2xl tabular-nums">{describeBalance(p.balanceCents)}</dd>
				<dt>After</dt>
				<dd class="font-display text-2xl font-bold tabular-nums">
					{setCents === null ? 'Enter an amount like 40 or -12.50' : describeBalance(setCents)}
				</dd>
			</dl>
		</ConfirmDialog>
	{:else if pending.kind === 'remove'}
		<ConfirmDialog
			title="Remove {p.name}?"
			action={action('removePlayer')}
			confirmLabel="Remove"
			danger
			onclose={() => (pending = null)}
		>
			<input type="hidden" name="playerId" value={p.id} />
			<p class="text-lg">
				{#if p.balanceCents > 0}
					{p.name} is still
					<strong class="font-display text-xl tabular-nums"
						>{describeBalance(p.balanceCents)}</strong
					>, which they owe the bank.
				{:else if p.balanceCents < 0}
					{p.name} is still
					<strong class="font-display text-xl tabular-nums"
						>{describeBalance(p.balanceCents)}</strong
					>, which the bank owes them.
				{/if}
				Removing them deletes their history. This can't be undone.
			</p>
		</ConfirmDialog>
	{/if}
{/if}
