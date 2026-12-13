// Static Astro markup uses the same coss variants as the React controls.
import { toolbarClass } from './coss/toolbar';
import { dialogClass } from './coss/dialog';
import { sheetClass } from './coss/sheet';
import { emptyClass } from './coss/empty';
import { alertVariants } from './coss/alert';
import { cardClass } from './coss/card';
import { buttonVariants } from './coss/button';
import { badgeVariants } from './coss/badge';
import { cn } from './coss/utils';

export const ui = {
  card: cardClass,
  panel: cn(cardClass, 'block'),
  toolbar: toolbarClass,
  empty: emptyClass,
  notice: cn(alertVariants(), 'fixed bg-popover shadow-lg text-popover-foreground'),
  // Native dialogs already manage display, positioning, focus and the top layer.
  dialog: cn(dialogClass, 'fixed max-w-none [--nested-dialogs:0] [&:not([open])]:hidden'),
  sheet: cn(sheetClass, 'fixed [&:not([open])]:hidden'),
  primary: buttonVariants(),
  action: buttonVariants({ variant: 'outline' }),
  quiet: buttonVariants({ variant: 'ghost' }),
  icon: buttonVariants({ variant: 'ghost', size: 'icon' }),
  compact: buttonVariants({ variant: 'outline', size: 'sm' }),
  chip: cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'aria-[current]:border-primary/40 aria-[current]:bg-accent aria-[current]:text-accent-foreground'),
  tag: badgeVariants({ variant: 'secondary' }),
  status: badgeVariants({ variant: 'info', size: 'lg' }),
};
