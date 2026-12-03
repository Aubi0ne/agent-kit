// Règles locales du kit, chargées par oxlint via `jsPlugins` (API compatible ESLint v9).
// Elles mécanisent STD-032 (tests déterministes) et STD-034 (une suppression inline dit pourquoi).
// Le détail des opt-outs vit dans docs/lint-opt-outs.md.

const SUPPRESSION =
  /(?:^|\s)(?:oxlint-disable(?:-next-line|-line)?|@ts-(?:expect-error|ignore|nocheck))\b/;
const REASON = /\s--\s*\S/;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const REAL_TIME_WAIT = new Set(["setTimeout", "setInterval"]);
const GLOBAL_OBJECTS = new Set(["globalThis", "global", "window", "self"]);

const isTestFile = (filename) => TEST_FILE.test(filename);

const directiveReason = (comment, comments, index) => {
  if (REASON.test(comment.value)) return true;
  const previous = comments[index - 1];
  return (
    previous !== undefined &&
    previous.loc.end.line === comment.loc.start.line - 1 &&
    previous.value.trim() !== "" &&
    !SUPPRESSION.test(previous.value)
  );
};

const requireSuppressionReason = {
  meta: {
    docs: { description: "Toute suppression inline nomme sa raison (STD-034)." },
    schema: [],
  },
  create(context) {
    const comments = context.sourceCode.getAllComments();
    return {
      Program() {
        for (const [index, comment] of comments.entries()) {
          const directive = SUPPRESSION.exec(comment.value)?.[0]?.trim();
          if (directive === undefined || directiveReason(comment, comments, index)) continue;
          context.report({
            loc: comment.loc,
            message: `« ${directive} » sans raison : ajoute « -- <raison> » (ou un commentaire explicatif juste au-dessus) pour dire pourquoi la règle est coupée (STD-034).`,
          });
        }
      },
    };
  },
};

const noRealTimeWaitInTests = {
  meta: {
    docs: { description: "Un test n'attend pas le temps réel (STD-032)." },
    schema: [],
  },
  create(context) {
    const filename = context.filename ?? context.getFilename?.() ?? "";
    if (!isTestFile(filename)) return {};
    const report = (node) =>
      context.report({
        node,
        message:
          "Un test n'attend pas le temps réel : utilise les faux timers de Vitest localement (`vi.useFakeTimers()`, `vi.advanceTimersByTimeAsync`) ou un faux (STD-032).",
      });
    return {
      CallExpression(node) {
        const { callee } = node;
        if (callee.type === "Identifier" && REAL_TIME_WAIT.has(callee.name)) {
          report(callee);
        } else if (
          callee.type === "MemberExpression" &&
          callee.object.type === "Identifier" &&
          GLOBAL_OBJECTS.has(callee.object.name) &&
          callee.property.type === "Identifier" &&
          REAL_TIME_WAIT.has(callee.property.name)
        ) {
          report(callee.property);
        }
      },
    };
  },
};

const testCall = (callee) => {
  if (callee.type === "Identifier") return callee.name === "it" || callee.name === "test";
  if (callee.type === "CallExpression") return testCall(callee.callee);
  if (callee.type === "MemberExpression") {
    if (callee.object.type === "Identifier") return callee.object.name === "it" || callee.object.name === "test";
    if (callee.object.type === "CallExpression") return testCall(callee.object.callee);
  }
  return false;
};

const noTestTimeoutOrUnreasonedSkip = {
  meta: {
    docs: { description: "Pas de retry ni de timeout par test (STD-032)." },
    schema: [],
  },
  create(context) {
    const report = (property, name) =>
      context.report({
        node: property,
        message:
          name === "retry"
            ? "Pas de retry par test : un test instable se corrige, il ne se réessaie pas (STD-032)."
            : "Pas de timeout par test : borne l'attente par des faux timers ou un faux, pas par le temps réel (STD-032).",
      });
    return {
      CallExpression(node) {
        if (!testCall(node.callee)) return;
        const options = node.arguments.find((argument) => argument.type === "ObjectExpression");
        if (options === undefined) return;
        for (const property of options.properties) {
          if (property.type !== "Property" || property.computed) continue;
          const name =
            property.key.type === "Identifier"
              ? property.key.name
              : property.key.type === "Literal"
                ? property.key.value
                : undefined;
          if (name === "retry" || name === "timeout") report(property, name);
        }
      },
    };
  },
};

export default {
  meta: { name: "kit" },
  rules: {
    "require-suppression-reason": requireSuppressionReason,
    "no-real-time-wait-in-tests": noRealTimeWaitInTests,
    "no-test-timeout-or-unreasoned-skip": noTestTimeoutOrUnreasonedSkip,
  },
};
