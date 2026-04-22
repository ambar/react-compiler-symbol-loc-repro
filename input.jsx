// Minimal component that trips babel-plugin-react-compiler to emit an
// Identifier with `loc: Symbol()` in the output AST.
//
// Trigger requirements:
//   1. Hook call(s) at the top of the component (so React Compiler compiles
//      it instead of bailing out on Rules of Hooks violations).
//   2. An early return AFTER the hook(s) but before the main work.
//   3. `const {label, tint, glyph} = visualFor(...)` destructure from a
//      function call that produces these fields.
//   4. The destructured names are referenced from 2+ JSX memo scopes so
//      React Compiler hoists them into a shared reactive cache slot.
//
// React Compiler then emits roughly:
//   if ($[2] !== state || $[3] !== ...) {
//     var _visualFor = visualFor(...),
//         _t = _visualFor.label,
//         tint = _visualFor.tint,
//         glyph = _visualFor.glyph;
//     label = _t;                       // <-- _t.loc is Symbol()
//     ...
//   }
//
// The synthesized `_t` Identifier on the RHS of `label = _t` is built with
// `loc: GeneratedSource` where `GeneratedSource = Symbol()` in the compiler.

import {useMemo} from 'react';

export function Example({state, getLabels, colors, onTap}) {
  const session = useMemo(() => ({state}), [state]);

  if (session.state === 'off') {
    return null;
  }

  const handleTap = () => {
    onTap?.(session.state);
  };

  const {label, tint, glyph} = visualFor(session.state, getLabels);

  return (
    <button
      aria-label={label}
      disabled={session.state === 'committing'}
      onClick={handleTap}
      style={({pressed}) => [
        {background: tint, opacity: pressed ? 0.7 : 1},
      ]}
    >
      <span>
        {session.state === 'listening' ? <em>…</em> : glyph(colors.fg)}
        <span style={{color: colors.fg}}>{label}</span>
      </span>
    </button>
  );
}

function visualFor(state, getLabels) {
  switch (state) {
    case 'listening':
      return {
        label: getLabels('listening'),
        tint: '#FF4D00',
        glyph: () => null,
      };
    case 'preparing':
      return {
        label: getLabels('preparing'),
        tint: '#FF4D00',
        glyph: (fill) => <i style={{color: fill}}>*</i>,
      };
    case 'committing':
      return {
        label: getLabels('committing'),
        tint: '#FF8F3F',
        glyph: (fill) => <i style={{color: fill}}>*</i>,
      };
    case 'error':
      return {
        label: getLabels('error'),
        tint: '#E64A4A',
        glyph: (fill) => <i style={{color: fill}}>*</i>,
      };
    default:
      return {label: '', tint: 'transparent', glyph: () => null};
  }
}
