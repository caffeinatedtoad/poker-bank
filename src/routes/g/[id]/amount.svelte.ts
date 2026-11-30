import { formatCents, parseCents, toInputValue } from '#lib/money.ts';

/**
 * The buy-in amount each chip tap adds. A class with $state fields is reactive state you can pass
 * around, like a pointer to a struct: the page's −/+ stepper, its chips and the dialogs in
 * PlayerSheets.svelte all read and change the same value. The bank can change it for tonight.
 */
export class BuyInAmount {
	/** As typed, e.g. "20" or "12.50". */
	text = $state('');
	cents = $derived(parseCents(this.text));
	valid = $derived(this.cents !== null && this.cents > 0);
	/** What the chip shows: "+$20", or "?" while the amount is invalid. */
	label = $derived(this.valid ? `+${formatCents(this.cents!)}` : '?');

	constructor(cents: number) {
		this.text = toInputValue(cents);
	}

	/** The −/+ buttons change the amount by $5 without opening the keyboard. */
	step(direction: 1 | -1, fallbackCents: number) {
		const next = (this.valid ? this.cents! : fallbackCents) + direction * STEP_CENTS;
		if (next > 0) this.text = toInputValue(next);
	}
}

export const STEP_CENTS = 500;
