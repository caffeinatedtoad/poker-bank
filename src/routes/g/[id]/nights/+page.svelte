<script lang="ts">
	import { formatCents } from '#lib/money.ts';
	import { day, signedCents, timeRange } from '#lib/history.ts';
	import type { PageProps } from './$types';

	// Every saved night, newest first, each expanding to the players' results. Read-only.
	let { data }: PageProps = $props();

	const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
	const short = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
	const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

	let first = $derived(data.nights.at(-1));
	let pot = $derived(data.nights.reduce((sum, n) => sum + n.potCents, 0));
	let biggest = $derived(
		data.nights.reduce((best, n) => (n.potCents > best.potCents ? n : best), data.nights[0])
	);
	// Who ended up most often: nights with a positive result, out of the nights they played.
	let mostUp = $derived.by(() => {
		const tally = new Map<number, { name: string; up: number; played: number }>();
		for (const night of data.nights) {
			for (const p of night.players) {
				const t = tally.get(p.playerId) ?? { name: p.name, up: 0, played: 0 };
				t.played += 1;
				if (p.resultCents > 0) t.up += 1;
				tally.set(p.playerId, t);
			}
		}
		return [...tally.values()].reduce<{ name: string; up: number; played: number } | null>(
			(best, t) => (t.up > (best?.up ?? 0) ? t : best),
			null
		);
	});
</script>

<svelte:head><title>Nights, {data.group.name}, Poker Tracker</title></svelte:head>

<a href="/g/{data.group.id}" class="link text-sm">← {data.group.name}</a>
<h1 class="mt-2 font-display text-4xl leading-none font-extrabold">Nights</h1>

{#if !first}
	<p class="mt-4 text-lg">No nights saved yet. They show up here once the bank ends one.</p>
{:else}
	<p class="mt-2 text-sm opacity-80">
		{plural(data.nights.length, 'night')} since {short(first.startedAt)} · {formatCents(pot)} bought in
	</p>

	<section class="mt-4 grid grid-cols-2 gap-2">
		<div class="rounded-box border border-base-300 bg-base-200 px-3 py-2.5">
			<span class="block text-xs">Biggest night</span>
			<span class="block font-display text-3xl leading-tight font-extrabold tabular-nums"
				>{formatCents(biggest.potCents)} pot</span
			>
			<span class="block text-xs opacity-80"
				>Night {biggest.number} · {short(biggest.startedAt)}</span
			>
		</div>
		<div class="rounded-box border border-base-300 bg-base-200 px-3 py-2.5">
			<span class="block text-xs">Most nights up</span>
			{#if mostUp}
				<span class="block font-display text-3xl leading-tight font-extrabold break-words"
					>{mostUp.name}, {mostUp.up} of {mostUp.played}</span
				>
				<span class="block text-xs opacity-80">nights played</span>
			{:else}
				<span class="block font-display text-3xl leading-tight font-extrabold">Nobody yet</span>
			{/if}
		</div>
	</section>

	<!-- <details> is the browser's own expand/collapse, keyboard and screen reader support included. -->
	<ol class="mt-4 flex flex-col gap-2">
		{#each data.nights as night, i (night.id)}
			<li>
				<details
					open={i === 0}
					class="group overflow-hidden rounded-box border border-base-300 open:bg-base-200"
				>
					<summary
						class="grid min-h-16 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3.5 py-2.5 group-open:bg-neutral group-open:text-neutral-content [&::-webkit-details-marker]:hidden"
					>
						<span>
							<span class="block font-display text-2xl leading-none font-bold"
								>Night {night.number} · {day(night.startedAt)}</span
							>
							<span class="block text-sm opacity-85">
								{timeRange(night.startedAt, night.endedAt)} · {plural(
									night.players.length,
									'player'
								)} · {plural(night.buyIns, 'buy-in')}
							</span>
						</span>
						<span class="font-display text-2xl font-bold tabular-nums"
							>{formatCents(night.potCents)}</span
						>
					</summary>
					<!-- Buy-ins and results only: what anyone counted back is never shown. -->
					<ul class="px-3.5 pt-1 pb-2">
						{#each night.players as p (p.playerId)}
							<li
								class="grid min-h-9 grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-3 border-b border-base-300 pt-2 last:border-b-0"
							>
								<span class="min-w-0 font-bold break-words">{p.name}</span>
								<span class="text-sm opacity-80">
									{p.leftAt
										? `${formatCents(p.inCents)} · left ${time(p.leftAt)}`
										: `${plural(p.buyIns, 'buy-in')} · ${formatCents(p.inCents)}`}
								</span>
								<span
									class="min-w-14 text-right font-display text-xl tabular-nums"
									class:text-primary={p.resultCents > 0}
									class:text-error={p.resultCents < 0}
									>{p.resultCents === 0 ? '$0' : signedCents(p.resultCents)}</span
								>
							</li>
						{/each}
					</ul>
				</details>
			</li>
		{/each}
	</ol>
{/if}
