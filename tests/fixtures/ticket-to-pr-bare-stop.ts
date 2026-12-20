// Fixture #319 (test négatif) : un stop() nu, sans transition du ticket avant l'arrêt.
// `just check-workflows` doit le refuser en nommant la ligne et la transition attendue.
export default workflow("fixture-stop-nu", { version: 1 }, Effect.fn(function* () {
  return yield* stop("arrêt sans transition du ticket");
}));
