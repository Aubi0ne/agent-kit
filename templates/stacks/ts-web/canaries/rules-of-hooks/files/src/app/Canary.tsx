import { useState } from "react";

export function Canary({ enabled }: { readonly enabled: boolean }) {
  if (enabled) {
    const [value] = useState("canary");
    return <p>{value}</p>;
  }
  return null;
}
