import { createContext } from "react";

// Values are thousandths of a unit, shared with stock review.
// Updating a badge must not rebuild the product or recompute its price.
export const TicketQuantities = createContext<ReadonlyMap<string, number>>(new Map());
