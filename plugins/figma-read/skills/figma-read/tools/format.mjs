const round = (value) => Math.round(value * 100) / 100;
const visible = (items) => (items ?? []).filter((item) => item.visible !== false);

function hex({ r, g, b, a = 1 }, opacity = 1) {
  const alpha = round(a * opacity);
  const channels = [r, g, b]
    .map((value) =>
      Math.round(value * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('');
  return `#${channels}${alpha < 1 ? `/${alpha}` : ''}`;
}

function paint(item) {
  if (item.type === 'SOLID') return hex(item.color, item.opacity);
  if (item.type === 'IMAGE') return `image(${item.imageRef})`;
  const stops = (item.gradientStops ?? []).map((stop) => `${hex(stop.color, item.opacity)}@${round(stop.position)}`);
  return `${item.type.toLowerCase()}(${stops.join(' ')})`;
}

function effect(item) {
  const offset = item.offset ? `${round(item.offset.x)},${round(item.offset.y)},` : '';
  const spread = item.spread ? `,${round(item.spread)}` : '';
  const color = item.color ? ` ${hex(item.color)}` : '';
  return `${item.type.toLowerCase()}(${offset}${round(item.radius ?? 0)}${spread}${color})`;
}

function layout(node, parent) {
  const parts = [];
  const direction = { HORIZONTAL: 'row', VERTICAL: 'col', GRID: 'grid' }[node.layoutMode];
  if (direction) {
    parts.push(direction);
    if (node.layoutWrap === 'WRAP') parts.push('wrap');
    if (node.itemSpacing) parts.push(`gap=${round(node.itemSpacing)}`);
    if (node.counterAxisSpacing) parts.push(`cross-gap=${round(node.counterAxisSpacing)}`);
    const padding = [node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft].map((value) =>
      round(value ?? 0)
    );
    if (padding.some(Boolean)) parts.push(`pad=${padding.join(',')}`);
    if (node.primaryAxisAlignItems) parts.push(`justify=${node.primaryAxisAlignItems.toLowerCase()}`);
    if (node.counterAxisAlignItems) parts.push(`align=${node.counterAxisAlignItems.toLowerCase()}`);
  }
  if (node.layoutSizingHorizontal && node.layoutSizingHorizontal !== 'FIXED')
    parts.push(`w=${node.layoutSizingHorizontal.toLowerCase()}`);
  if (node.layoutSizingVertical && node.layoutSizingVertical !== 'FIXED')
    parts.push(`h=${node.layoutSizingVertical.toLowerCase()}`);

  const box = node.absoluteBoundingBox;
  const origin = parent?.absoluteBoundingBox;
  const isPlacedByHand = !parent?.layoutMode || parent.layoutMode === 'NONE' || node.layoutPositioning === 'ABSOLUTE';
  if (box && origin && isPlacedByHand) parts.push(`at=${round(box.x - origin.x)},${round(box.y - origin.y)}`);
  return parts;
}

function appearance(node, names) {
  const parts = [];
  const fills = visible(node.fills);
  const strokes = visible(node.strokes);
  const effects = visible(node.effects);
  if (fills.length) parts.push(`fill=${fills.map(paint).join('+')}`);
  if (strokes.length) parts.push(`stroke=${strokes.map(paint).join('+')}:${round(node.strokeWeight ?? 1)}px`);
  if (node.rectangleCornerRadii) parts.push(`radius=${node.rectangleCornerRadii.map(round).join(',')}`);
  else if (node.cornerRadius) parts.push(`radius=${round(node.cornerRadius)}`);
  if (effects.length) parts.push(`effect=${effects.map(effect).join('+')}`);
  if (node.opacity != null && node.opacity < 1) parts.push(`opacity=${round(node.opacity)}`);
  for (const [kind, id] of Object.entries(node.styles ?? {})) {
    if (names.styles?.[id]) parts.push(`${kind}-style="${names.styles[id].name}"`);
  }
  return parts;
}

function content(node, names) {
  const parts = [];
  if (node.type === 'TEXT') {
    const { fontFamily, fontWeight, fontSize, lineHeightPx, letterSpacing, textAlignHorizontal } = node.style ?? {};
    parts.push(`font="${fontFamily} ${fontWeight} ${round(fontSize)}/${round(lineHeightPx)}"`);
    if (letterSpacing) parts.push(`tracking=${round(letterSpacing)}`);
    if (textAlignHorizontal && textAlignHorizontal !== 'LEFT')
      parts.push(`text-align=${textAlignHorizontal.toLowerCase()}`);
  }
  if (node.characters) parts.push(`text=${JSON.stringify(node.characters)}`);

  const component = names.components?.[node.componentId];
  if (component) {
    const set = names.componentSets?.[component.componentSetId]?.name;
    parts.push(`component="${set ? `${set} / ` : ''}${component.name}"`);
  }
  const label = (name) => name.replace(/#[^#]*$/, '');
  for (const [name, { type, value }] of Object.entries(node.componentProperties ?? {})) {
    if (type !== 'VARIANT') parts.push(`${label(name)}=${JSON.stringify(value)}`);
  }
  for (const [name, definition] of Object.entries(node.componentPropertyDefinitions ?? {})) {
    parts.push(`prop:${label(name)}=${definition.variantOptions?.join('|') ?? definition.type.toLowerCase()}`);
  }
  for (const { trigger, actions } of node.interactions ?? []) {
    for (const action of (actions ?? []).filter(Boolean)) {
      parts.push(
        `on:${trigger?.type?.toLowerCase()}=${action.destinationId ?? action.url ?? action.type.toLowerCase()}`
      );
    }
  }
  return parts;
}

export function formatNode(node, names, { outline = false } = {}, parent = null, level = 0) {
  const box = node.absoluteBoundingBox;
  const parts = [node.type, JSON.stringify(node.name), node.id];
  if (box) parts.push(`${round(box.width)}x${round(box.height)}`);
  const line = (extra) => '  '.repeat(level) + [...parts, ...extra].join(' ');

  if (node.visible === false) return line(['hidden']);
  const details = outline ? [] : [...layout(node, parent), ...appearance(node, names), ...content(node, names)];
  const children = (node.children ?? []).map((child) => formatNode(child, names, { outline }, node, level + 1));
  return [line(details), ...children].join('\n');
}

export function imageRefs(nodes, found = new Set()) {
  for (const node of nodes) {
    for (const item of [...(node.fills ?? []), ...(node.strokes ?? [])]) if (item.imageRef) found.add(item.imageRef);
    imageRefs(node.children ?? [], found);
  }
  return found;
}
