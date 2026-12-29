import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { GripVertical } from "lucide-react";
import { Reorder, useDragControls } from "motion/react";
import type { PublicOrPrivateChannelDto } from "../../lib/workspace-api";

interface ChannelOrderListProps {
  channels: PublicOrPrivateChannelDto[];
  canReorder: boolean;
  onReorder: (channelIds: string[]) => void;
  renderChannel: (channel: PublicOrPrivateChannelDto) => ReactNode;
}

/** Channels that admins can drag, or move with the arrow keys on the handle. */
export function ChannelOrderList({
  channels,
  canReorder,
  onReorder,
  renderChannel,
}: ChannelOrderListProps) {
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);

  if (!canReorder || channels.length < 2) return channels.map(renderChannel);

  const savedOrder = channels.map((ch) => ch.id);
  const order = dragOrder ?? savedOrder;

  const move = (id: string, step: -1 | 1) => {
    const from = savedOrder.indexOf(id);
    const to = from + step;
    if (to < 0 || to >= savedOrder.length) return;
    onReorder(savedOrder.with(from, savedOrder[to]!).with(to, id));
  };

  return (
    <Reorder.Group
      as="div"
      axis="y"
      values={order}
      onReorder={setDragOrder}
      className="space-y-0.5"
    >
      {order.map((id) => {
        const channel = channels.find((ch) => ch.id === id);
        return channel ? (
          <ChannelOrderItem
            key={id}
            id={id}
            name={channel.name}
            onMove={(step) => move(id, step)}
            onDrop={() => {
              if (dragOrder) onReorder(dragOrder);
              setDragOrder(null);
            }}
          >
            {renderChannel(channel)}
          </ChannelOrderItem>
        ) : null;
      })}
    </Reorder.Group>
  );
}

function ChannelOrderItem({
  id,
  name,
  onMove,
  onDrop,
  children,
}: {
  id: string;
  name: string;
  onMove: (step: -1 | 1) => void;
  onDrop: () => void;
  children: ReactNode;
}) {
  const controls = useDragControls();
  const wasDragged = useRef(false);

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    onMove(e.key === "ArrowUp" ? -1 : 1);
  };

  return (
    <Reorder.Item
      as="div"
      value={id}
      dragListener={false}
      dragControls={controls}
      onPointerDown={(e) => {
        wasDragged.current = false;
        // A finger on the row scrolls the list, so touch drags start on the handle only
        if (e.pointerType === "mouse" && e.button === 0) controls.start(e);
      }}
      onDragStart={() => {
        wasDragged.current = true;
      }}
      onDragEnd={onDrop}
      onClickCapture={(e) => {
        // Dropping a channel must not open it
        if (!wasDragged.current) return;
        wasDragged.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
      className="group/order relative"
    >
      <button
        type="button"
        aria-label={`Move ${name}`}
        aria-keyshortcuts="ArrowUp ArrowDown"
        title="Drag to move, or use the up and down arrow keys"
        onKeyDown={handleKeyDown}
        onPointerDown={(e) => {
          if (e.pointerType !== "mouse") controls.start(e);
        }}
        className="absolute inset-y-0 -left-1.5 z-10 flex w-4 touch-none cursor-grab items-center justify-center rounded text-muted opacity-0 transition-opacity group-hover/order:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring pointer-coarse:opacity-100"
      >
        <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {children}
    </Reorder.Item>
  );
}
