<script lang="ts">
	import { refreshAll } from '$app/navigation';
	import { page } from '$app/state';
	import { describeBalance, formatCents } from '#lib/money.ts';
	import { day, niceCeil, resultSeries } from '#lib/history.ts';
	import NightChart from '../NightChart.svelte';
	import PlayerSheets from '../PlayerSheets.svelte';
	import { BuyInAmount, STEP_CENTS } from '../amount.svelte.ts';
	import type { PageProps } from './$types';

	// Tonight on a TV or desktop: what's on the table, each player's night and tonight's history.
	// Read-only for everyone but the bank, who gets the same chip, Ledger and End night as the group page.
	let { data }: PageProps = $props();
	let isBank = $derived(data.user === data.group.bankEmail);

	// svelte-ignore state_referenced_locally
	const amount = new BuyInAmount(data.group.defaultBuyinCents);
	let sheets = $state<ReturnType<typeof PlayerSheets>>();

	const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
	let names = $derived(new Map(data.players.map((p) => [p.id, p.name])));

	// One card per player in tonight, still in first and cashed out last (sort is stable, so each
	// part stays in name order). Their chart's balance is tonight's: buy-ins minus any cash-out.
	let cards = $derived(
		data.players
			.flatMap((p) => {
				const t = data.night.players[p.id];
				return t ? [{ ...p, ...t, nightCents: t.inCents + (t.cashOut?.deltaCents ?? 0) }] : [];
			})
			.sort((a, b) => Number(!!a.cashOut) - Number(!!b.cashOut))
	);
	let cashedOut = $derived(cards.filter((c) => c.cashOut));
	// One scale for every card, so a taller swing really is a bigger swing.
	let results = $derived(
		cards.flatMap((c) => resultSeries(c.entries, c.nightCents).map((p) => p.resultCents))
	);
	let range = $derived({
		hi: niceCeil(Math.max(0, ...results)),
		lo: niceCeil(Math.max(0, ...results.map((r) => -r)))
	});

	let buyIns = $derived(data.night.entries.filter((e) => e.kind === 'buyin'));
	// Recomputed on every 5-second refresh, since that replaces `data`.
	let playingFor = $derived.by(() => {
		const minutes = Math.max(0, Math.floor((Date.now() - data.night.startedAt.getTime()) / 60000));
		return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
	});

	function status(card: (typeof cards)[number]) {
		if (card.cashOut)
			return `Cashed out ${formatCents(-card.cashOut.deltaCents)} at ${time(card.cashOut.createdAt)}`;
		const n = card.entries.length;
		const last = time(card.entries[0].createdAt);
		return n === 1 ? `1 buy-in · ${last}` : `${n} buy-ins · last ${last}`;
	}

	// Size everything from the screen width, so a laptop and a TV show the same layout: 16px at 1920px.
	$effect(() => {
		document.documentElement.style.fontSize = 'calc(100vw / 120)';
		return () => document.documentElement.style.removeProperty('font-size');
	});

	// Re-run load() every 5s while visible, like the group page.
	$effect(() => {
		const timer = setInterval(() => {
			if (!document.hidden) refreshAll();
		}, 5000);
		return () => clearInterval(timer);
	});
</script>

<svelte:head><title>{data.group.name}, TV view, Poker Tracker</title></svelte:head>

