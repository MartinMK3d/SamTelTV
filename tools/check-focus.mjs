// Remote navigation must stay inside its explicitly selected region.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const body = {};
const main = { classList: { contains: c => c === 'active' } };
function node(id, x, y) {
  const classes = new Set();
  return { id, disabled: false, parentElement: body,
    classList: { add: c => classes.add(c), remove: c => classes.delete(c) },
    getBoundingClientRect: () => ({ left:x, top:y, right:x+80, bottom:y+40, width:80, height:40 }),
    closest: () => main, focus() {}, dispatchEvent() {} };
}
const menu = [node('menu-top', 0, 0), node('menu-middle', 0, 90), node('menu-bottom', 0, 180)];
const content = [node('content-top', 120, 20), node('content-right', 220, 20), node('content-bottom', 120, 220)];
const region = list => ({ querySelectorAll: () => list });
const document = { body, querySelectorAll: () => [...menu, ...content] };
const c = { document, getComputedStyle: () => ({ visibility:'visible', display:'block' }),
  CustomEvent: function(name, options) { this.type=name; Object.assign(this,options); } };
c.window = c; vm.createContext(c);
vm.runInContext(readFileSync(new URL('../js/focus.js', import.meta.url), 'utf8'), c);
const focus = c.FOCUS;
focus.scope(region([...menu, ...content]));
focus.set(content[2]);
assert.equal(focus.move('up', region(content)), true);
assert.equal(focus.get(), content[0]); // must not choose nearer diagonal menu
assert.equal(focus.move('up', region(content)), false);
assert.equal(focus.get(), content[0]);
assert.equal(focus.move('left', region(content)), false);
assert.equal(focus.get(), content[0]);
assert.equal(focus.move('right', region(content)), true);
assert.equal(focus.get(), content[1]);
focus.set(menu[1]);
assert.equal(focus.move('right', region(menu)), false);
for (let i=0;i<12;i++) focus.move('down', region(menu));
assert.equal(focus.get(), menu[2]);
for (let i=0;i<12;i++) focus.move('up', region(menu));
assert.equal(focus.get(), menu[0]);
// A re-rendered or detached item recovers inside the active content region.
focus.set(node('removed', 300, 300));
assert.equal(focus.move('down', region(content)), true);
assert.equal(focus.get(), content[0]);
// Wrapping action buttons and PIN rows must not turn Left/Right into a
// diagonal move to a different row, while vertical movement remains possible.
const wrapped = [node('upper-left', 0, 0), node('upper-right', 120, 0), node('lower-left', 0, 70)];
focus.scope(region(wrapped)); focus.set(wrapped[2]);
assert.equal(focus.move('right', region(wrapped), true), false);
assert.equal(focus.get(), wrapped[2]);
assert.equal(focus.move('up', region(wrapped)), true);
assert.equal(focus.get(), wrapped[0]);
assert.equal(focus.move('right', region(wrapped), true), true);
assert.equal(focus.get(), wrapped[1]);
// Four player actions can wrap into two rows; each remains reachable without
// Left/Right jumping diagonally between the rows.
const playerActions = [node('continue', 0, 0), node('live', 120, 0),
  node('guide', 0, 70), node('channels', 120, 70)];
const playerActionRegion = region(playerActions);
focus.scope(playerActionRegion); focus.set(playerActions[0]);
assert.equal(focus.move('right', playerActionRegion, true), true);
assert.equal(focus.get(), playerActions[1]);
assert.equal(focus.move('down', playerActionRegion), true);
assert.equal(focus.get(), playerActions[3]);
assert.equal(focus.move('left', playerActionRegion, true), true);
assert.equal(focus.get(), playerActions[2]);
assert.equal(focus.move('up', playerActionRegion), true);
assert.equal(focus.get(), playerActions[0]);
console.log('PASS: directional focus boundaries, menu/content isolation, edge repeats and detached-focus recovery');
