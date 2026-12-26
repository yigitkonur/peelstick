import type { Order, OrderStatus } from "./types";

/** One vocabulary for the counter, the tracking page and the agent. */
export const STATUS_TEXT: Record<OrderStatus, string> = {
  awaiting_customer: "Waiting for the customer",
  declined: "Customer decided against it",
  expired: "Link ran out",
  new: "Waiting for the shop",
  accepted: "Being prepared",
  ready: "Ready",
  completed: "Handed over",
  rejected: "Shop could not take it",
  unanswered: "Shop did not answer",
  cancelled: "Cancelled by the customer",
};

/** Who may move an order where. Everything that is not here is refused by the shop object. */
export const MOVES: Record<OrderStatus, OrderStatus[]> = {
  awaiting_customer: ["new", "declined", "expired"],
  new: ["accepted", "rejected", "unanswered", "cancelled"],
  accepted: ["ready", "completed", "rejected"],
  ready: ["completed"],
  completed: [],
  declined: [],
  expired: [],
  rejected: [],
  unanswered: [],
  cancelled: [],
};

export const OPEN_STATUSES: OrderStatus[] = ["new", "accepted", "ready"];
export const isFinal = (s: OrderStatus) => MOVES[s].length === 0;

/** What a customer's page and an agent may see: everything about the goods, nothing about the person. */
export interface PublicOrder {
  ref: string;
  no: number;
  status: OrderStatus;
  statusText: string;
  cart: Order["cart"];
  createdAt: number;
  confirmedAt: number | null;
  deadline: number | null;
  promisedAt: number | null;
  reason: string;
  agentName: string;
  events: Order["events"];
}

export function publicOrder(order: Order): PublicOrder {
  const { customer: _customer, source: _source, ...rest } = order;
  return { ...rest, statusText: STATUS_TEXT[order.status] };
}
