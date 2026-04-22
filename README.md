# react-compiler-symbol-loc-repro

Minimal standalone reproduction for a `babel-plugin-react-compiler` AST-contract violation that breaks any downstream tool serializing the compiler's output AST across a worker IPC boundary.

## TL;DR

`babel-plugin-react-compiler` uses `var GeneratedSource = Symbol();` as an internal "no source location" sentinel and writes it into the `loc` field of synthesized AST nodes. Babel's node contract is `loc: SourceLocation | null` — a `Symbol()` value violates that contract. The sentinel leaks out of the compiler, and V8 structured-clone (the serialization mechanism used by `child_process.send`, `jest-worker`, `MessageChannel`, `v8.serialize`, …) cannot clone `Symbol` values, so any downstream tool that sends the AST across a worker boundary fails with:

```
Error: Symbol() could not be cloned.
    at writeChannelMessage (node:internal/child_process/serialization:114:9)
    at target._send (node:internal/child_process:851:17)
    at target.send (node:internal/child_process:751:19)
```

## Run

```bash
npm install
npm run repro
```

Expected output (abridged):

```
─── Part 1: AST contract violation ─────────────────────────
Found 1 AST node(s) with `loc: Symbol()` in the babel-plugin-react-compiler output.
  path=ast.program.body[...]  type=Identifier  name=_t  loc=Symbol(...)

─── Part 2: V8 structured-clone fails on this AST ──────────
v8.serialize(ast) threw: Symbol() could not be cloned.

─── Part 3: child_process.send reproduces the original error ─
parent process.send threw synchronously: Symbol() could not be cloned.
```

## Why it triggers

See `input.jsx`. The trigger needs all of:

1. At least one hook call at the top of the component (otherwise React Compiler bails out on Rules of Hooks violation and never rewrites anything).
2. An early `return` AFTER the hooks (so the compiler places the destructure inside a single conditional reactive scope instead of inlining it).
3. A destructure from a function call: `const {label, tint, glyph} = visualFor(...)`.
4. The destructured names referenced from 2+ independent JSX memo scopes (e.g. `aria-label`, `style`, inner `<span>{label}</span>`) so the compiler hoists `label` into a shared reactive cache slot instead of keeping it scope-local.

When all four are present, React Compiler rewrites the destructure into:

```js
if ($[N] !== state || ...) {
  var _visualFor = visualFor(...),
      _t = _visualFor.label,        //  ← destructure renamed to `_t`
      tint = _visualFor.tint,
      glyph = _visualFor.glyph;
  label = _t;                       //  ← synthetic `_t.loc` is Symbol()
  ...
}
```

The synthetic `_t` Identifier on the RHS of `label = _t` is constructed with `loc: GeneratedSource` where `GeneratedSource = Symbol()` in the compiler internals, violating Babel's `loc: SourceLocation | null` contract.

### Source-level workarounds

Any of:
- Don't destructure: `const visual = visualFor(...); ... visual.label ...` → compiler never renames.
- Convert the helper into a custom hook: `const {label, tint} = useVisual(...)` → React Compiler treats hook returns as already-memoized and skips the `_t` rewrite.
- Inline the helper into the component body (eliminate the call).

None of these is a real fix — they sidestep the specific pattern. The underlying AST-contract violation is still there for any other pattern that happens to trip it.

## Downstream impact

The problem is not theoretical. It is currently (as of `babel-plugin-react-compiler@1.0.0` / Expo 54 / Metro with `EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH=1` + `EXPO_UNSTABLE_TREE_SHAKING=1`) causing Android bundle failures in production apps:

```
SyntaxError: path/to/Component.tsx: Jest worker encountered 4 child process
exceptions, exceeding retry limit
```

The "SyntaxError" is a red herring — jest-worker retries the transform 4×, each attempt dies with `Symbol() could not be cloned` during IPC, and Metro surfaces the retry-limit error as if the source file were malformed. The actual source file is fine; the bug is in the compiler output.

## Suggested fix

Change the internal sentinel so it conforms to Babel's node contract:

```diff
// Babel-idiomatic: `null` already means "no source location".
-var GeneratedSource = Symbol();
+const GeneratedSource = null;
```

Or, if reference-equality matters inside the compiler HIR:

```diff
-var GeneratedSource = Symbol();
+const GeneratedSource = Object.freeze({__reactCompilerGenerated: true});
```

Either value is structured-cloneable and passes any downstream AST consumer that assumes `loc: SourceLocation | null`.

## Versions

- `babel-plugin-react-compiler@1.0.0`
- `@babel/core@^7.26.0`
- Node.js 20+ (any version with V8 structured-clone IPC)
