<script lang="ts">
	import { enhance } from '$app/forms';
	import { refreshAll } from '$app/navigation';
	import { formatCents } from '#lib/money.ts';
	import { upDown, when } from '#lib/history.ts';
	import ActionSheet from './ActionSheet.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import NightChart from './NightChart.svelte';
	import PlayerSheets from './PlayerSheets.svelte';
	import { BuyInAmount, STEP_CENTS } from './amount.svelte.ts';
	import type { PageProps } from './$types';

	// `data` merges this page's load() with the layout's (which adds `user`).
	let { data, form }: PageProps = $props();

	// $derived recomputes whenever `data` changes, like a computed field that's never stale.
	let total = $derived(data.players.reduce((sum, p) => sum + p.balanceCents, 0));
	let isBank = $derived(data.user === data.group.bankEmail);

	// The buy-in amount starts at the group default and the bank can change it for tonight.
	// Copying the initial value only is intended, so a background refresh never overwrites what they typed.
	// svelte-ignore state_referenced_locally
	const amount = new BuyInAmount(data.group.defaultBuyinCents);

	// The player sheets and dialogs live in PlayerSheets.svelte (shared with the TV view); bind:this
	// gives a handle to call its exported functions, like sheets.open('menu', player).
	let sheets = $state<ReturnType<typeof PlayerSheets>>();

	// Group settings, which only this page has.
	let pending = $state<{ kind: 'groupMenu' | 'rename' | 'deleteGroup' } | null>(null);

	// While a night is open the page starts on Tonight. Browser-only state, like a remembered tab.
	let view = $state<'tonight' | 'allTime'>('tonight');
	let showTonight = $derived(data.night !== null && view === 'tonight');

	/** A player's part in the open night, or undefined if they haven't bought in (or no night is open). */
	const tonight = (playerId: number) => data.night?.players[playerId];
	/** Chips cashed out minus bought in, from the player's side: positive is up. */
	const result = (t: NonNullable<ReturnType<typeof tonight>>) =>
		-(t.cashOut?.deltaCents ?? 0) - t.inCents;
	const buyIns = (t: NonNullable<ReturnType<typeof tonight>>) =>
		t.entries.filter((e) => e.kind === 'buyin');

	let stillIn = $derived(data.players.filter((p) => tonight(p.id) && !tonight(p.id)!.cashOut));
	let cashedOut = $derived(data.players.filter((p) => tonight(p.id)?.cashOut));
	let notIn = $derived(data.players.filter((p) => !tonight(p.id)));
	let names = $derived(new Map(data.players.map((p) => [p.id, p.name])));

	function status(t: NonNullable<ReturnType<typeof tonight>>) {
		const list = buyIns(t);
		const last = when(list[0].createdAt);
		return list.length === 1 ? `1 buy-in · ${last}` : `${list.length} buy-ins · last ${last}`;
	}

	// Poll for other people's changes: re-run load() every 5s while the tab is visible.
	// $effect runs in the browser only; the function it returns is cleanup, like a deferred ticker.Stop().
	$effect(() => {
		const timer = setInterval(() => {
			if (!document.hidden) refreshAll();
		}, 5000);
		return () => clearInterval(timer);
	});
</script>

<svelte:head><title>{data.group.name}, Poker Tracker</title></svelte:head>

