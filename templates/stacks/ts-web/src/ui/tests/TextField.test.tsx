import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TextField } from "../TextField.tsx";

it("affiche la valeur dans le champ lié à son libellé visible", () => {
  render(<TextField id="nom" label="Votre nom" value="Ada" onChange={() => undefined} />);
  const field = screen.getByLabelText("Votre nom");
  expect(field.id).toBe("nom");
  expect(field).toHaveProperty("value", "Ada");
});

it("remonte la saisie au parent", () => {
  const onChange = vi.fn<(value: string) => void>();
  render(<TextField id="nom" label="Votre nom" value="" onChange={onChange} />);
  fireEvent.change(screen.getByLabelText("Votre nom"), { target: { value: "Grace" } });
  expect(onChange).toHaveBeenCalledWith("Grace");
});
