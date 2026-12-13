import { useState } from 'react';
import { ChevronsUpDownIcon, SearchIcon, XIcon } from 'lucide-react';
import { characterQuery } from './query';
import { Badge } from './coss/badge';
import { Button } from './coss/button';
import { Group } from './coss/group';
import { Combobox, ComboboxTrigger, ComboboxInput, ComboboxPopup, ComboboxEmpty, ComboboxList, ComboboxItem } from './coss/combobox';
import { Choice, type ChoiceItem } from './Choice';

export interface FilterProps {
  roles: ChoiceItem[];
  order: string[];
  fields: [string, string][];
  limit: number;
  sorts: ChoiceItem[];
  sort: string;
  labels: { characters: string; sort: string; hint: string; clear: string; apply: string; empty: string; limit: string };
}

// p-group-23 and p-combobox-9. Preserve the selection order for the URL.
export function GalleryFilters({ roles, order, fields, limit, sorts, sort, labels }: FilterProps) {
  const selected = order;
  const [message, setMessage] = useState('');
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(order);
  const first = roles.find(r => r.value === selected[0]);
  const apply = (ids: string[], key = sort) => {
    const params = new URLSearchParams(fields);
    if (key !== 'newest') params.set('sort', key);
    window.location.assign(window.location.pathname + characterQuery(params, ids));
  };
  return <div className="gallery-filters">
    {roles.length > 0 && <Group>
      <Combobox<string, true> multiple autoHighlight items={roles.map(r => r.value)} value={draft}
        itemToStringLabel={id => roles.find(r => r.value === id)?.label ?? id}
        open={open} onOpenChange={next => { setOpen(next); setDraft(selected); setMessage(''); }}
        onValueChange={ids => {
          if (ids.length > limit) { setMessage(labels.limit); return; }
          setMessage('');
          setDraft(ids);
        }}>
        <ComboboxTrigger render={<Button variant="outline" />} aria-label={labels.characters}>
          <span className="max-w-28 truncate">{first?.label || labels.characters}</span>
          {selected.length > 1 && <Badge variant="secondary">+{selected.length - 1}</Badge>}
          <ChevronsUpDownIcon />
        </ComboboxTrigger>
        <ComboboxPopup align="end" aria-label={labels.characters} className="w-72 max-w-[90vw]">
          <div className="border-b p-2">
            <ComboboxInput aria-label={labels.characters} placeholder={labels.characters} showTrigger={false} startAddon={<SearchIcon />} />
            <p className="mt-2 text-xs text-muted-foreground">{labels.hint}</p>
          </div>
          <ComboboxEmpty>{labels.empty}</ComboboxEmpty>
          <ComboboxList>{(id: string) => <ComboboxItem key={id} value={id}>
            {roles.find(r => r.value === id)?.label ?? id}
          </ComboboxItem>}</ComboboxList>
          {message && <p role="alert" className="p-2 text-sm text-destructive-foreground">{message}</p>}
          <div className="flex items-center justify-end gap-2 border-t p-2">
            <span className="mr-auto text-sm text-muted-foreground tabular-nums">{draft.length} / {limit}</span>
            <Button variant="ghost" size="sm" onClick={() => { setDraft([]); setMessage(''); }}>{labels.clear}</Button>
            <Button size="sm" onClick={() => { setOpen(false); apply(draft); }}>{labels.apply}</Button>
          </div>
        </ComboboxPopup>
      </Combobox>
      {selected.length > 0 && <Button size="icon" variant="outline" aria-label={labels.clear} onClick={() => apply([])}><XIcon /></Button>}
    </Group>}
    <Choice items={sorts} label={labels.sort} value={sort} onChange={key => apply(selected, key)} />
  </div>;
}
