import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Greeting } from "../Greeting.tsx";

it("affiche la salutation du nom donné", () => {
  render(<Greeting name="Ada" />);
  expect(screen.getByRole("heading").textContent).toBe("Bonjour, Ada !");
});
