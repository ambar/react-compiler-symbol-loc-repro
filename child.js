// Passive child: waits for the AST payload. It never receives it because
// `process.send` on the parent fails at serialization time with
// "Symbol() could not be cloned.".
process.on('message', (_msg) => {
  process.exit(0);
});
setTimeout(() => process.exit(3), 3000);
