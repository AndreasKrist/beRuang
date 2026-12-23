import React from 'react';
import { usePaginatedQuery } from 'convex/react';
import { makeFunctionReference, type PaginationOptions, type PaginationResult } from 'convex/server';
import { formatMoment, timeAgo } from './adminFormat';

type Entry = { id: string; actorEmail: string; action: string; targetEmail: string | null; summary: string; createdAt: number };
const qActivity = makeFunctionReference<'query', { sessionToken: string; paginationOpts: PaginationOptions }, PaginationResult<Entry>>('adminUsers:listActivity');

const dayOf = (ts: number) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(ts));

export function AdminActivity({ sessionToken }: { sessionToken: string }) {
  const { results, status, loadMore } = usePaginatedQuery(qActivity, { sessionToken }, { initialNumItems: 40 });
  if (status === 'LoadingFirstPage') return <p className="muted-hint" role="status">Loading activity…</p>;
  if (!results.length) return <div className="admin-empty"><p>Nothing yet. Every change made in this console is listed here.</p></div>;
  return (
    <section className="admin-panel" aria-label="Activity">
      <ul className="admin-log admin-log--page">
        {results.map((a, i) => (
          <React.Fragment key={a.id}>
            {dayOf(a.createdAt) !== (i ? dayOf(results[i - 1].createdAt) : '') && <li className="admin-log__day">{dayOf(a.createdAt)}</li>}
            <li>
              <span>{a.summary}{a.targetEmail && !a.summary.includes(a.targetEmail) && <em>{a.targetEmail}</em>}</span>
              <small title={formatMoment(a.createdAt)}>{a.actorEmail}, {timeAgo(a.createdAt)}</small>
            </li>
          </React.Fragment>
        ))}
      </ul>
      {status !== 'Exhausted' && (
        <button type="button" className="btn btn--secondary admin-more" disabled={status === 'LoadingMore'} onClick={() => loadMore(40)}>
          {status === 'LoadingMore' ? 'Loading…' : 'Show older'}
        </button>
      )}
    </section>
  );
}
