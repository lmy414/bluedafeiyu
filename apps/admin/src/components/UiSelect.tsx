import { useId } from 'react';
import { Choice } from '@dafeiyu/ui/Choice';
import type { Option } from '../lib/models';

type UiSelectProps = {
  label: string;
  choices: Option[];
  name?: string;
  value?: string;
  onChange?: (value: string) => void;
  empty?: string;
  required?: boolean;
};

export function UiSelect({ label, name, value, onChange, choices, empty, required }: UiSelectProps) {
  const id = useId();
  const items = [
    ...(empty !== undefined ? [{ value: '', label: empty }] : []),
    ...(value && !choices.some(item => item.id === value) ? [{ value, label: value }] : []),
    ...choices.map(item => ({ value: item.id, label: item.name })),
  ];
  const initial = value || items[0]?.value || '';
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <Choice key={value} id={id} items={items} label={label} name={name} required={required}
      initial={initial} value={onChange ? initial : undefined} onChange={onChange} />
  </div>;
}
