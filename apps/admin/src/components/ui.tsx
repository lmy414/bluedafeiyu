import { Input } from '@dafeiyu/ui/coss/input';
import { Button } from '@dafeiyu/ui/coss/button';
import { Alert, AlertDescription } from '@dafeiyu/ui/coss/alert';
import { Badge } from '@dafeiyu/ui/coss/badge';
import { Card } from '@dafeiyu/ui/coss/card';
import { Dialog, DialogPopup, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@dafeiyu/ui/coss/dialog';
import { Empty, EmptyTitle } from '@dafeiyu/ui/coss/empty';
import { Kbd } from '@dafeiyu/ui/coss/kbd';
import { Spinner } from '@dafeiyu/ui/coss/spinner';
import { Table as DataTable, TableHeader, TableRow, TableHead, TableBody } from '@dafeiyu/ui/coss/table';
import { Textarea } from '@dafeiyu/ui/coss/textarea';
import { toastManager } from '@dafeiyu/ui/coss/toast';
import { Children, cloneElement, isValidElement, useEffect, useId, useRef } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { Page } from '../lib/models';

export { UiSelect as SelectField } from './UiSelect';

export { ToastProvider } from '@dafeiyu/ui/coss/toast';

function notify(message: string) {
  toastManager.add({ title: message });
}

export function useToast() {
  return notify;
}

export function ErrorText({ message }: { message?: string }) {
  return message ? <Alert variant="error"><AlertDescription>{message}</AlertDescription></Alert> : null;
}

export function Panel({ title, action, children, focus = false }: { title: string; action?: ReactNode; children: ReactNode; focus?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (focus) heading.current?.focus(); }, [focus]);
  return <Card render={<section />} className="panel"><div className="panel-heading"><h2 ref={heading} tabIndex={focus ? -1 : undefined}>{title}</h2>{action}</div>{children}</Card>;
}

export function Status({ value, labels }: { value?: string | boolean; labels?: Record<string, string> }) {
  const key = String(value ?? 'unknown');
  const good = /^(active|published|approved|completed|sent|succeeded|ok|healthy|up|true)$/.test(key);
  const bad = /^(hidden|removed|deleted|failed|rejected|auto_rejected|error|down|unhealthy|unavailable|revoked|false)$/.test(key);
  const text = value === true ? '正常' : value === false ? '异常' : labels?.[key] ?? value ?? '未知';
  return <Badge className="status" variant={good ? 'success' : bad ? 'error' : 'secondary'}>{text}</Badge>;
}

type FieldProps = {
  label: string; name: string; value?: string | number | null; required?: boolean; multiline?: boolean;
  type?: string; min?: number; max?: number; autoComplete?: string; placeholder?: string; hint?: string;
};

export function Field({ label, name, value, multiline, hint, ...props }: FieldProps) {
  const id = useId();
  const common = { id, name, defaultValue: value ?? '', required: props.required, placeholder: props.placeholder, 'aria-describedby': hint ? `${id}-hint` : undefined };
  return <div className={`field${multiline ? ' field-wide' : ''}`}><label htmlFor={id}>{label}</label>
    {hint && <small id={`${id}-hint`}>{hint}</small>}
    {multiline ? <Textarea {...common} rows={3} /> : <Input nativeInput {...common} type={props.type} min={props.min} max={props.max} autoComplete={props.autoComplete} />}
  </div>;
}

