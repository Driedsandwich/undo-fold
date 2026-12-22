import { reads } from "./bridge/bridge-actions.js";

export function registerActions(actions) {
  for (const read of reads) actions.register({ ...read, effect: "read" });
}
