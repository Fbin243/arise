import { useEffect } from "react";
import { installScrollIndicator } from "../scroll-indicator";

export function ScrollIndicator() {
  useEffect(() => installScrollIndicator(document), []);
  return null;
}
