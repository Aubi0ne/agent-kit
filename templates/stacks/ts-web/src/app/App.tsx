import { useState } from "react";
import { Greeting } from "../modules/greeting/Greeting.tsx";

export function App() {
  const [name, setName] = useState("");
  return (
    <main>
      <label>
        Votre nom
        <input value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <Greeting name={name} />
    </main>
  );
}
