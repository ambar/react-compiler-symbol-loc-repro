// Run: `npm install && npm run repro`
//
// Demonstrates:
//   1. `babel-plugin-react-compiler` emits AST nodes with `loc: Symbol()`.
//   2. That violates Babel's `loc: SourceLocation | null` contract.
//   3. It breaks any downstream tool that sends the AST across an IPC
//      boundary that uses V8 structured-clone (e.g. `child_process.send`,
//      `v8.serialize`, jest-worker). This is the concrete failure that
//      Metro's `EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH` / `EXPO_UNSTABLE_TREE_SHAKING`
//      pipeline runs into in Expo apps, surfaced as:
//        "Error: Symbol() could not be cloned."
//        "SyntaxError: <file>: Jest worker encountered 4 child process
//         exceptions, exceeding retry limit"

const babel = require('@babel/core');
const v8 = require('v8');
const path = require('path');

const INPUT = path.resolve(__dirname, 'input.jsx');

async function main() {
  const result = await babel.transformFileAsync(INPUT, {
    presets: [
      '@babel/preset-env',
      ['@babel/preset-react', {runtime: 'automatic'}],
    ],
    plugins: [
      // React Compiler must run first so its synthesized AST nodes are
      // what preset-env / preset-react later process.
      'babel-plugin-react-compiler',
    ],
    babelrc: false,
    configFile: false,
    ast: true,
    code: false,
  });

  // Walk the output AST and find nodes whose `loc` is a Symbol.
  const hits = [];
  const seen = new WeakSet();
  function walk(node, pathStr) {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (node.loc && typeof node.loc === 'symbol') {
      hits.push({
        path: pathStr,
        type: node.type,
        name: node.name,
        symbolDescription: node.loc.description ?? '(no description)',
      });
    }
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'range' || key === '_parent') continue;
      const v = node[key];
      if (Array.isArray(v)) v.forEach((c, i) => walk(c, `${pathStr}.${key}[${i}]`));
      else if (v && typeof v === 'object') walk(v, `${pathStr}.${key}`);
    }
  }
  walk(result.ast, 'ast');

  console.log('─── Part 1: AST contract violation ─────────────────────────');
  console.log(
    `Found ${hits.length} AST node(s) with \`loc: Symbol()\` in the ` +
      'babel-plugin-react-compiler output.',
  );
  for (const h of hits) {
    console.log(
      `  path=${h.path} type=${h.type}` +
        (h.name ? ` name=${h.name}` : '') +
        ` loc=Symbol(${h.symbolDescription})`,
    );
  }
  if (hits.length === 0) {
    console.log(
      'No hits found — this repro depends on a specific source pattern ' +
        'and compiler version. See input.jsx.',
    );
    process.exit(1);
  }

  console.log('');
  console.log('─── Part 2: V8 structured-clone fails on this AST ──────────');
  try {
    v8.serialize(result.ast);
    console.log('Unexpected: v8.serialize(ast) succeeded.');
    process.exit(2);
  } catch (e) {
    console.log(`v8.serialize(ast) threw: ${e.message}`);
    console.log(
      '→ Any tool that crosses a worker IPC boundary (child_process.send,',
    );
    console.log(
      '  jest-worker, MessageChannel) with this AST as payload will break.',
    );
  }

  console.log('');
  console.log('─── Part 3: child_process.send reproduces the original error ─');
  const {fork} = require('child_process');
  // jest-worker uses advanced (V8 structured-clone) serialization, which is
  // where the Symbol crash happens. The JSON default would silently drop
  // the Symbol.
  const child = fork(path.join(__dirname, 'child.js'), [], {
    silent: false,
    serialization: 'advanced',
  });
  child.on('error', (err) => {
    console.log(`child IPC threw: ${err.message}`);
  });
  child.on('exit', (code, signal) => {
    console.log(`child exited: code=${code} signal=${signal}`);
    console.log('');
    console.log('─── Root cause ─────────────────────────────────────────────');
    console.log(
      'babel-plugin-react-compiler uses `var GeneratedSource = Symbol();` as',
    );
    console.log(
      'an internal "no source location" sentinel and writes it into the `loc`',
    );
    console.log(
      'field of synthesized AST nodes. Babel defines `Node.loc: SourceLocation',
    );
    console.log(
      '| null` — a Symbol violates that contract. The sentinel leaks out of',
    );
    console.log(
      'the compiler and breaks any downstream AST consumer that serializes',
    );
    console.log('across a worker boundary.');
    console.log('');
    console.log(
      'Fix: in the compiler, change `GeneratedSource` to either `null` (the',
    );
    console.log(
      'Babel-idiomatic "no source location" value) or a cloneable sentinel',
    );
    console.log('such as `Object.freeze({__generated: true})`.');
  });
  try {
    child.send({ast: result.ast});
  } catch (e) {
    console.log(`parent process.send threw synchronously: ${e.message}`);
    child.kill();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
