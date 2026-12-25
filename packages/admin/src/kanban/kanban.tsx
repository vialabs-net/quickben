"use client";

import {
  DndContext,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { useAdminI18n } from "../i18n/context";
import { cn } from "../ui/cn";

import type { AdminMessageKey } from "../i18n/translator";
import type { CollisionDetection, UniqueIdentifier } from "@dnd-kit/core";
import type { ReactNode } from "react";

export interface KanbanDestination<Id extends string = string> {
  id: Id;
  title: string;
}

export interface KanbanColumn<Item, Id extends string = string> extends KanbanDestination<Id> {
  items: readonly Item[];
  /** A line under the title, e.g. when a card gets here. */
  description?: string;
  /** Total across all pages. Defaults to the length of items. */
  total?: number;
}

export interface KanbanMove<Item, Id extends string = string> {
  item: Item;
  from: Id;
  to: Id;
}

export interface KanbanProps<Item, Id extends string = string> {
  label: string;
  columns: readonly KanbanColumn<Item, Id>[];
  /** Stable and unique across columns. */
  getItemId: (item: Item) => string;
  getItemLabel: (item: Item) => string;
  renderCard?: (item: Item, column: KanbanColumn<Item, Id>) => ReactNode;
  /** Controls in the corner of a card, instead of its move menu. */
  renderCardAction?: (item: Item, column: KanbanColumn<Item, Id>) => ReactNode;
  renderColumnIcon?: (column: KanbanColumn<Item, Id>) => ReactNode;
  renderColumnAction?: (column: KanbanColumn<Item, Id>) => ReactNode;
  renderColumnFooter?: (column: KanbanColumn<Item, Id>) => ReactNode;
  /** Include hidden columns here to offer them in the move menu. */
  destinations?: readonly KanbanDestination<Id>[];
  canMove?: (move: KanbanMove<Item, Id>) => boolean;
  onMove?: (move: KanbanMove<Item, Id>) => void;
  onOpen?: (item: Item) => void;
  variant?: "cards" | "dividers";
  empty?: ReactNode | ((column: KanbanColumn<Item, Id>) => ReactNode);
  className?: string;
}

function Lane({
  id,
  title,
  children,
  disabled,
}: Readonly<{ id: string; title: string; children: ReactNode; disabled: boolean }>) {
  const { isOver, setNodeRef } = useDroppable({ id, disabled });
  return (
    <section ref={setNodeRef} aria-label={title} data-over={isOver} className="qb-kanban-lane">
      {children}
    </section>
  );
}

function Tile<Id extends string>({
  id,
  label,
  choices,
  open,
  move,
  action: ownAction,
  children,
}: Readonly<{
  id: string;
  label: string;
  choices: readonly KanbanDestination<Id>[];
  open?: () => void;
  move: (to: Id, control: HTMLSelectElement) => void;
  action?: ReactNode;
  children: ReactNode;
}>) {
  const { t } = useAdminI18n();
  const movable = choices.length > 0;
  const { setNodeRef, listeners, transform, isDragging } = useDraggable({ id, disabled: !movable });
  const action = t("kanban.move", { item: label });
  return (
    <article
      ref={setNodeRef}
      className="qb-kanban-card"
      aria-label={label}
      data-item-id={id}
      data-dragging={isDragging}
      data-movable={movable}
      style={
        transform
          ? { transform: `translate3d(${String(transform.x)}px,${String(transform.y)}px,0)` }
          : undefined
      }
    >
      {open ? (
        <button
          type="button"
          className="qb-kanban-body"
          aria-label={t("kanban.open", { item: label })}
          onClick={open}
          {...listeners}
        >
          {children}
        </button>
      ) : (
        <div className="qb-kanban-body" {...listeners}>
          {children}
        </div>
      )}
      {ownAction !== undefined && <div className="qb-kanban-action">{ownAction}</div>}
      {movable && ownAction === undefined && (
        <label className="qb-kanban-move" title={action}>
          <span aria-hidden="true">•••</span>
          <select
            aria-label={action}
            value=""
            onChange={(event) => {
              const choice = choices.find((option) => option.id === event.currentTarget.value);
              if (choice) move(choice.id, event.currentTarget);
            }}
          >
            <option value="" disabled>
              {action}
            </option>
            {choices.map((option) => (
              <option key={option.id} value={option.id}>
                {option.title}
              </option>
            ))}
          </select>
        </label>
      )}
    </article>
  );
}

export function Kanban<Item, Id extends string = string>({
  label,
  columns,
  getItemId,
  getItemLabel,
  renderCard,
  renderCardAction,
  renderColumnIcon,
  renderColumnAction,
  renderColumnFooter,
  destinations = columns,
  canMove,
  onMove,
  onOpen,
  variant = "cards",
  empty,
  className,
}: Readonly<KanbanProps<Item, Id>>) {
  const { t } = useAdminI18n();
  const id = useId();
  const board = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const focusAfterMove = useRef<{ itemId: string; control: HTMLSelectElement } | null>(null);
  const [targets, setTargets] = useState<Set<Id> | null>(null);
  const [overflow, setOverflow] = useState(false);
  const [shown, setShown] = useState(0);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
  );
  useEffect(() => {
    const el = viewport.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setOverflow(el.scrollWidth > el.clientWidth + 1);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [columns.length, variant]);

  /** The column at the start of the board, or the last one when it cannot scroll further. */
  function follow({ scrollLeft, scrollWidth, clientWidth, children }: HTMLElement) {
    const left = Math.abs(scrollLeft);
    const width = scrollWidth / Math.max(1, children.length);
    const isEnd = left > 0 && left + clientWidth >= scrollWidth - 1;
    setShown(isEnd ? children.length - 1 : Math.round(left / width));
  }

  useLayoutEffect(() => {
    const pending = focusAfterMove.current;
    const grid = viewport.current;
    if (!pending || !grid || pending.control.isConnected) return;

    focusAfterMove.current = null;
    if (grid.ownerDocument.activeElement !== grid.ownerDocument.body) return;

    const card = Array.from(grid.querySelectorAll<HTMLElement>(".qb-kanban-card")).find(
      (entry) => entry.dataset.itemId === pending.itemId,
    );
    const target =
      card?.querySelector<HTMLElement>(".qb-kanban-move select") ??
      card?.querySelector<HTMLElement>("button.qb-kanban-body") ??
      board.current;
    target?.focus();
  });

  function findCard(key: string | number) {
    for (const column of columns) {
      const item = column.items.find((entry) => getItemId(entry) === key);
      if (item !== undefined) return { item, from: column.id };
    }
    return undefined;
  }

  function allowed(item: Item, from: Id, to: Id) {
    return onMove && from !== to && (canMove?.({ item, from, to }) ?? true);
  }

  function move(item: Item, from: Id, to: Id, control?: HTMLSelectElement) {
    if (!allowed(item, from, to)) return;
    const focusedControl = control?.ownerDocument.activeElement;
    if (focusedControl && focusedControl === control) {
      focusAfterMove.current = { itemId: getItemId(item), control };
    }
    onMove?.({ item, from, to });
  }

  function dragMessage(
    key: AdminMessageKey,
    activeId: UniqueIdentifier,
    targetId?: UniqueIdentifier,
  ) {
    const card = findCard(activeId);
    if (!card) return undefined;
    const column = columns.find((entry) => entry.id === targetId);
    return t(key, { item: getItemLabel(card.item), column: column?.title ?? "" });
  }

  const visiblePointerWithin: CollisionDetection = (args) => {
    const grid = viewport.current;
    const point = args.pointerCoordinates;
    if (!grid || !point || !grid.contains(grid.ownerDocument.elementFromPoint(point.x, point.y))) {
      return [];
    }
    return pointerWithin(args);
  };

  return (
    <div
      ref={board}
      role="region"
      aria-label={label}
      tabIndex={-1}
      className={cn("qb-kanban", className)}
      data-variant={variant}
    >
      {overflow && (
        <nav aria-label={t("kanban.columns")}>
          {columns.map((column, index) => (
            <button
              key={column.id}
              type="button"
              aria-current={index === shown}
              onClick={() =>
                viewport.current?.children[index]?.scrollIntoView({
                  block: "nearest",
                  inline: "start",
                })
              }
            >
              {column.title}
              <span>{column.total ?? column.items.length}</span>
            </button>
          ))}
        </nav>
      )}
      <DndContext
        id={id}
        sensors={sensors}
        collisionDetection={visiblePointerWithin}
        accessibility={{
          announcements: {
            onDragStart: ({ active }) => dragMessage("kanban.dragStart", active.id),
            onDragOver: ({ active, over }) =>
              over ? dragMessage("kanban.dragOver", active.id, over.id) : t("kanban.dragOutside"),
            onDragEnd: ({ active, over }) =>
              over
                ? dragMessage("kanban.dragEnd", active.id, over.id)
                : dragMessage("kanban.dragCancel", active.id),
            onDragCancel: ({ active }) => dragMessage("kanban.dragCancel", active.id),
          },
        }}
        onDragStart={({ active }) => {
          const card = findCard(active.id);
          if (card)
            setTargets(
              new Set(
                destinations
                  .filter((target) => allowed(card.item, card.from, target.id))
                  .map((target) => target.id),
              ),
            );
        }}
        onDragCancel={() => {
          setTargets(null);
        }}
        onDragEnd={({ active, over }) => {
          setTargets(null);
          const card = findCard(active.id);
          const target = destinations.find((option) => option.id === over?.id);
          if (card && target) move(card.item, card.from, target.id);
        }}
      >
        <div
          className="qb-kanban-grid"
          ref={viewport}
          onScroll={(event) => {
            follow(event.currentTarget);
          }}
        >
          {columns.map((column) => (
            <Lane
              key={column.id}
              id={column.id}
              title={column.title}
              disabled={!!targets && !targets.has(column.id)}
            >
              <header>
                {renderColumnIcon?.(column)}
                <h2>{column.title}</h2>
                <span>{column.total ?? column.items.length}</span>
                {renderColumnAction?.(column)}
                {column.description && <p>{column.description}</p>}
              </header>
              {column.items.map((item) => {
                const key = getItemId(item);
                const name = getItemLabel(item);
                return (
                  <Tile
                    key={key}
                    id={key}
                    label={name}
                    choices={
                      onMove
                        ? destinations.filter((option) => allowed(item, column.id, option.id))
                        : []
                    }
                    open={
                      onOpen
                        ? () => {
                            onOpen(item);
                          }
                        : undefined
                    }
                    move={(to, control) => {
                      move(item, column.id, to, control);
                    }}
                    action={renderCardAction?.(item, column)}
                  >
                    {renderCard ? renderCard(item, column) : name}
                  </Tile>
                );
              })}
              {!column.items.length && (
                <div className="qb-kanban-empty">
                  {(typeof empty === "function" ? empty(column) : empty) ?? t("kanban.empty")}
                </div>
              )}
              {renderColumnFooter?.(column)}
            </Lane>
          ))}
        </div>
      </DndContext>
    </div>
  );
}
