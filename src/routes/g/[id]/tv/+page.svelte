<script lang="ts">
	import { refreshAll } from '$app/navigation';
	import { formatCents } from '#lib/money.ts';
	import { niceCeil, resultSeries, splitNights, type HistoryEntry } from '#lib/history.ts';
	import NightChart from '../NightChart.svelte';
	import type { PageProps } from './$types';

	// The bank's summary for a TV or desktop: totals, each player's night, and the full history. Read-only.
	let { data }: PageProps = $props();

	const HOUR = 60 * 60 * 1000;
	const VERB = { buyin: 'bought in', cashout: 'cashed out', clear: 'cleared', set: 'adjusted' };
	const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
	const day = (d: Date) =>
		d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
	const total = (list: HistoryEntry[], kind: HistoryEntry['kind']) =>
		list.filter((e) => e.kind === kind).reduce((sum, e) => sum + Math.abs(e.deltaCents), 0);

	// Every change in the group, newest first, tagged with whose it is, then split into nights.
	let nights = $derived(
		splitNights(
			data.players
				.flatMap((player) => (data.history[player.id] ?? []).map((e) => ({ ...e, player })))
				.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id)
		)
	);
	let latest = $derived(nights[0] ?? []);
	// "Tonight" only while the latest game is recent; a TV left on all week says "last game" instead.
	let tonight = $derived(
		latest.length > 0 && Date.now() - latest[0].createdAt.getTime() < 12 * HOUR
	);
	let when = $derived(tonight ? 'tonight' : 'last game');
	let owed = $derived(data.players.reduce((sum, p) => sum + p.balanceCents, 0));

	// One card per player, best result first, with their changes from the latest night.
	let cards = $derived(
		data.players
			.map((p) => ({ ...p, night: latest.filter((e) => e.player.id === p.id) }))
			.sort((a, b) => a.balanceCents - b.balanceCents)
	);
	// One scale for every card, so a taller swing really is a bigger swing.
	let results = $derived(
		cards.flatMap((c) => resultSeries(c.night, c.balanceCents).map((p) => p.resultCents))
	);
	let range = $derived({
		hi: niceCeil(Math.max(0, ...results)),
		lo: niceCeil(Math.max(0, ...results.map((r) => -r)))
	});

	function status(night: HistoryEntry[]) {
		const last = night[0];
		if (!last) return `No changes ${when}`;
		const n = night.filter((e) => e.kind === 'buyin').length;
		const done = last.kind === 'cashout' ? 'cashed out' : 'last change';
		return `${n} ${n === 1 ? 'buy-in' : 'buy-ins'} · ${done} ${time(last.createdAt)}`;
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

{#snippet icon(kind: HistoryEntry['kind'])}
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
	{:else if kind === 'cashout'}
		<!-- A small banknote, like the settle button. -->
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
	{:else}
		<svg viewBox="0 0 26 26" class="size-[1.625rem] opacity-75" aria-hidden="true">
			<circle cx="13" cy="13" r="11.5" fill="none" stroke="currentColor" stroke-width="2" />
			<path
				d="M8 13.5l3.5 3.5L18 9.5"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
		</svg>
	{/if}
{/snippet}

<div class="flex h-dvh flex-col gap-8 overflow-hidden px-16 py-14 tabular-nums">
	<header class="flex items-baseline justify-between gap-12">
		<h1 class="min-w-0 truncate font-display text-[5.5rem] leading-[0.9] font-extrabold">
			{data.group.name}
		</h1>
		<p class="shrink-0 text-2xl opacity-75">Bank: {data.group.bankEmail}</p>
	</header>

	<section class="grid grid-cols-[1.4fr_1fr_1fr] gap-6">
		<div class="flex flex-col gap-1.5 rounded-box bg-base-content px-7 py-5.5 text-base-100">
			<span class="text-2xl font-semibold">{owed < 0 ? 'The bank owes' : 'Owed to the bank'}</span>
			<span class="font-display text-[5.5rem] leading-[0.9] font-extrabold"
				>{formatCents(Math.abs(owed))}</span
			>
		</div>
		<div class="flex flex-col gap-1.5 rounded-box border border-base-300 bg-base-200 px-7 py-5.5">
			<span class="text-2xl opacity-75">Bought in {when}</span>
			<span class="font-display text-7xl leading-[0.95] font-extrabold"
				>{formatCents(total(latest, 'buyin'))}</span
			>
		</div>
		<div class="flex flex-col gap-1.5 rounded-box border border-base-300 bg-base-200 px-7 py-5.5">
			<span class="text-2xl opacity-75">Cashed out {when}</span>
			<span class="font-display text-7xl leading-[0.95] font-extrabold"
				>{formatCents(total(latest, 'cashout'))}</span
			>
		</div>
	</section>

	<main class="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_31.25rem] gap-12">
		{#if cards.length === 0}
			<p class="text-3xl">No players yet.</p>
		{:else}
			<!-- shortcut: two columns of cards; past ~10 players they get too short, so add a third column then. -->
			<ul class="grid min-h-0 auto-rows-[minmax(0,1fr)] grid-cols-2 gap-x-6 gap-y-5">
				{#each cards as card (card.id)}
					<li
						class="grid min-h-0 grid-cols-[minmax(0,1fr)_11.875rem] overflow-hidden rounded-box border border-base-300 bg-base-200"
					>
						<!-- Name and status sit above the chart, never on it, so the axis can't run through them. -->
						<div class="flex min-w-0 flex-col">
							<div class="px-5.5 pt-4">
								<p class="truncate font-display text-[3.25rem] leading-none font-extrabold">
									{card.name}
								</p>
								<p class="truncate text-xl opacity-80">{status(card.night)}</p>
							</div>
							<div class="relative min-h-0 flex-1">
								<NightChart
									background
									recede={false}
									{range}
									name={card.name}
									entries={card.night}
									balanceCents={card.balanceCents}
								/>
							</div>
						</div>
						<div
							class="flex flex-col items-end justify-center border-l border-base-300 px-5.5"
							class:text-primary={card.balanceCents < 0}
							class:text-error={card.balanceCents > 0}
						>
							<span class="font-display text-[4.75rem] leading-[0.95] font-extrabold"
								>{formatCents(Math.abs(card.balanceCents))}</span
							>
							<span class="text-[1.375rem]"
								>{card.balanceCents < 0
									? 'in the green'
									: card.balanceCents > 0
										? 'in the red'
										: 'even'}</span
							>
						</div>
					</li>
				{/each}
			</ul>
		{/if}

		<section class="flex min-h-0 flex-col border-l border-base-300 pl-10">
			<h2 class="border-b border-base-300 pb-2.5 text-xl opacity-75">History, newest first</h2>
			<!-- More history than fits: it fades out at the bottom instead of ending on a cut-off row. -->
			<div
				class="min-h-0 flex-1 overflow-hidden"
				style="mask-image: linear-gradient(to bottom, #000 82%, transparent); -webkit-mask-image: linear-gradient(to bottom, #000 82%, transparent)"
			>
				{#each nights as night, i (night[night.length - 1].id)}
					{@const started = night[night.length - 1].createdAt}
					<h3 class="mt-4 mb-2 flex items-baseline justify-between gap-4 text-[1.375rem] font-bold">
						<span>{i === 0 && tonight ? `Tonight · ${day(started)}` : day(started)}</span>
						<span class="text-lg font-normal opacity-75"
							>{night.length} changes · {formatCents(total(night, 'buyin'))} bought in</span
						>
					</h3>
					<ol class="flex flex-col gap-1.5">
						{#each night as entry (entry.id)}
							<li
								class="grid min-h-[1.875rem] grid-cols-[5.5rem_2.125rem_minmax(0,1fr)_auto] items-center gap-x-3 text-xl"
							>
								<span class="opacity-75">{time(entry.createdAt)}</span>
								{@render icon(entry.kind)}
								<span class="truncate"
									><span class="font-bold">{entry.player.name}</span> {VERB[entry.kind]}</span
								>
								<span class="font-display text-[1.625rem] font-extrabold"
									>{formatCents(Math.abs(entry.deltaCents))}</span
								>
							</li>
						{/each}
					</ol>
				{:else}
					<p class="mt-4 text-xl opacity-75">No changes yet.</p>
				{/each}
			</div>
		</section>
	</main>
</div>
