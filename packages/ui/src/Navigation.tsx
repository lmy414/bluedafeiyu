import { Fragment } from 'react';
import { ChevronDownIcon, ChevronLeftIcon, SearchIcon, ImagesIcon } from 'lucide-react';
import { Button } from './coss/button';
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from './coss/breadcrumb';
import { SegmentedControl, SegmentedControlItem } from './coss/segmented-control';
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from './coss/empty';
import { InputGroup, InputGroupAddon, InputGroupInput } from './coss/input-group';
import { Kbd } from './coss/kbd';
import { Pagination, PaginationContent, PaginationItem } from './coss/pagination';

type Link = { href: string; label: string };

// p-input-group-20. A real search form also works without hydration.
export function SearchBar({ action, label, value, submit }: { action: string; label: string; value: string; submit: string }) {
  return <form action={action} className="top-search" method="get" role="search" aria-label={submit}>
    <InputGroup>
      <InputGroupAddon>
        <Button type="submit" size="icon-xs" variant="ghost" aria-label={submit}><SearchIcon /></Button>
      </InputGroupAddon>
      <InputGroupInput type="search" name="q" placeholder={label} defaultValue={value} aria-label={label} maxLength={100} data-global-search="" nativeInput />
      <InputGroupAddon align="inline-end" className="search-kbd"><Kbd aria-hidden="true">/</Kbd></InputGroupAddon>
    </InputGroup>
  </form>;
}

// p-navigation-1, current item derived from the URL on the server.
export function Sections({ label, links, current, rel }: { label: string; links: Link[]; current: number; rel?: string }) {
  return <SegmentedControl aria-label={label} render={<nav />}>
    {links.map(({ label, href }, i) => <SegmentedControlItem key={href} className="text-muted-foreground"
      render={<a href={href} rel={rel} aria-current={i === current ? 'page' : undefined} />}>{label}</SegmentedControlItem>)}
  </SegmentedControl>;
}

export function Trail({ label, items }: { label: string; items: { href?: string; label: string }[] }) {
  return <Breadcrumb className="inline-crumbs" aria-label={label}>
    <BreadcrumbList>{items.map((item, i) => <Fragment key={i}>
      {i > 0 && <BreadcrumbSeparator />}
      <BreadcrumbItem>{item.href ? <BreadcrumbLink href={item.href}>{item.label}</BreadcrumbLink>
        : <BreadcrumbPage>{item.label}</BreadcrumbPage>}</BreadcrumbItem>
    </Fragment>)}</BreadcrumbList>
  </Breadcrumb>;
}

// p-empty-1. Keep recovery links available even when scripts are disabled.
export function EmptyResults({ message, action }: { message: string; action?: Link & { rel?: string } }) {
  return <Empty>
    <EmptyHeader>
      <EmptyMedia variant="icon"><ImagesIcon /></EmptyMedia>
      <EmptyTitle>{message}</EmptyTitle>
    </EmptyHeader>
    {action && <EmptyContent>
      <Button variant="outline" render={<a href={action.href} rel={action.rel} />}>{action.label}</Button>
    </EmptyContent>}
  </Empty>;
}

// p-pagination-2. The gallery only intercepts unmodified clicks on the next link.
export function MorePages({ previous, next, label }: { previous?: Link; next?: Link; label: string }) {
  return <Pagination aria-label={label} className="batch-pagination" data-work-pagination="">
    <PaginationContent>
      {previous && <PaginationItem><Button variant="outline" render={<a href={previous.href} rel="prev" data-work-previous="" />}>
        <ChevronLeftIcon />{previous.label}</Button></PaginationItem>}
      {next && <PaginationItem><Button variant="outline" render={<a href={next.href} rel="next" data-work-more="" />}>
        {next.label}<ChevronDownIcon /></Button></PaginationItem>}
    </PaginationContent>
  </Pagination>;
}