export function RecordDetails({ label, value }: { label: string; value: unknown }) {
  if (value == null || (typeof value === 'object' && !Object.keys(value).length)) return null;
  return <details className="record-details"><summary>{label}</summary><pre>{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre></details>;
}

export function readForm(event: FormEvent<HTMLFormElement>): FormData {
  event.preventDefault();
  return new FormData(event.currentTarget);
}

export function fieldValue(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

export function lines(value: string): string[] {
  return [...new Set(value.split(/[\n,，]/).map(part => part.trim()).filter(Boolean))];
}

export function objectValue(form: FormData, key: string, label: string): Record<string, unknown> | null {
  const text = fieldValue(form, key);
  if (!text) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // Show the field name rather than a browser-specific JSON parser message.
  }
  throw new Error(`${label}须为 JSON 对象`);
}

export function jsonText(value: unknown): string {
  return value == null ? '' : JSON.stringify(value, null, 2);
}

export function SearchForm({ label = '搜索', initial = '', onSearch, children }: { label?: string; initial?: string; onSearch: (value: string) => void; children?: ReactNode }) {
  const id = useId();
  return <form role="search" className="filters" aria-label={label} onSubmit={event => onSearch(fieldValue(readForm(event), 'q'))}>
    <div className="field filter-search"><div className="search-label"><label htmlFor={id}>{label}</label><small><Kbd>/</Kbd> 聚焦</small></div><Input nativeInput id={id} name="q" type="search" defaultValue={initial} data-search-target /></div>
    {children}<Button variant="outline" type="submit">搜索</Button>
  </form>;
}

export function Pagination<T>({ page, pageSize, data, onPage }: { page: number; pageSize: number; data?: Page<T>; onPage: (page: number) => void }) {
  const count = data?.total;
  const more = data?.hasMore ?? (count !== undefined ? page * pageSize < count : (data?.items.length ?? 0) >= pageSize);
  return <nav className="pagination" aria-label="分页">
    <Button variant="outline" type="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>上一页</Button>
    <span>第 <b>{page}</b> 页{count !== undefined && <> · 共 <b>{count}</b> 条</>}</span>
    <Button variant="outline" type="button" disabled={!more} onClick={() => onPage(page + 1)}>下一页</Button>
  </nav>;
}

export function Results({ state, empty = '没有符合条件的记录', children }: { state: { loading: boolean; error?: string; rows: unknown[]; reload: () => void }; empty?: string; children: ReactNode }) {
  if (state.loading) return <Empty role="status"><Spinner />正在读取…</Empty>;
  return <>
    {state.error && <div className="feedback"><ErrorText message={state.error} /><Button variant="outline" onClick={state.reload}>重试</Button></div>}
    {state.rows.length ? children : !state.error && <Empty><EmptyTitle>{empty}</EmptyTitle></Empty>}
  </>;
}

export function Table({ label, columns, children }: { label: string; columns: (string | ReactNode)[]; children: ReactNode }) {
  type TableElement = { children?: ReactNode; role?: string };
  const caption = useId();
  const rows = Children.map(children, row => {
    if (!isValidElement<TableElement>(row) || row.type !== 'tr') return row;
    const cells = Children.map(row.props.children, (cell, index) => {
      if (!isValidElement<TableElement>(cell)) return cell;
      if (cell.type === 'th') return cloneElement(cell, { role: 'rowheader' });
      if (cell.type !== 'td') return cell;
      const heading = columns[index];
      return cloneElement(cell, { role: 'cell' }, typeof heading === 'string'
        ? <><span className="compact-cell-label" aria-hidden="true">{heading}</span><div className="cell-value">{cell.props.children}</div></>
        : cell.props.children);
    });
    return cloneElement(row, { role: 'row' }, cells);
  });

  return <DataTable role="table" render={<div className="table-scroll" tabIndex={0} role="region" aria-labelledby={caption} />}>
      <caption className="sr-only" id={caption}>{label}</caption>
      <colgroup>{columns.map((column, index) => <col key={index} className={typeof column === 'string' ? undefined : 'selection-column'} />)}</colgroup>
      <TableHeader role="rowgroup"><TableRow role="row">
        {columns.map((column, index) => <TableHead scope="col" role="columnheader" key={index}>{column}</TableHead>)}
      </TableRow></TableHeader>
      <TableBody role="rowgroup">{rows}</TableBody>
  </DataTable>;
}

export function ConfirmDialog({ title, description, label, onCancel, onConfirm }: {
  title: string; description: string; label: string; onCancel: () => void; onConfirm: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  return <Dialog open onOpenChange={open => { if (!open) onCancel(); }}>
    <DialogPopup initialFocus={cancel} showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button variant="outline" type="button" ref={cancel} onClick={onCancel}>取消</Button>
        <Button variant="destructive" type="button" onClick={() => { onCancel(); onConfirm(); }}>{label}</Button>
      </DialogFooter>
    </DialogPopup>
  </Dialog>;
}
