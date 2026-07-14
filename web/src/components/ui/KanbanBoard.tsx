import { useState, type ReactNode } from 'react'
import {
  DndContext, DragOverlay, PointerSensor, closestCorners, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragStartEvent,
} from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

/**
 * Generic Kanban board — columns + drag-to-move cards. Intentionally decoupled
 * from any domain type so it can back Delegations now and Tech Debt / findings
 * later (the consolidation seam). Drag changes which COLUMN a card is in; the
 * caller maps that to a status change via `onMove`. Intra-column reorder is not
 * persisted (matches the source feature).
 */
export interface KanbanColumn<C extends string> { id: C; label: string; accent?: string }

export default function KanbanBoard<T extends { id: string }, C extends string>({
  columns, items, columnOf, onMove, renderCard, columnMeta,
}: {
  columns: KanbanColumn<C>[]
  items: T[]
  columnOf: (item: T) => C
  onMove: (id: string, to: C) => void
  renderCard: (item: T) => ReactNode
  columnMeta?: (colId: C, itemsInCol: T[]) => ReactNode
}) {
  const [activeId, setActiveId] = useState<string | null>(null)
  // 5px activation distance so a click still registers as a click, not a drag.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  const byId = new Map(items.map((i) => [i.id, i]))
  const active = activeId ? byId.get(activeId) : null

  // The drop target is either a column id or another card's id → its column.
  const resolveColumn = (overId: string): C | null => {
    if (columns.some((c) => c.id === overId)) return overId as C
    const overItem = byId.get(overId)
    return overItem ? columnOf(overItem) : null
  }

  const onDragEnd = (e: DragEndEvent) => {
    setActiveId(null)
    const { active: a, over } = e
    if (!over) return
    const item = byId.get(String(a.id))
    if (!item) return
    const to = resolveColumn(String(over.id))
    if (to && to !== columnOf(item)) onMove(item.id, to)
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
          const colItems = items.filter((i) => columnOf(i) === col.id)
          return <Column key={col.id} col={col} items={colItems} renderCard={renderCard} meta={columnMeta?.(col.id, colItems)} />
        })}
      </div>
      <DragOverlay>{active ? <div style={{ opacity: 0.9 }}>{renderCard(active)}</div> : null}</DragOverlay>
    </DndContext>
  )
}

function Column<T extends { id: string }, C extends string>({ col, items, renderCard, meta }: { col: KanbanColumn<C>; items: T[]; renderCard: (i: T) => ReactNode; meta?: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: col.id })
  return (
    <div style={{ flex: '0 0 262px', minWidth: 262, display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 8px 8px' }}>
        {col.accent && <span style={{ width: 8, height: 8, borderRadius: 999, background: col.accent }} />}
        <span style={{ fontFamily: 'var(--hh-font-heading)', fontSize: 12, fontWeight: 700, color: 'var(--hh-dark)' }}>{col.label}</span>
        <span className="hh-badge hh-badge-neutral">{items.length}</span>
        <span style={{ flex: 1 }} />
        {meta}
      </div>
      <div
        ref={setNodeRef}
        style={{ background: isOver ? 'var(--hh-frost-50)' : 'var(--surface-2)', border: '1px solid var(--hh-border-light)', borderRadius: 12, padding: 8, minHeight: 120, display: 'flex', flexDirection: 'column', gap: 8 }}
      >
        <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
          {items.map((i) => <SortableCard key={i.id} id={i.id}>{renderCard(i)}</SortableCard>)}
        </SortableContext>
        {items.length === 0 && <div style={{ fontSize: 12, color: 'var(--hh-text-light)', textAlign: 'center', padding: '12px 0' }}>—</div>}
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