<!-- A snippet is a reusable piece of markup inside this file, like {{define "balance"}} in Go templates. -->
{#snippet balance(cents: number, align: 'start' | 'end')}
	<span
		class="font-display font-bold tabular-nums"
		class:text-primary={cents < 0}
		class:text-error={cents > 0}
		class:block={align === 'end'}
		class:text-right={align === 'end'}
	>
		{formatCents(Math.abs(cents))}
		{#if cents !== 0}<span class="font-sans text-sm font-normal" class:block={align === 'end'}
				>{cents < 0 ? 'in the green' : 'in the red'}</span
			>{/if}
	</span>
{/snippet}

<!-- The buy-in chip. A chip tap with no night open offers to start one. -->
{#snippet chip(player: (typeof data.players)[number])}
	<button
		class="chip"
		data-size={amount.label.length > 7 ? 'sm' : amount.label.length > 5 ? 'md' : undefined}
		disabled={!amount.valid}
		aria-label="Buy in {player.name} for {amount.valid
			? formatCents(amount.cents!)
			: 'an invalid amount'}"
		onclick={() => sheets?.open('buyin', player)}
	>
		{amount.label}
	</button>
{/snippet}

<!-- Chips go in, cash comes out: a banknote opens the player's Ledger sheet. -->
{#snippet ledger(player: (typeof data.players)[number])}
	{@const t = tonight(player.id)}
	<button
		class="bill"
		aria-label="{player.name}'s ledger: {t && !t.cashOut ? 'cash out, ' : ''}{t
			? "tonight's buy-ins, "
			: ''}set amount, history"
		onclick={() => sheets?.open('menu', player)}
	>
		Ledger
	</button>
{/snippet}

<!-- On the All-time view, what each player is doing tonight. -->
{#snippet pill(playerId: number)}
	{@const t = tonight(playerId)}
	{#if t}
		<span
			class="mt-0.5 inline-block rounded-full border border-dashed border-base-content px-2 text-xs"
		>
			Tonight: {t.cashOut ? `cashed out, ${upDown(result(t))}` : `${formatCents(t.inCents)} in`}
		</span>
	{/if}
{/snippet}

<div class={isBank ? 'pb-36' : ''}>
	<div class="flex items-start gap-2">
		<h1
			class="min-w-0 flex-1 font-display text-3xl leading-none font-extrabold break-words sm:text-4xl"
		>
			{data.group.name}
		</h1>
		{#if isBank}
			<!-- Group settings live behind this menu, away from the player rows and buy-in bar where thumbs are busy. -->
			<button
				class="btn -mt-2 btn-square size-12 btn-ghost"
				aria-label="More for {data.group.name}"
				onclick={() => (pending = { kind: 'groupMenu' })}
			>
				<svg viewBox="0 0 24 24" class="size-6" fill="currentColor" aria-hidden="true">
					<circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle
						cx="19"
						cy="12"
						r="2"
					/>
				</svg>
			</button>
		{/if}
	</div>
	<p class="mt-2 text-sm opacity-75">
		{isBank ? 'You are the bank.' : `Bank: ${data.group.bankEmail}`} ·
		<a href="/g/{data.group.id}/nights" class="link">Nights</a>
	</p>

	{#if data.night}
		<div
			class="mt-4 flex items-center gap-3 rounded-box bg-neutral py-2.5 pr-2.5 pl-4 text-neutral-content"
		>
			<span class="min-w-0 flex-1">
				Night {data.night.number} · since {when(data.night.startedAt)} ·
				<a href="/g/{data.group.id}/tv" class="link">TV view</a>
			</span>
			{#if isBank}
				<button
					class="btn border-2 border-neutral-content btn-outline text-neutral-content"
					onclick={() => sheets?.endNight()}>End night</button
				>
			{/if}
		</div>
		<!-- aria-pressed toggle buttons: only what's shown changes, so they aren't links. -->
		<div
			role="group"
			aria-label="Show totals for"
			class="mt-3 grid grid-cols-2 rounded-box bg-base-200 p-1"
		>
			{#each [['tonight', 'Tonight'], ['allTime', 'All-time']] as const as [key, label] (key)}
				<button
					class="btn border-0 text-base {view === key
						? 'bg-neutral text-neutral-content'
						: 'btn-ghost font-normal'}"
					aria-pressed={view === key}
					onclick={() => (view = key)}>{label}</button
				>
			{/each}
		</div>
	{:else if isBank && data.players.length > 0}
		<form method="POST" action="?/startNight" use:enhance class="mt-4">
			<button class="btn w-full btn-primary">Start night {data.nightCount + 1}</button>
		</form>
	{/if}

	{#if showTonight && data.night}
		<section class="mt-4 border-b-2 border-base-content pb-3">
			<p class="text-sm">On the table</p>
			<p class="font-display text-5xl leading-none font-extrabold tabular-nums sm:text-6xl">
				{formatCents(data.night.onTableCents)}
			</p>
			<p class="mt-1 text-sm opacity-80">
				{[
					`${formatCents(data.night.boughtInCents)} bought in`,
					...cashedOut.map(
						(p) => `${p.name} cashed out ${formatCents(-tonight(p.id)!.cashOut!.deltaCents)}`
					)
				].join(' · ')}
			</p>
		</section>
	{:else}
		<section class="mt-4 border-b-2 border-base-content pb-3">
			<p class="text-sm">{total < 0 ? 'The bank owes' : 'Owed to the bank'}</p>
			<p class="font-display text-5xl leading-none font-extrabold tabular-nums sm:text-6xl">
				{formatCents(Math.abs(total))}
			</p>
			{#if data.night}
				<p class="mt-1 text-sm opacity-80">
					{data.night.number > 1 ? `Through night ${data.night.number - 1}. ` : ''}Tonight is added
					when the night ends.
				</p>
			{/if}
		</section>
	{/if}

	{#if form?.error}
		<p role="alert" class="mt-4 rounded-box bg-error px-4 py-3 text-error-content">{form.error}</p>
	{/if}

	{#if data.players.length === 0}
		<p class="mt-6 text-lg">
			{isBank ? 'No players yet. Add the first one below.' : 'No players yet.'}
		</p>
	{:else if showTonight && data.night}
		<ul class="divide-y divide-base-300">
			{#each stillIn as player (player.id)}
				{@const t = tonight(player.id)!}
				<!-- Like the All-time rows: tonight's buy-ins as a backdrop in the first cell, under the text. -->
				<li
					class="isolate grid min-h-24 items-center gap-2 py-3 {isBank
						? 'grid-cols-[minmax(0,1fr)_auto_auto]'
						: ''}"
				>
					<div class="relative -z-10 col-start-1 row-start-1 -my-3 self-stretch" aria-hidden="true">
						<NightChart
							background
							neutral
							name={player.name}
							entries={t.entries}
							balanceCents={t.inCents}
						/>
					</div>
					<div class="halo col-start-1 row-start-1 min-w-0 pr-12">
						<p class="line-clamp-2 font-display text-2xl leading-tight font-bold break-words">
							{player.name}
						</p>
						<p class="text-2xl">
							<span class="font-display font-bold tabular-nums">{formatCents(t.inCents)}</span>
							<span class="text-sm">in tonight</span>
						</p>
						<p class="text-sm opacity-80">{status(t)}</p>
					</div>
					{#if isBank}
						{@render chip(player)}
						{@render ledger(player)}
					{/if}
				</li>
			{/each}
		</ul>

		{#if cashedOut.length > 0}
			<section class="mt-6">
				<h2 class="mb-1 opacity-80">Cashed out tonight</h2>
				<ul class="divide-y divide-base-300 border-t border-base-300">
					{#each cashedOut as player (player.id)}
						{@const t = tonight(player.id)!}
						{@const r = result(t)}
						<li
							class="grid min-h-20 items-center gap-2 py-3 {isBank
								? 'grid-cols-[minmax(0,1fr)_auto]'
								: ''}"
						>
							<div class="min-w-0">
								<p class="font-display text-2xl leading-tight font-bold break-words">
									{player.name}
								</p>
								<p class="text-xl" class:text-primary={r > 0} class:text-error={r < 0}>
									{#if r === 0}
										<span class="text-sm">Even tonight</span>
									{:else}
										<span class="font-display font-bold tabular-nums"
											>{formatCents(Math.abs(r))}</span
										>
										<span class="text-sm">{r > 0 ? 'up' : 'down'} tonight</span>
									{/if}
								</p>
								<p class="text-sm opacity-80">
									{formatCents(t.inCents)} in · cashed out {formatCents(-t.cashOut!.deltaCents)} at
									{when(t.cashOut!.createdAt)}
								</p>
							</div>
							{#if isBank}{@render ledger(player)}{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if notIn.length > 0}
			<section class="mt-6">
				<h2 class="mb-1 opacity-80">Not in tonight</h2>
				<ul class="divide-y divide-base-300 border-t border-base-300">
					{#each notIn as player (player.id)}
						<li
							class="grid min-h-20 items-center gap-2 py-3 {isBank
								? 'grid-cols-[minmax(0,1fr)_auto_auto]'
								: ''}"
						>
							<p class="min-w-0 font-display text-2xl leading-tight font-bold break-words">
								{player.name}
							</p>
							{#if isBank}
								{@render chip(player)}
								{@render ledger(player)}
							{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if data.night.entries.length > 0}
			<section class="mt-6">
				<h2 class="mb-1 opacity-80">Tonight, newest first</h2>
				<ol class="divide-y divide-base-300 border-t border-base-300">
					{#each data.night.entries as entry (entry.id)}
						<li class="grid min-h-10 grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-2">
							<span class="text-sm opacity-75">{when(entry.createdAt)}</span>
							<span class="min-w-0 truncate"
								><b>{names.get(entry.playerId)}</b>
								{entry.kind === 'buyin' ? 'bought in' : 'cashed out'}</span
							>
							<span class="font-display text-xl tabular-nums"
								>{formatCents(Math.abs(entry.deltaCents))}</span
							>
						</li>
					{/each}
				</ol>
			</section>
		{/if}
	{:else}
		<ul class="divide-y divide-base-300">
			{#each data.players as player (player.id)}
				{@const history = data.history[player.id]}
				{@const out = !!tonight(player.id)?.cashOut}
				<!-- A grid so their chart can share the first cell with the name: it then ends where the chip
				     (or the balance) begins, and never hides the newest change. isolate keeps the -z-10
				     chart behind this row's text without dropping under the page. -->
				<li
					class="isolate grid min-h-24 items-center gap-2 py-3 {isBank
						? 'grid-cols-[minmax(0,1fr)_auto_auto]'
						: 'grid-cols-[minmax(0,1fr)_auto]'}"
				>
					{#if history}
						<!-- Their history as a backdrop, reaching into the row's padding (-my-3) so it uses the
						     row's full height. It's also a button: tapping it (or the name on top, which lets
						     taps through) opens the chart large enough to drag across. -->
						<button
							class="relative -z-10 col-start-1 row-start-1 -my-3 cursor-pointer self-stretch outline-none focus-visible:outline-2 focus-visible:outline-base-content active:bg-base-200"
							aria-label="Show {player.name}'s chart"
							onclick={() => sheets?.open('chart', player)}
						>
							<NightChart
								background
								name={player.name}
								entries={history}
								balanceCents={player.balanceCents}
							/>
						</button>
					{/if}
					{#if isBank}
						<!-- pr-12 keeps the name clear of the chart's axis labels, which sit at the cell's right. -->
						<div
							class="col-start-1 row-start-1 min-w-0"
							class:pr-12={history}
							class:halo={history}
							class:pointer-events-none={history}
						>
							<p class="line-clamp-2 font-display text-2xl leading-tight font-bold break-words">
								{player.name}
							</p>
							<p class="text-2xl">{@render balance(player.balanceCents, 'start')}</p>
							{@render pill(player.id)}
						</div>
						<!-- shortcut: no rejoin after cash-out; allow a second buy-in/cash-out pair if players ask -->
						{#if out}<span></span>{:else}{@render chip(player)}{/if}
						{@render ledger(player)}
					{:else}
						<div
							class="col-start-1 row-start-1 min-w-0"
							class:pr-12={history}
							class:halo={history}
							class:pointer-events-none={history}
						>
							<p class="font-display text-2xl leading-tight font-bold break-words">
								{player.name}
							</p>
							{@render pill(player.id)}
						</div>
						<p class="text-3xl">{@render balance(player.balanceCents, 'end')}</p>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}

	{#if isBank}
		<form method="POST" action="?/addPlayer" use:enhance class="mt-6 flex items-end gap-2">
			<label class="grid min-w-0 flex-1 gap-1">
				<span class="text-sm">New player</span>
				<input
					name="name"
					required
					maxlength="40"
					placeholder="Name"
					autocomplete="off"
					autocapitalize="words"
					enterkeyhint="done"
					class="input w-full text-base"
				/>
			</label>
			<button class="btn btn-primary">Add player</button>
		</form>
	{/if}
</div>

{#if isBank}
	<PlayerSheets bind:this={sheets} {data} {amount} />

	<!-- Pinned to the bottom, where a thumb rests. Tap the amount to type one; −/+ step by $5. -->
	<div
		class="safe-x safe-bottom fixed inset-x-0 bottom-0 z-10 border-t border-base-300 bg-base-200 pt-3"
	>
		<div class="mx-auto flex max-w-xl items-center gap-3">
			<button
				class="btn btn-circle size-14 border-base-300 bg-base-100 text-2xl"
				aria-label="Lower the buy-in by $5"
				disabled={!amount.valid || amount.cents! <= STEP_CENTS}
				onclick={() => amount.step(-1, data.group.defaultBuyinCents)}>−</button
			>
			<button
				class="flex min-h-14 flex-1 flex-col items-center justify-center rounded-box active:bg-base-300"
				onclick={() => sheets?.openAmount()}
				aria-label="Buy-in amount {amount.valid
					? formatCents(amount.cents!)
					: 'not set'}. Tap to change."
			>
				<span class="text-sm">Buy-in</span>
				<span class="font-display text-3xl leading-none font-extrabold tabular-nums">
					{amount.valid ? formatCents(amount.cents!) : 'Set amount'}
				</span>
			</button>
			<button
				class="btn btn-circle size-14 border-base-300 bg-base-100 text-2xl"
				aria-label="Raise the buy-in by $5"
				onclick={() => amount.step(1, data.group.defaultBuyinCents)}>+</button
			>
		</div>
	</div>
{/if}

{#if pending?.kind === 'groupMenu'}
	<ActionSheet
		title={data.group.name}
		subtitle="Group settings"
		onclose={() => (pending = null)}
		options={[
			{ label: 'Rename group', onselect: () => (pending = { kind: 'rename' }) },
			{ label: 'Delete group', tone: 'danger', onselect: () => (pending = { kind: 'deleteGroup' }) }
		]}
	/>
{:else if pending?.kind === 'rename'}
	<ConfirmDialog
		title="Rename {data.group.name}"
		action="?/rename"
		confirmLabel="Rename"
		position="top"
		onclose={() => (pending = null)}
	>
		<label class="grid gap-1">
			<span>Group name</span>
			<input
				name="name"
				value={data.group.name}
				required
				maxlength="40"
				autocomplete="off"
				autocapitalize="words"
				enterkeyhint="go"
				class="input w-full text-base"
			/>
		</label>
	</ConfirmDialog>
{:else if pending?.kind === 'deleteGroup'}
	<ConfirmDialog
		title="Delete {data.group.name}?"
		action="?/deleteGroup"
		confirmLabel="Delete group"
		danger
		onclose={() => (pending = null)}
	>
		<p class="text-lg">
			It disappears for everyone. You can restore it, with every player and balance, from "Deleted
			groups" on the home page.
		</p>
	</ConfirmDialog>
{/if}
