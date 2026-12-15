import { useState } from "react";
import { Greeting } from "../modules/greeting/Greeting.tsx";
import { TextField } from "../ui/TextField.tsx";

export function App() {
  const [name, setName] = useState("");
  return (
    <main className="app">
      <TextField id="nom" label="Votre nom" value={name} onChange={(value) => setName(value)} />
      <Greeting name={name} />
    </main>
  );
}
