import { cn } from '@/lib/utils';

/**
 * The credit to The ZAO. It sits at the foot of a page and at the end of the
 * menu, in the normal flow, so it never floats over anything.
 */
export function PoweredByZao({ className }: { className?: string }) {
  return (
    <a
      href="https://thezao.com"
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Powered by The ZAO, opens thezao.com in a new tab"
      className={cn(
        'inline-flex min-h-11 items-center gap-2.5 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <img src="/zao-logo.webp" alt="" width={28} height={28} loading="lazy" className="h-7 w-7 rounded-md" />
      <span>
        Powered by <span className="font-semibold text-foreground">The ZAO</span>
      </span>
    </a>
  );
}

export default PoweredByZao;
