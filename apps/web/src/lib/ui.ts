// Shared class strings so every page uses the same controls (radius 8 for controls, 14 for cards).
const press =
  'transition-[color,background-color,border-color,transform] duration-150 ease-out active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100';

export const btnPrimary = `inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-accent px-4 text-sm font-medium text-canvas hover:bg-accent-hover ${press}`;
export const btnSecondary = `inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-line-strong bg-raised px-4 text-sm font-medium text-fg hover:border-fg-2/40 ${press}`;
export const btnDanger = `inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-bad/40 px-4 text-sm font-medium text-bad hover:bg-bad/10 ${press}`;
export const btnQuiet = `inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-sm text-fg-2 hover:bg-raised hover:text-fg ${press}`;
export const linkAccent = 'text-accent transition-colors hover:text-accent-hover';

export const input =
  'h-10 w-full rounded-lg border border-line-strong bg-deep px-3 text-sm text-fg placeholder:text-muted transition-colors focus:border-accent focus:outline-none';
export const label = 'mb-1.5 block text-sm text-fg-2';

export const card = 'rounded-[14px] border border-line bg-surface';
export const pageTitle = 'font-display text-3xl text-fg';
