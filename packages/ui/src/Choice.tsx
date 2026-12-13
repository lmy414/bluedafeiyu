import { useEffect, useRef, useState } from 'react';
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from './coss/select';

export type ChoiceItem = { value: string; label: string };

export type ChoiceProps = {
  items: ChoiceItem[];
  label: string;
  name?: string;
  id?: string;
  initial?: string;
  value?: string;
  required?: boolean;
  onChange?: (next: string) => void;
  size?: 'sm' | 'default';
};

// p-select-1. Leave form ownership, reset and validation with the calling form.
export function Choice({ items, label, id, name, initial, value, required, onChange, size }: ChoiceProps) {
  const button = useRef<HTMLButtonElement>(null);
  const fallback = initial ?? items[0]?.value ?? '';
  const [local, setLocal] = useState<string>();
  const selection = value ?? local ?? fallback;

  useEffect(() => {
    const form = button.current?.form;
    function reset(event: Event) {
      queueMicrotask(() => {
        if (event.defaultPrevented) return;
        setLocal(undefined);
      });
    }
    form?.addEventListener('reset', reset);
    return () => form?.removeEventListener('reset', reset);
  }, []);

  return <Select name={name} required={required} items={items} value={selection} onValueChange={next => {
    if (next == null) return;
    if (value === undefined) setLocal(next);
    onChange?.(next);
  }}>
    <SelectTrigger ref={button} size={size} id={id} aria-label={label} aria-required={required || undefined} className="w-full min-w-0">
      <SelectValue>{items.find(i => i.value === selection)?.label ?? selection}</SelectValue>
    </SelectTrigger>
    <SelectPopup align="start" alignItemWithTrigger={false}>
      {items.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
    </SelectPopup>
  </Select>;
}

export function ReaderJump(props: Pick<ChoiceProps, 'label' | 'items' | 'initial'>) {
  return <Choice {...props} size="sm" onChange={url => window.location.assign(url)} />;
}
