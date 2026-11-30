import * as React from "react";
import * as AvatarPrimitive from "@radix-ui/react-avatar";

import { cn } from "@/lib/utils";
import { thumb } from "@/lib/img";

const Avatar = React.forwardRef<
  React.ElementRef<typeof AvatarPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof AvatarPrimitive.Root>
>(({ className, ...props }, ref) => (
  <AvatarPrimitive.Root
    ref={ref}
    className={cn("relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full", className)}
    {...props}
  />
));
Avatar.displayName = AvatarPrimitive.Root.displayName;

/**
 * Every avatar is a small circle, so it loads a small picture: thumb() sizes it
 * to `sizePx` (CSS px, default 96). Profile photos used to arrive at full size,
 * up to 1 MB each, and on a phone the initial showed until they landed. If the
 * resized copy ever fails, it falls back to the original once.
 */
const AvatarImage = React.forwardRef<
  React.ElementRef<typeof AvatarPrimitive.Image>,
  React.ComponentPropsWithoutRef<typeof AvatarPrimitive.Image> & { sizePx?: number }
>(({ className, onError, src, sizePx = 96, onLoadingStatusChange, ...props }, ref) => {
  const sized = React.useMemo(() => (src ? thumb(src, sizePx) ?? src : src), [src, sizePx]);
  const [useOriginal, setUseOriginal] = React.useState(false);
  React.useEffect(() => setUseOriginal(false), [src]);
  const shown = useOriginal ? src : sized;
  const handleError = (event: React.SyntheticEvent<HTMLImageElement>) => {
    onError?.(event);
    const target = event.currentTarget;
    if (target.dataset.fallbackApplied === 'true') return;
    target.dataset.fallbackApplied = 'true';
    target.src = '/placeholder.svg';
  };

  return (
    <AvatarPrimitive.Image
      ref={ref}
      className={cn("aspect-square h-full w-full object-contain", className)}
      onError={handleError}
      src={shown}
      onLoadingStatusChange={(status) => {
        if (status === 'error' && !useOriginal && sized !== src) setUseOriginal(true);
        onLoadingStatusChange?.(status);
      }}
      {...props}
    />
  );
});
AvatarImage.displayName = AvatarPrimitive.Image.displayName;

const AvatarFallback = React.forwardRef<
  React.ElementRef<typeof AvatarPrimitive.Fallback>,
  React.ComponentPropsWithoutRef<typeof AvatarPrimitive.Fallback>
>(({ className, ...props }, ref) => (
  <AvatarPrimitive.Fallback
    ref={ref}
    className={cn("flex h-full w-full items-center justify-center rounded-full bg-muted", className)}
    {...props}
  />
));
AvatarFallback.displayName = AvatarPrimitive.Fallback.displayName;

export { Avatar, AvatarImage, AvatarFallback };
