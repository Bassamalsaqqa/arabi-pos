import { createContext } from "react";

// Updating a badge must not rebuild the product or recompute its price.
export const TicketQuantities = createContext<ReadonlyMap<string, number>>(new Map());
