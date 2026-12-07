"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => undefined;

// Keep credential forms inert until their JSON handlers are available.
export function useHydrated() {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
