import { greet } from "./index.ts";

export function Greeting({ name }: { readonly name: string }) {
  return <h1>{greet(name)}</h1>;
}
