import { Check, Trash2, Undo2 } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import { useLanguage, useT } from '../i18n/translations';
import { useWorkspace } from '../store/WorkspaceContext';
import type { EntityKind, ShowToast, TodoItem } from '../types/workspace';
import { clockText } from '../utils/clock';
import { dayKey } from '../utils/dueDates';
import { friendlyError } from '../utils/friendlyError';
import { plainTitle } from '../utils/plainTitle';
import { useResilientMutation, useResilientQuery } from '../utils/useResilientConvex';
import { useUndo } from './ClaudeChanges';
import { ByClaude } from './ClaudeParts';

/* The plan someone made with Claude for today (`convex/dayPlans.ts`). Its tasks are ticked here like anywhere else. */

const qPlan = makeFunctionReference<'query'>('dayPlans:forDay');
const mSetRemoved = makeFunctionReference<'mutation'>('dayPlans:setRemoved');
interface Plan {
  day: string; summary: string; clientName: string; actionId: string; updatedAt: number;
  items: { text: string; taskId?: string; start?: string; end?: string; note?: string }[];
}
interface Props { sessionToken: string; onOpenItem: (kind: EntityKind, id: string, spaceId?: string) => void; onTick: (todo: TodoItem) => void; onToast: ShowToast }

export function DayPlanCard({ sessionToken, onOpenItem, onTick, onToast }: Props) {
  const tr = useT();
  const [lang] = useLanguage();
  const { state } = useWorkspace();
  const day = dayKey();
  const { data: plan, refetch } = useResilientQuery<Plan | null>(qPlan, 'dayPlans:forDay', { sessionToken, day });
  const setRemoved = useResilientMutation(mSetRemoved, 'dayPlans:setRemoved');
  const { take } = useUndo({ sessionToken, onToast, onOpenItem });
  if (!plan) return null;

  const remove = async (removed: boolean) => {
    try {
      await setRemoved({ sessionToken, day, removed });
      await refetch();
      onToast(tr(removed ? 'plan.removed' : 'claude.isBack'), removed ? () => void remove(false) : undefined);
    } catch (err) {
      onToast(friendlyError(err));
    }
  };
  return (
    <section className="home-section day-plan" aria-labelledby="day-plan">
      <header className="home-section__head">
        <h2 className="home-section__title" id="day-plan">{tr('plan.title')}</h2>
        <ByClaude by={{ name: plan.clientName, at: plan.updatedAt }} />
      </header>
      {plan.summary && <p className="day-plan__summary">{plan.summary}</p>}
      <ol className="home-task-list">
        {plan.items.map((step, i) => {
          const todo = step.taskId ? state.todos.find((t) => t.id === step.taskId) : undefined;
          const title = todo && plainTitle(todo.title);
          const about = (
            <>
              <span>{step.start && <time className="day-plan__time">{clockText(step.start, lang)}{step.end && `–${clockText(step.end, lang)}`}</time>}{step.text}</span>
              {title && title !== step.text && <small>{tr('plan.task', { title })}</small>}
              {step.note && <small>{step.note}</small>}
            </>
          );
          return (
            <li key={i} className={`home-task-row ${todo?.done ? 'is-done' : ''}`}>
              {todo ? (
                <button type="button" role="checkbox" aria-checked={todo.done} className={`todo-check ${todo.done ? 'is-checked' : ''}`} aria-label={title} onClick={() => onTick(todo)}>
                  {todo.done && <Check size={14} strokeWidth={3} aria-hidden="true" />}
                </button>
              ) : <span className="day-plan__dot" aria-hidden="true" />}
              {todo
                ? <button type="button" className="home-task-row__text" onClick={() => onOpenItem('todo', todo.id, todo.spaceId)}>{about}</button>
                : <div className="home-task-row__text">{about}</div>}
            </li>
          );
        })}
      </ol>
      <div className="day-plan__actions">
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void take({ id: plan.actionId, tool: 'set_day_plan', targetKind: 'day_plan' }).then(refetch)}>
          <Undo2 size={14} aria-hidden="true" /><span>{tr('common.undo')}</span>
        </button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void remove(true)}>
          <Trash2 size={14} aria-hidden="true" /><span>{tr('plan.remove')}</span>
        </button>
      </div>
    </section>
  );
}
