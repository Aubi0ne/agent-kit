import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { NameTooLong } from "../api.ts";
import { Greeting, GreetingMessage } from "../Greeting.ts";

// Story : la logique (`update`) comme des fonctions pures. Scene : la vue, comme un utilisateur.
// Ni réseau ni navigateur : les requêtes sont chargées à la main par le test.
describe("Greeting", () => {
  it.effect("story : retient le nom tapé", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Greeting, {});
      s.loaded("greeting", { message: "Bonjour, monde !" });
      s.send(GreetingMessage.UpdatedName({ value: "Ada" }));
      assert.strictEqual(s.model.name, "Ada");
      s.loaded("greeting", { message: "Bonjour, Ada !" });
    }),
  );

  it.effect("scene : affiche la salutation, puis l'erreur typée", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Greeting, {});
      s.loaded("greeting", { message: "Bonjour, Ada !" })
        .expect(HtmlLocator.role("heading"))
        .toHaveText("Bonjour, Ada !")
        .loadFailed("greeting", new NameTooLong({ max: 40 }))
        .expect(Locator.text("Nom trop long (40 caractères au plus)."))
        .toHaveCount(1);
    }),
  );
});
