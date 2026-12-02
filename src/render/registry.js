/* P6: render pass registry. The battlefield frame is a fixed list of named passes in five layers, drawn in layer order and,
   inside a layer, in registration order (before/after can pin a pass next to another one). It replaces "wrap a global
   KingdomArt function once more" as the way to add a new drawing effect: a new effect registers a pass (or an entity
   drawer) here; check-render-registry.cjs fails when a new A.unit / A.building / A.node wrapper appears.

   Entities (resource nodes, buildings, units) have to be painted in one depth-sorted list, so the buildings and units
   layers do not each loop over "their" entities. Instead they register the drawer for their entity type
   (registerEntity('building', fn) in the buildings layer, registerEntity('unit', fn) in the units layer) and the
   'units.entities' pass paints the sorted list with those drawers.

   The registry knows nothing about Canvas 2D or WebGL: every pass gets the frame object (ctx, camera, view ...) the page
   builds. A diagnostics hook (frame.passTimer) can time every pass; normal play adds no timing. */

export const LAYERS = ['terrain', 'buildings', 'units', 'effects', 'overlay'];

export function createRenderRegistry({ layers = LAYERS } = {}) {
  const passes = [], drawers = new Map();
  let order = null, seq = 0;
  const layerIndex = (l) => { const i = layers.indexOf(l); if (i < 0) throw new Error('render: unknown layer ' + l); return i; };
  function sorted() {
    if (order) return order;
    const base = passes.slice().sort((a, b) => a.layer - b.layer || a.seq - b.seq);
    // before/after constraints (same layer only): move the pass next to its anchor, in registration order
    for (const p of base.filter((x) => x.before || x.after)) {
      const anchor = base.find((x) => x.id === (p.before || p.after));
      if (!anchor || anchor.layer !== p.layer) continue;
      base.splice(base.indexOf(p), 1);
      base.splice(base.indexOf(anchor) + (p.after ? 1 : 0), 0, p);
    }
    return (order = base);
  }
  const api = {
    layers,
    /* {id, layer, draw(frame), before?, after?, enabled?(frame)} */
    register(pass) {
      if (!pass || typeof pass.draw !== 'function' || !pass.id) throw new Error('render: a pass needs an id and draw()');
      if (passes.some((p) => p.id === pass.id)) throw new Error('render: duplicate pass ' + pass.id);
      passes.push({ ...pass, layer: layerIndex(pass.layer), layerName: pass.layer, seq: seq++ });
      order = null;
      return api;
    },
    unregister(id) { const i = passes.findIndex((p) => p.id === id); if (i >= 0) { passes.splice(i, 1); order = null; } return api; },
    /* type: 'node' | 'building' | 'unit'; layer: the layer that owns the drawer (buildings / units) */
    registerEntity(type, layer, draw) { layerIndex(layer); drawers.set(type, { layer, draw }); return api; },
    entityDrawer(type) { return drawers.get(type)?.draw || null; },
    list() { return sorted().map((p) => ({ id: p.id, layer: p.layerName })); },
    entities() { return [...drawers].map(([type, d]) => ({ type, layer: d.layer })); },
    /* frame.passTimer(id, fn) (optional, diagnostics only) wraps each pass */
    run(frame) {
      const timer = frame.passTimer || null;
      for (const p of sorted()) {
        if (p.enabled && !p.enabled(frame)) continue;
        if (timer) timer(p.id, () => p.draw(frame)); else p.draw(frame);
      }
    },
  };
  return api;
}
