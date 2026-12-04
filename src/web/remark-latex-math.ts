import type { Extension as FromMarkdownExtension } from "mdast-util-from-markdown";
import type { Extension, State, Tokenizer } from "micromark-util-types";
import type { Processor } from "unified";
import type {} from "remark-parse";

declare module "micromark-util-types" {
  interface TokenTypeMap {
    latexMath: "latexMath";
    latexMathData: "latexMathData";
  }
}

// Parse before Markdown consumes backslash escapes or interprets LaTeX underscores.
// A syntax extension also leaves code spans, code fences and link URLs untouched.
const tokenize: Tokenizer = function (effects, ok, nok) {
  let closing: number;
  const consume = (code: Parameters<typeof effects.consume>[0]) => {
    effects.enter("latexMathData");
    effects.consume(code);
    effects.exit("latexMathData");
  };
  const start: State = (code) => {
    effects.enter("latexMath");
    consume(code);
    return open;
  };
  const open: State = (code) => {
    if (code !== 40 && code !== 91) return nok(code);
    closing = code === 40 ? 41 : 93;
    consume(code);
    return body;
  };
  const body: State = (code) => {
    if (code === null) return nok(code);
    if (code === -5 || code === -4 || code === -3) {
      effects.enter("lineEnding");
      effects.consume(code);
      effects.exit("lineEnding");
      return body;
    }
    consume(code);
    return code === 92 ? escape : body;
  };
  const escape: State = (code) => {
    if (code === closing) {
      consume(code);
      effects.exit("latexMath");
      return ok;
    }
    // Consume escaped backslashes as a pair (e.g. matrix row separators).
    if (code === 92) {
      consume(code);
      return body;
    }
    return body(code);
  };
  return start;
};

const syntax: Extension = { text: { 92: { name: "latexMath", tokenize } } };
const fromMarkdown: FromMarkdownExtension = {
  enter: {
    latexMath(token) {
      const source = this.sliceSerialize(token);
      const value = source.slice(2, -2).trim();
      this.enter({
        type: "inlineMath", value,
        data: {
          hName: "code",
          hProperties: { className: ["language-math", source[1] === "[" ? "math-display" : "math-inline"] },
          hChildren: [{ type: "text", value }],
        },
      }, token);
      this.buffer();
    },
  },
  exit: { latexMath(token) { this.resume(); this.exit(token); } },
};

export function remarkLatexMath(this: Processor) {
  const data = this.data();
  (data.micromarkExtensions ??= []).push(syntax);
  (data.fromMarkdownExtensions ??= []).push(fromMarkdown);
}
