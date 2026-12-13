// Lets an emulator test import API code. Node's type stripping can't run Nest's
// decorators, so files under apps/api/src are compiled with TypeScript instead.
// Import this first, then load the code under test with `await import(...)`.

import "reflect-metadata";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import ts from "typescript";

const apiSrc = new URL("../", import.meta.url).href;

registerHooks({
  load(url, context, nextLoad) {
    if (!url.startsWith(apiSrc) || !url.endsWith(".ts")) return nextLoad(url, context);
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
      fileName: url,
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
      },
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});