{#snippet icon(kind: 'buyin' | 'cashout')}
	{#if kind === 'buyin'}
		<!-- A small poker chip, like the buy-in button. -->
		<svg viewBox="0 0 30 30" class="size-[1.625rem]" aria-hidden="true">
			<circle cx="15" cy="15" r="14" class="fill-secondary" />
			<circle
				cx="15"
				cy="15"
				r="9"
				fill="none"
				class="stroke-secondary-content"
				stroke-width="2"
				stroke-dasharray="3 3"
			/>
		</svg>
	{:else}
		<!-- A small banknote, like the Ledger button. -->
		<svg viewBox="0 0 34 22" class="w-[1.875rem]" aria-hidden="true">
			<rect
				x="1"
				y="1"
				width="32"
				height="20"
				rx="2"
				class="fill-primary stroke-primary-content"
				stroke-width="2"
			/>
			<text
				x="17"
				y="16"
				text-anchor="middle"
				font-size="13"
				font-weight="700"
				class="fill-primary-content">$</text
			>
		</svg>
	{/if}
{/snippet}

<div class="flex h-dvh flex-col gap-8 overflow-hidden px-16 py-14 tabular-nums">
	<header class="flex items-end justify-between gap-12">
		<div class="min-w-0">
			<p class="mb-1.5 text-2xl">
				Night {data.night.number} in progress · {day(data.night.startedAt)}
			</p>
			<h1 class="truncate font-display text-[5.5rem] leading-[0.9] font-extrabold">
				{data.group.name}
			</h1>
		</div>
		<div class="flex shrink-0 items-center gap-4 text-xl">
			{#if isBank}
				<button
					class="btn btn-circle size-14 border-base-300 bg-base-200 text-2xl"
					aria-label="Lower the buy-in by $5"
					disabled={!amount.valid || amount.cents! <= STEP_CENTS}
					onclick={() => amount.step(-1, data.group.defaultBuyinCents)}>−</button
				>
				<button
					class="flex min-w-24 flex-col items-center rounded-box px-2 py-1 hover:bg-base-200"
					onclick={() => sheets?.openAmount()}
					aria-label="Buy-in amount {amount.valid
						? formatCents(amount.cents!)
						: 'not set'}. Click to change."
				>
					<span class="text-base">Buy-in</span>
					<span class="font-display text-4xl leading-none font-extrabold">
						{amount.valid ? formatCents(amount.cents!) : 'Set'}
					</span>
				</button>
				<button
					class="btn btn-circle size-14 border-base-300 bg-base-200 text-2xl"
					aria-label="Raise the buy-in by $5"
					onclick={() => amount.step(1, data.group.defaultBuyinCents)}>+</button
				>
			{:else}
				<span class="opacity-75">Bank: {data.group.bankEmail}</span>
			{/if}
			<a href="/g/{data.group.id}" class="ml-4 link">Group page</a>
			{#if isBank}
				<button
					class="btn h-14 border-2 border-base-content btn-outline px-6 text-xl"
					onclick={() => sheets?.endNight()}>End night</button
				>
			{/if}
		</div>
	</header>

	{#if page.form?.error}
		<p role="alert" class="rounded-box bg-error px-6 py-3 text-2xl text-error-content">
			{page.form.error}
		</p>
	{/if}

	<section class="grid grid-cols-[1.4fr_1fr_1fr] gap-6">
		<div class="flex flex-col gap-1.5 rounded-box bg-base-content px-7 py-5.5 text-base-100">
			<span class="text-2xl font-semibold">On the table</span>
			<span class="font-display text-[5.5rem] leading-[0.9] font-extrabold"
				>{formatCents(data.night.onTableCents)}</span
			>
			<span class="text-lg">
				{cards.length - cashedOut.length}
				{cards.length - cashedOut.length === 1 ? 'player' : 'players'} still in · {[
					`${formatCents(data.night.boughtInCents)} bought in`,
					...cashedOut.map((c) => `${c.name} cashed out ${formatCents(-c.cashOut!.deltaCents)}`)
				].join(', ')}
			</span>
		</div>
		<div class="flex flex-col gap-1.5 rounded-box border border-base-300 bg-base-200 px-7 py-5.5">
			<span class="text-2xl opacity-75">Buy-ins tonight</span>
			<span class="font-display text-7xl leading-[0.95] font-extrabold">{buyIns.length}</span>
			{#if buyIns.length > 0}
				<span class="text-lg opacity-75">last one at {time(buyIns[0].createdAt)}</span>
			{/if}
		</div>
		<div class="flex flex-col gap-1.5 rounded-box border border-base-300 bg-base-200 px-7 py-5.5">
			<span class="text-2xl opacity-75">Playing for</span>
			<span class="font-display text-7xl leading-[0.95] font-extrabold">{playingFor}</span>
			<span class="text-lg opacity-75">since {time(data.night.startedAt)}</span>
		</div>
	</section>

	<main class="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_31.25rem] gap-12">
		{#if cards.length === 0}
			<p class="text-3xl">Nobody has bought in yet.</p>
		{:else}
			<!-- shortcut: two columns of cards; past ~10 players they get too short, so add a third column then. -->
			<ul class="grid min-h-0 auto-rows-[minmax(0,1fr)] grid-cols-2 gap-x-6 gap-y-5">
				{#each cards as card (card.id)}
					{@const r = -card.nightCents}
					<li
						class="grid min-h-0 overflow-hidden rounded-box border border-base-300 bg-base-200 {isBank
							? 'grid-cols-[minmax(0,1fr)_auto_7.5rem]'
							: 'grid-cols-[minmax(0,1fr)_auto]'}"
						class:opacity-70={card.cashOut}
					>
						<!-- Name and status sit above the chart, never on it, so the axis can't run through them. -->
						<div class="flex min-w-0 flex-col">
							<div class="px-5.5 pt-4">
								<p class="truncate font-display text-[3.25rem] leading-none font-extrabold">
									{card.name}
								</p>
								<p class="truncate text-xl opacity-80">{status(card)}</p>
							</div>
							<div class="relative min-h-0 flex-1">
								<!-- Neutral while they're still in: buy-ins aren't a result until they cash out. -->
								<NightChart
									background
									recede={false}
									neutral={!card.cashOut}
									{range}
									name={card.name}
									entries={card.entries}
									balanceCents={card.nightCents}
								/>
							</div>
						</div>
						<div class="flex flex-col items-end justify-center px-5.5 text-right">
							{#if card.cashOut}
								<span
									class="font-display text-[4.75rem] leading-[0.95] font-extrabold"
									class:text-primary={r > 0}
									class:text-error={r < 0}>{formatCents(Math.abs(r))}</span
								>
								<span class="text-[1.375rem]" class:text-primary={r > 0} class:text-error={r < 0}
									>{r > 0 ? 'up tonight' : r < 0 ? 'down tonight' : 'even tonight'}</span
								>
								<span class="mt-1.5 text-lg opacity-80">Saved when the night ends</span>
							{:else}
								<span class="font-display text-[4.75rem] leading-[0.95] font-extrabold"
									>{formatCents(card.inCents)}</span
								>
								<span class="text-[1.375rem]">in tonight</span>
								<span class="mt-1.5 text-lg opacity-80"
									>All-time {describeBalance(card.balanceCents)}</span
								>
							{/if}
						</div>
						{#if isBank}
							<div class="flex flex-col items-center justify-center gap-4 border-l border-base-300">
								{#if card.cashOut}
									<span class="text-center text-lg leading-tight">Cashed<br />out</span>
								{:else}
									<button
										class="chip"
										data-size={amount.label.length > 7
											? 'sm'
											: amount.label.length > 5
												? 'md'
												: undefined}
										disabled={!amount.valid}
										aria-label="Buy in {card.name} for {amount.valid
											? formatCents(amount.cents!)
											: 'an invalid amount'}"
										onclick={() => sheets?.open('buyin', card)}>{amount.label}</button
									>
								{/if}
								<button
									class="bill"
									aria-label="{card.name}'s ledger: {card.cashOut
										? ''
										: 'cash out, '}tonight's buy-ins, set amount, history"
									onclick={() => sheets?.open('menu', card)}>Ledger</button
								>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}

		<section class="flex min-h-0 flex-col border-l border-base-300 pl-10">
			<h2 class="border-b border-base-300 pb-2.5 text-xl opacity-75">Tonight, newest first</h2>
			<!-- More history than fits: it fades out at the bottom instead of ending on a cut-off row. -->
			<ol
				class="mt-4 flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden"
				style="mask-image: linear-gradient(to bottom, #000 82%, transparent); -webkit-mask-image: linear-gradient(to bottom, #000 82%, transparent)"
			>
				{#each data.night.entries as entry (entry.id)}
					<li
						class="grid min-h-[1.875rem] grid-cols-[5.5rem_2.125rem_minmax(0,1fr)_auto] items-center gap-x-3 text-xl"
					>
						<span class="opacity-75">{time(entry.createdAt)}</span>
						{@render icon(entry.kind)}
						<span class="truncate"
							><span class="font-bold">{names.get(entry.playerId)}</span>
							{entry.kind === 'buyin' ? 'bought in' : 'cashed out'}</span
						>
						<span class="font-display text-[1.625rem] font-extrabold"
							>{formatCents(Math.abs(entry.deltaCents))}</span
						>
					</li>
				{:else}
					<li class="text-xl opacity-75">No buy-ins yet.</li>
				{/each}
			</ol>
		</section>
	</main>
</div>

{#if isBank}
	<PlayerSheets bind:this={sheets} {data} {amount} />
{/if}
