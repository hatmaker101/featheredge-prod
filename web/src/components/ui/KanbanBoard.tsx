import { useState, type ReactNode } from 'react'
import {
  DndContext, DragOverlay, PointerSensor, closestCorners, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragStartEvent,
} from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

/**
 * Generic Kanban board — columns + drag-to-move/reorder cards. Decoupled from any
 * domain type so it can back Delegations now and Tech Debt / findings later (the
 * consolidation seam). On drop it reports the target column AND that column's full
 * new ordered id list, so the caller can persist both status and order.
 */
export interface KanbanColumn<C extends string> {
  id: C
  label: string
  accent?: string
  /** Special-case column styling (e.g. Magpie's "Waiting on Me" lane). */
  tint?: { bg?: string; border?: string; ink?: string; caption?: string }
}

export default function KanbanBoard<T extends { id: string }, C extends string>({
  columns, items, columnOf, orderOf, onMove, renderCard, columnMeta, renderColumnFooter,
}: {
  columns: KanbanColumn<C>[]
  items: T[]
  columnOf: (item: T) => C
  /** Sort key within a column (e.g. sortOrder). Defaults to input order. */
  orderOf?: (item: T) => number
  /** Fired on drop: (cardId, targetColumn, orderedIdsInTargetColumnAfterMove). */
  onMove: (id: string, to: C, orderedIds: string[]) => void
  renderCard: (item: T) => ReactNode
  columnMeta?: (colId: C, itemsInCol: T[]) => ReactNode
  renderColumnFooter?: (colId: C) => ReactNode
}) {
  const [activeId, setActiveId] = useState<string | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  const byId = new Map(items.map((i) => [i.id, i]))
  const active = activeId ? byId.get(activeId) : null

  const idx = new Map(items.map((it, i) => [it.id, i]))
  const order = (it: T) => (orderOf ? orderOf(it) : (idx.get(it.id) ?? 0))
  const byOrder = (a: T, b: T) => order(a) - order(b)
  const colItemsOf = (c: C) => items.filter((i) => columnOf(i) === c).sort(byOrder)

  const resolveColumn = (overId: string): C | null => {
    if (columns.some((c) => c.id === overId)) return overId as C
    const overItem = byId.get(overId)
    return overItem ? columnOf(overItem) : null
  }

  const onDragEnd = (e: DragEndEvent) => {
    setActiveId(null)
    const { active: a, over } = e
    if (!over) return
    const cardId = String(a.id)
    if (String(over.id) === cardId) return // dropped on itself — no move
    const item = byId.get(cardId)
    if (!item) return
    const to = resolveColumn(String(over.id))
    if (!to) return
    const fromCol = columnOf(item)

    // Target column's ids (sorted) with the dragged card removed, then re-inserted
    // at the drop position (over a card → that card's index; over the column → end).
    const orderedIds = colItemsOf(to).map((i) => i.id).filter((id) => id !== cardId)
    const overId = String(over.id)
    let insertAt = orderedIds.length
    if (!columns.some((c) => c.id === overId)) {
      const at = orderedIds.indexOf(overId)
      if (at >= 0) insertAt = at
    }
    orderedIds.splice(insertAt, 0, cardId)

    // No-op: same column and identical resulting order.
    if (fromCol === to) {
      const before = colItemsOf(to).map((i) => i.id)
      if (before.length === orderedIds.length && before.every((v, i) => v === orderedIds[i])) return
    }
    onMove(cardId, to, orderedIds)
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={(e: DragStartEvent) => setActiveId(String(e.active.id))}
      onDragEnd={onDragEnd}
      onDragCancel={() => setActiveId(null)}
    >
      <div style={{ display: 'flex', gap: 12, overflowX: 'auto', paddingBottom: 8, alignItems: 'flex-start' }}>
        {columns.map((col) => {
          const colItems = colItemsOf(col.id)
          return (
            <Column key={col.id} col={col} items={colItems} renderCard={renderCard} meta={columnMeta?.(col.id, colItems)} footer={renderColumnFooter?.(col.id)} />
          )
        })}
      </div>
      <DragOverlay>{active ? <div style={{ opacity: 0.9 }}>{renderCard(active)}</div> : null}</DragOverlay>
    </DndContext>
  )
}

function Column<T extends { id: string }, C extends string>({ col, items, renderCard, meta, footer }: { col: KanbanColumn<C>; items: T[]; renderCard: (i: T) => ReactNode; meta?: ReactNode; footer?: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: col.id })
  const tint = col.tint
  return (
    <div style={{ flex: '0 0 262px', minWidth: 262, display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 8px 8px' }}>
        {col.accent && <span style={{ width: 8, height: 8, borderRadius: 999, background: col.accent }} />}
        <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 700, color: tint?.ink ?? 'var(--hh-dark)' }}>{col.label}</span>
        <span style={{ flex: 1 }} />
        {meta ?? <span className="hh-badge hh-badge-neutral">{items.length}</span>}
      </div>
      <div
        ref={setNodeRef}
        style={{
          background: isOver ? 'var(--hh-frost-50)' : (tint?.bg ?? 'var(--surface-2)'),
          border: `1px solid ${tint?.border ?? 'var(--hh-border-light)'}`,
          borderTop: `3px solid ${col.accent ?? tint?.border ?? 'var(--hh-border)'}`,
          borderRadius: 12, padding: 8, minHeight: 120, display: 'flex', flexDirection: 'column', gap: 8,
          boxShadow: tint ? '0 4px 16px rgba(95,96,171,.14)' : undefined,
        }}
      >
        {tint?.caption && <div style={{ fontSize: 11, color: tint.ink ?? 'var(--hh-violet-ink)', lineHeight: 1.35, padding: '0 2px 2px' }}>{tint.caption}</div>}
        <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
          {items.map((i) => <SortableCard key={i.id} id={i.id}>{renderCard(i)}</SortableCard>)}
        </SortableContext>
        {items.length === 0 && <div style={{ fontSize: 12, color: 'var(--hh-text-light)', textAlign: 'center', padding: '8px 0' }}>—</div>}
        {footer}
      </div>
    </div>
  )
}

function SortableCard({ id, children }: { id: string; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
    cursor: 'grab',
  }
  return <div ref={setNodeRef} style={style} {...attributes} {...listeners}>{children}</div>
}
