export const KINDS = {
  runtime: "動作環境",
  inbound: "受付",
  core: "処理",
  adapter: "外部接続",
  shared: "共通部品",
  bundle: "製品",
};
const SIDES = [
  {
    core: "driver",
    label: "フロントエンド側",
    inbound: "frontend-",
    runtime: "client-",
  },
  {
    core: "engine",
    label: "バックエンド側",
    inbound: "backend-",
    runtime: "server-",
  },
];
const ROW_KINDS = ["runtime", "inbound", "core", "adapter"];
const ROWS = SIDES.flatMap((side) => ROW_KINDS.map((kind) => ({ side, kind })));
const PRODUCTS = [
  {
    label: "クラウド版",
    bundle: null,
    note: "別のリポジトリ",
    stops: [
      { own: null, module: "client-browser", rows: 1 },
      { own: null, module: "frontend-ui", rows: 1 },
      { own: null, module: "driver", rows: 1 },
      { own: "http-backend-adapter", module: null, rows: 1 },
      { own: "Go のサーバー", module: null, rows: 4 },
    ],
    end: "サーバーの DB",
  },
  {
    label: "無印版",
    bundle: "bundle-original",
    note: null,
    stops: null,
    end: null,
  },
  { label: "Sim版", bundle: "bundle-sim", note: null, stops: null, end: null },
  {
    label: "デモ版",
    bundle: "bundle-demo",
    note: null,
    stops: null,
    end: null,
  },
  {
    label: "openkk-cli",
    bundle: "bundle-cli",
    note: null,
    stops: null,
    end: null,
  },
];
const LINE_TONES = [
  { light: "#1f2a30", dark: "#eceff1" },
  { light: "#3d5360", dark: "#c5d0d6" },
  { light: "#5b7584", dark: "#9fb0b9" },
  { light: "#7e95a2", dark: "#7d929e" },
  { light: "#9fb2bc", dark: "#5f7682" },
];
const MAIN_ENTRY = ".";
const CROSSING_PORT = "backend";
const JAPANESE_PUNCTUATION = "、。・「」『』（）";
const MEMORY = "メモリ";
const MIXED = "mixed";
const MAP = {
  labelX: 8,
  contentLeft: 136,
  columnWidth: 120,
  columnGap: 12,
  chipHeight: 36,
  chipRadius: 8,
  rowGap: 76,
  sideHeaderGap: 44,
  productY: 30,
  productHeight: 44,
  sideRuleAbove: 34,
  sideLabelBelowRule: 15,
  textPad: 10,
  terminalRadius: 7,
  endLabelGap: 22,
  legendGap: 40,
  swatchWidth: 28,
  swatchHeight: 14,
  swatchRadius: 4,
  legendTextGap: 8,
  legendItemGap: 28,
  legendLineHeight: 22,
  textLineHeight: 13,
  titleAbove: 7,
  subtitleBelow: 9,
  productCodeBelow: 10,
  fontSize: 11,
  margin: 12,
  bottom: 18,
  paperRadius: 12,
};
const TEXT_UNITS = {
  wide: 1,
  capital: 0.64,
  thin: 0.36,
  narrow: 0.57,
  bold: 1.05,
  regular: 1,
};
const LAST_ASCII = 0x7e;

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function entryLabel(module, key) {
  return key === MAIN_ENTRY ? module : `${module}${key.slice(1)}`;
}

function createModel(modules, externals, ports) {
  const byName = new Map(modules.map((module) => [module.name, module]));
  const sideMemo = new Map();

  function fixedSide(module) {
    if (module.kind === "core") {
      return SIDES.some((side) => side.core === module.name)
        ? module.name
        : null;
    }
    if (module.kind === "inbound" || module.kind === "runtime") {
      return (
        SIDES.find((side) => module.name.startsWith(side[module.kind]))?.core ??
        null
      );
    }
    if (module.kind === "shared") {
      return (
        ports.find((port) => module.name === `${port.name}-shared`)
          ?.definedBy ?? null
      );
    }
    return null;
  }

  function importedSides(module, key) {
    const entry = module.entries.find((item) => item.key === key);
    const sides = new Set();
    for (const imported of entry.imports) {
      const side = sideOf(imported.module, imported.key);
      if (side != null) sides.add(side);
    }
    return sides;
  }

  function sideOf(name, key) {
    const memoKey = `${name} ${key}`;
    if (sideMemo.has(memoKey)) return sideMemo.get(memoKey);
    const module = byName.get(name);
    let side = fixedSide(module);
    if (side == null && module.kind === "adapter") {
      const sides = [...importedSides(module, key)];
      if (sides.length === 1) {
        side = sides[0];
      } else {
        const definers = new Set(
          ports
            .filter((port) =>
              port.implementedBy.includes(entryLabel(name, key)),
            )
            .map((port) => port.definedBy),
        );
        if (definers.size !== 1) {
          throw new Error(
            `${entryLabel(name, key)} belongs to no side: it must read one side, or satisfy ports of one side`,
          );
        }
        side = [...definers][0];
      }
    }
    sideMemo.set(memoKey, side);
    return side;
  }

  function externalOf(name) {
    return (
      externals.find((external) => name === `${external.name}-adapter`) ?? null
    );
  }

  function usedBy(bundle) {
    const used = new Set();
    const queue = [...bundle.imports];
    while (queue.length > 0) {
      const imported = queue.shift();
      const label = entryLabel(imported.module, imported.key);
      if (used.has(label)) continue;
      used.add(label);
      const module = byName.get(imported.module);
      const entry = module.entries.find((item) => item.key === imported.key);
      queue.push(...entry.imports);
    }
    return used;
  }

  const crossingEntries = new Set(
    ports.find((port) => port.name === CROSSING_PORT)?.implementedBy ?? [],
  );

  function entryOf(name, key) {
    const module = byName.get(name);
    if (module == null || !module.entries.some((entry) => entry.key === key)) {
      return null;
    }
    return {
      module: name,
      key,
      label: entryLabel(name, key),
      kind: module.kind,
      crossing: crossingEntries.has(entryLabel(name, key)),
    };
  }

  function adapterEntries() {
    return modules
      .filter((module) => module.kind === "adapter")
      .flatMap((module) =>
        module.entries.map((entry) => entryOf(module.name, entry.key)),
      );
  }

  return { byName, sideOf, externalOf, usedBy, entryOf, adapterEntries };
}

function validate(modules, externals, ports) {
  const names = new Set(modules.map((module) => module.name));
  const entryLabels = new Set(
    modules.flatMap((module) =>
      module.entries.map((entry) => entryLabel(module.name, entry.key)),
    ),
  );
  for (const module of modules) {
    if (KINDS[module.kind] == null) {
      throw new Error(`${module.name} has an unknown kind: ${module.kind}`);
    }
    for (const dependency of module.dependencies) {
      if (!names.has(dependency)) {
        throw new Error(`${module.name} uses an unknown module: ${dependency}`);
      }
    }
    for (const imported of [
      ...module.imports,
      ...module.entries.flatMap((entry) => entry.imports),
    ]) {
      if (!entryLabels.has(entryLabel(imported.module, imported.key))) {
        throw new Error(
          `${module.name} imports an entry point no module has: ${entryLabel(imported.module, imported.key)}`,
        );
      }
    }
    if (
      module.kind === "adapter" &&
      !externals.some((external) => module.name === `${external.name}-adapter`)
    ) {
      throw new Error(
        `${module.name} is named after no external in scripts/module-ports.mjs`,
      );
    }
    if (
      module.kind === "shared" &&
      !ports.some((port) => module.name === `${port.name}-shared`)
    ) {
      throw new Error(
        `${module.name} is named after no port in scripts/module-ports.mjs`,
      );
    }
    if (
      module.kind === "bundle" &&
      PRODUCTS.filter((product) => product.bundle === module.name).length !== 1
    ) {
      throw new Error(
        `${module.name} must be listed once in PRODUCTS in scripts/dependency-graph-page.mjs`,
      );
    }
  }
  for (const product of PRODUCTS) {
    if (
      product.bundle != null &&
      modules.find((module) => module.name === product.bundle)?.kind !==
        "bundle"
    ) {
      throw new Error(
        `${product.bundle} is listed in PRODUCTS in scripts/dependency-graph-page.mjs but is not a bundle module`,
      );
    }
    if ((product.bundle == null) === (product.stops == null)) {
      throw new Error(
        `${product.label} in PRODUCTS must be either a bundle module or a product outside openkk with its stops`,
      );
    }
  }
  if (PRODUCTS.length > LINE_TONES.length) {
    throw new Error(
      `the route map has line tones for ${LINE_TONES.length} products: add one to LINE_TONES in scripts/dependency-graph-page.mjs`,
    );
  }
  if (
    !ports.some(
      (port) => port.name === CROSSING_PORT && port.definedBy === SIDES[0].core,
    )
  ) {
    throw new Error(
      `scripts/module-ports.mjs has no port ${CROSSING_PORT} of ${SIDES[0].core}, which the route map follows to the ${SIDES[1].label}`,
    );
  }
  for (const port of ports) {
    if (typeof port.summary !== "string" || port.summary === "") {
      throw new Error(
        `port ${port.name} has no summary in scripts/module-ports.mjs`,
      );
    }
    for (const implementer of port.implementedBy) {
      if (!entryLabels.has(implementer)) {
        throw new Error(
          `port ${port.name} is satisfied by an entry point no module has: ${implementer}`,
        );
      }
    }
  }
}

function station(key, label, module, kind, own, rows) {
  return { key, label, module, kind, own, rows };
}

function fitsRow(model, item, row) {
  if (item.kind !== row.kind) return false;
  if (row.kind !== "adapter") {
    return (
      item.key === MAIN_ENTRY &&
      model.sideOf(item.module, MAIN_ENTRY) === row.side.core
    );
  }
  return row.side === SIDES[0]
    ? item.crossing
    : !item.crossing && model.sideOf(item.module, item.key) === row.side.core;
}

function rowName(row) {
  const crossing =
    row.kind === "adapter" && row.side === SIDES[0]
      ? `, for entry points that implement the ${CROSSING_PORT} port`
      : "";
  return `${KINDS[row.kind]} on the ${row.side.label}${crossing}`;
}

function bundleStops(product, model, modules) {
  const used = model.usedBy(model.byName.get(product.bundle));
  const candidates = [
    ...modules
      .filter(
        (module) =>
          module.kind !== "adapter" &&
          [...used].some(
            (label) =>
              label === module.name || label.startsWith(`${module.name}/`),
          ),
      )
      .map((module) => model.entryOf(module.name, MAIN_ENTRY))
      .filter((item) => item != null),
    ...model.adapterEntries().filter((item) => used.has(item.label)),
  ];
  const stops = ROWS.map((row) => {
    const found = candidates.filter((item) => fitsRow(model, item, row));
    if (found.length > 1) {
      throw new Error(
        `${product.bundle} passes ${found.map((item) => item.label).join(" and ")} in one row of the route map`,
      );
    }
    return found.length === 0
      ? null
      : station(
          found[0].label,
          found[0].label,
          found[0].module,
          row.kind,
          false,
          1,
        );
  });
  if (
    stops.every((stop, index) => stop == null || ROWS[index].side === SIDES[0])
  ) {
    throw new Error(
      `${product.bundle} reaches no module of the ${SIDES[1].label} on the route map`,
    );
  }
  return stops;
}

function outsideStops(product, model) {
  const stops = [];
  for (const stop of product.stops) {
    const first = stops.length;
    if ((stop.module == null) === (stop.own == null)) {
      throw new Error(
        `${product.label}: each stop in PRODUCTS names either a module or its own part`,
      );
    }
    if (stop.module != null && stop.rows !== 1) {
      throw new Error(
        `${product.label}: the stop ${stop.module} must cover one row`,
      );
    }
    if (stop.own != null && !(Number.isInteger(stop.rows) && stop.rows >= 1)) {
      throw new Error(
        `${product.label}: its own part ${stop.own} must cover a whole number of rows, one or more`,
      );
    }
    const covered = ROWS.slice(first, first + stop.rows);
    if (covered.length !== stop.rows) {
      throw new Error(
        `${product.label} has more stops than the route map has rows`,
      );
    }
    if (covered.some((row) => row.side !== covered[0].side)) {
      throw new Error(
        `${product.label}: its own part ${stop.own} crosses from the ${SIDES[0].label} to the ${SIDES[1].label}`,
      );
    }
    if (stop.module != null) {
      const [name, ...subpath] = stop.module.split("/");
      const item = model.entryOf(
        name,
        subpath.length === 0 ? MAIN_ENTRY : `./${subpath.join("/")}`,
      );
      if (item == null) {
        throw new Error(
          `${product.label} passes ${stop.module}, which no module has`,
        );
      }
      if (covered[0].kind !== "adapter" && item.key !== MAIN_ENTRY) {
        throw new Error(
          `${product.label} passes ${stop.module} in row ${first + 1} of the route map: name the module ${item.module}, not one of its entry points`,
        );
      }
      if (!fitsRow(model, item, covered[0])) {
        throw new Error(
          `${product.label} passes ${stop.module} in row ${first + 1} of the route map, which holds ${rowName(covered[0])}`,
        );
      }
      stops.push(
        station(item.label, item.label, item.module, covered[0].kind, false, 1),
      );
      continue;
    }
    const own = station(
      `${product.label} ${stop.own}`,
      stop.own,
      null,
      stop.rows === 1 ? covered[0].kind : MIXED,
      true,
      stop.rows,
    );
    stops.push(...covered.map(() => own));
  }
  if (stops.length !== ROWS.length) {
    throw new Error(
      `${product.label} must cover the ${ROWS.length} rows of the route map`,
    );
  }
  return stops;
}

function routesOf(model, modules) {
  return PRODUCTS.map((product) => {
    if (product.bundle == null) {
      return {
        product,
        stops: outsideStops(product, model),
        end: {
          key: `${product.label} ${product.end}`,
          label: product.end,
          kind: "own",
        },
      };
    }
    const stops = bundleStops(product, model, modules);
    const last = stops.at(-1);
    const external = last == null ? null : model.externalOf(last.module);
    return {
      product,
      stops,
      end:
        external == null
          ? { key: MEMORY, label: MEMORY, kind: "none" }
          : { key: external.label, label: external.label, kind: "external" },
    };
  });
}

function textWidth(text, weight) {
  let units = 0;
  for (const character of text) {
    if (character.codePointAt(0) > LAST_ASCII) units += TEXT_UNITS.wide;
    else if (/[A-Z0-9]/.test(character)) units += TEXT_UNITS.capital;
    else if (/[-/ .()]/.test(character)) units += TEXT_UNITS.thin;
    else units += TEXT_UNITS.narrow;
  }
  return units * MAP.fontSize * weight;
}

function labelLines(label, room) {
  if (textWidth(label, TEXT_UNITS.bold) <= room) return [label];
  const slash = label.indexOf("/");
  const splits =
    slash > 0
      ? [slash]
      : [...label].flatMap((character, index) =>
          character === "-" && index < label.length - 1 ? [index + 1] : [],
        );
  if (splits.length === 0) return [label];
  const widest = (split) =>
    Math.max(
      textWidth(label.slice(0, split), TEXT_UNITS.bold),
      textWidth(label.slice(split), TEXT_UNITS.bold),
    );
  const split = splits.reduce((best, next) =>
    widest(next) < widest(best) ? next : best,
  );
  return [label.slice(0, split), label.slice(split)];
}

function groupsOf(routes, level) {
  const groups = [];
  routes.forEach((route, line) => {
    const stop = level === ROWS.length ? route.end : route.stops[level];
    if (stop == null) return;
    const last = groups.at(-1);
    if (last?.stop.key === stop.key && last.lines.at(-1) === line - 1) {
      last.lines.push(line);
      return;
    }
    if (groups.some((group) => group.stop.key === stop.key)) {
      throw new Error(
        `${stop.label} serves products that are not side by side on the route map: reorder PRODUCTS in scripts/dependency-graph-page.mjs`,
      );
    }
    groups.push({ stop, lines: [line] });
  });
  return groups;
}

function columnX(line) {
  return (
    MAP.contentLeft +
    MAP.columnWidth / 2 +
    line * (MAP.columnWidth + MAP.columnGap)
  );
}

function levelYs() {
  const sideStarts = SIDES.map((_, index) => 1 + index * ROW_KINDS.length);
  const ys = [MAP.productY];
  for (let level = 1; level <= ROWS.length + 1; level += 1) {
    ys.push(
      ys[level - 1] +
        MAP.rowGap +
        (sideStarts.includes(level) ? MAP.sideHeaderGap : 0),
    );
  }
  return { ys, sideStarts };
}

function toneOf(kind) {
  return ` style="--tone: var(--${kind === MIXED ? "bundle" : kind})"`;
}

function texts(x, y, lines, className) {
  return lines
    .map(
      (line, index) =>
        `<text x="${x}" y="${y + (index - (lines.length - 1) / 2) * MAP.textLineHeight}" class="${className}">${escapeHtml(line)}</text>`,
    )
    .join("");
}

function chipOf(group, level, ys) {
  const left = columnX(group.lines[0]) - MAP.columnWidth / 2;
  const width =
    columnX(group.lines.at(-1)) - columnX(group.lines[0]) + MAP.columnWidth;
  const top = ys[level] - MAP.chipHeight / 2;
  const bottom = ys[level + group.stop.rows - 1] + MAP.chipHeight / 2;
  const own = group.stop.own ? " own" : "";
  const tone = group.stop.own ? toneOf(group.stop.kind) : "";
  const kind = group.stop.kind === MIXED ? "" : ` ${group.stop.kind}`;
  return `<rect x="${left}" y="${top}" width="${width}" height="${bottom - top}" rx="${MAP.chipRadius}" class="route-chip${kind}${own}"${tone}/>${texts(left + width / 2, (top + bottom) / 2, labelLines(group.stop.label, width - 2 * MAP.textPad), `route-text${kind}${own}`)}`;
}

function terminalOf(group, y) {
  const first = columnX(group.lines[0]);
  const last = columnX(group.lines.at(-1));
  const radius = MAP.terminalRadius;
  const kind = group.stop.kind;
  const tone = kind === "own" ? toneOf("adapter") : "";
  const shape =
    group.lines.length === 1
      ? `<circle cx="${first}" cy="${y}" r="${radius}" class="route-terminal ${kind}"${tone}/>`
      : `<rect x="${first - radius}" y="${y - radius}" width="${last - first + 2 * radius}" height="${2 * radius}" rx="${radius}" class="route-terminal ${kind}"${tone}/>`;
  return `${shape}<text x="${(first + last) / 2}" y="${y + MAP.endLabelGap}" class="route-end ${kind}">${escapeHtml(group.stop.label)}</text>`;
}

function productChip(product, line) {
  const x = columnX(line);
  const outside = product.bundle == null;
  const own = outside ? " own" : "";
  return `<rect x="${x - MAP.columnWidth / 2}" y="${MAP.productY - MAP.productHeight / 2}" width="${MAP.columnWidth}" height="${MAP.productHeight}" rx="${MAP.chipRadius}" class="route-chip bundle${own}"${outside ? toneOf("bundle") : ""}/><text x="${x}" y="${MAP.productY - MAP.titleAbove}" class="route-text product${own}">${escapeHtml(product.label)}</text><text x="${x}" y="${MAP.productY + MAP.productCodeBelow}" class="route-code${own}">${escapeHtml(product.bundle ?? product.note)}</text>`;
}

function rowLabel(y, kind, names) {
  return `<text x="${MAP.labelX}" y="${y - MAP.titleAbove}" class="route-kind">${escapeHtml(kind)}</text>${
    names == null
      ? ""
      : `<text x="${MAP.labelX}" y="${y + MAP.subtitleBelow}" class="route-pattern">${escapeHtml(names)}</text>`
  }`;
}

function namesOf(row) {
  if (row.kind === "core") return row.side.core;
  if (row.kind === "adapter") return "<外部>-adapter";
  return `${row.side[row.kind]}<${row.kind === "inbound" ? "種類" : "環境"}>`;
}

function legendItems(routes) {
  const outside = PRODUCTS.filter((product) => product.bundle == null).map(
    (product) => product.label,
  );
  const own = `${outside.join("・")}が自前で持つ物 (openkk の外)`;
  const none = `外部につながない (${MEMORY})`;
  return [
    outside.length === 0
      ? null
      : {
          mark: (x, y) =>
            `<rect x="${x}" y="${y - MAP.swatchHeight / 2}" width="${MAP.swatchWidth}" height="${MAP.swatchHeight}" rx="${MAP.swatchRadius}" class="route-chip own"${toneOf("bundle")}/>`,
          markWidth: MAP.swatchWidth,
          text: own,
          spoken: `淡い色で描いた物は、${own}`,
        },
    routes.some((route) => route.end.kind === "none")
      ? {
          mark: (x, y) =>
            `<circle cx="${x + MAP.terminalRadius}" cy="${y}" r="${MAP.terminalRadius}" class="route-terminal none"/>`,
          markWidth: 2 * MAP.terminalRadius,
          text: none,
          spoken: `白抜きの丸は、${none}`,
        }
      : null,
  ].filter((item) => item != null);
}

function legendOf(items, top, width) {
  const limit = width - MAP.margin;
  let x = MAP.contentLeft;
  let y = top;
  const drawn = items.map((item) => {
    const itemWidth =
      item.markWidth +
      MAP.legendTextGap +
      textWidth(item.text, TEXT_UNITS.regular);
    if (x > MAP.contentLeft && x + itemWidth > limit) {
      x = MAP.contentLeft;
      y += MAP.legendLineHeight;
    }
    const shape = `${item.mark(x, y)}<text x="${x + item.markWidth + MAP.legendTextGap}" y="${y}" class="route-legend">${escapeHtml(item.text)}</text>`;
    x = Math.round(x + itemWidth + MAP.legendItemGap);
    return shape;
  });
  return { svg: drawn.join(""), bottom: y };
}

function routeSvg(model, modules, standalone) {
  const routes = routesOf(model, modules);
  const { ys, sideStarts } = levelYs();
  const endY = ys.at(-1);
  const width = columnX(routes.length - 1) + MAP.columnWidth / 2 + MAP.margin;
  const items = legendItems(routes);
  const legend = legendOf(items, endY + MAP.endLabelGap + MAP.legendGap, width);
  const height = legend.bottom + MAP.bottom;
  const sides = SIDES.map((side, index) => {
    const ruleY =
      ys[sideStarts[index]] - MAP.chipHeight / 2 - MAP.sideRuleAbove;
    return `<line x1="${MAP.labelX}" y1="${ruleY}" x2="${width - MAP.margin}" y2="${ruleY}" class="route-rule"/><text x="${MAP.labelX}" y="${ruleY + MAP.sideLabelBelowRule}" class="route-side">${escapeHtml(side.label)}</text>`;
  }).join("");
  const labels = [
    rowLabel(ys[0], KINDS.bundle, "bundle-<名前>"),
    ...ROWS.map((row, index) =>
      rowLabel(ys[index + 1], KINDS[row.kind], namesOf(row)),
    ),
    rowLabel(endY, "帳簿の置き場", null),
  ].join("");
  const paths = routes
    .map(
      (_, line) =>
        `<path d="M${columnX(line)},${MAP.productY + MAP.productHeight / 2} V${endY}" class="route-line route-${line}"/>`,
    )
    .join("");
  const chips = ROWS.flatMap((_, row) => {
    const above = row === 0 ? [] : groupsOf(routes, row - 1);
    return groupsOf(routes, row)
      .filter(
        (group) =>
          !(
            group.stop.rows > 1 &&
            above.some((other) => other.stop.key === group.stop.key)
          ),
      )
      .map((group) => chipOf(group, row + 1, ys));
  }).join("");
  const products = routes
    .map((route, line) => productChip(route.product, line))
    .join("");
  const terminals = groupsOf(routes, ROWS.length)
    .map((group) => terminalOf(group, endY))
    .join("");
  const caption = escapeHtml(
    `${[
      "製品ごとに 1 列で、上の製品から下の帳簿の置き場まで、呼ばれる順に通るモジュールを縦の線で描いた図",
      ...items.map((item) => item.spoken),
    ].join("。")}。`,
  );
  const head = standalone
    ? `<svg xmlns="http://www.w3.org/2000/svg" class="route" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${caption}"><title>${caption}</title><style>${ROUTE_VARIABLES}${ROUTE_STYLE}${STANDALONE_STYLE}</style><rect width="${width}" height="${height}" rx="${MAP.paperRadius}" class="route-paper"/>`
    : `<svg class="route" viewBox="0 0 ${width} ${height}" role="img" aria-label="${caption}">`;
  return `${head}${sides}${labels}${paths}${chips}${products}${terminals}${legend.svg}</svg>`;
}

function code(text) {
  return { code: text };
}

function sentenceOf(names, rest) {
  return [
    ...names.flatMap((name, index) =>
      index === 0 ? [code(name)] : ["・", code(name)],
    ),
    rest,
  ];
}

function isHalfWidth(character) {
  return (
    character != null &&
    character !== " " &&
    character.codePointAt(0) <= LAST_ASCII
  );
}

function isJapaneseLetter(character) {
  return (
    character != null &&
    character.codePointAt(0) > LAST_ASCII &&
    !JAPANESE_PUNCTUATION.includes(character)
  );
}

function joined(...parts) {
  return parts.reduce((text, part) => {
    const left = text.at(-1);
    const right = part[0];
    const spaced =
      (isHalfWidth(left) && isJapaneseLetter(right)) ||
      (isJapaneseLetter(left) && isHalfWidth(right));
    return `${text}${spaced ? " " : ""}${part}`;
  });
}

function notesOf(model, modules, ports) {
  const front = SIDES[0];
  const summaries = (label, definedBy) =>
    ports
      .filter(
        (port) =>
          port.implementedBy.includes(label) &&
          (definedBy == null || port.definedBy === definedBy),
      )
      .map((port) => port.summary)
      .join("・");
  const adapterRows = ROWS.filter((row) => row.kind === "adapter");
  const backRow = adapterRows.find((row) => row.side === SIDES[1]);
  const offRoute = model
    .adapterEntries()
    .filter((item) => !adapterRows.some((row) => fitsRow(model, item, row)))
    .map((item) => [
      code(item.module),
      ...(item.key === MAIN_ENTRY
        ? [" (エントリポイント ", code(MAIN_ENTRY), ")"]
        : [" のエントリポイント ", code(item.key)]),
      joined(
        " は",
        summaries(item.label, null),
        "をつなぐ。帳簿までの線には入れていない。",
      ),
    ]);
  const doubled = model
    .adapterEntries()
    .filter(
      (item) =>
        fitsRow(model, item, backRow) &&
        summaries(item.label, front.core) !== "",
    )
    .map((item) => [
      code(item.label),
      joined(
        " は、",
        front.label,
        "が使う",
        summaries(item.label, front.core),
        "も受け持つ。製品がつなぐ。",
      ),
    ]);
  const shared = modules
    .filter((module) => module.kind === "shared")
    .map((module) => module.name);
  const users = Object.keys(KINDS)
    .filter((kind) =>
      modules.some(
        (module) =>
          module.kind === kind &&
          [
            ...module.imports,
            ...module.entries.flatMap((entry) => entry.imports),
          ].some((imported) => shared.includes(imported.module)),
      ),
    )
    .map((kind) =>
      kind === "bundle" ? KINDS.bundle : `${KINDS[kind]}のモジュール`,
    );
  const sharedNote =
    shared.length === 0
      ? []
      : [
          [
            `${KINDS.shared} (`,
            ...sentenceOf(
              shared,
              `) は、${users.join(users.length === 2 ? "と" : "・")}が中で使うコードなので、図には出さない。`,
            ),
          ],
        ];
  return [...offRoute, ...doubled, ...sharedNote];
}

function noteHtml(note) {
  return note
    .map((part) =>
      typeof part === "string"
        ? escapeHtml(part)
        : `<code>${escapeHtml(part.code)}</code>`,
    )
    .join("");
}

function noteMarkdown(note) {
  return note
    .map((part) => (typeof part === "string" ? part : `\`${part.code}\``))
    .join("");
}

const ROUTE_VARIABLES = `
:root {
  --paper: #ffffff;
  --ink: #263238;
  --muted: #607d8b;
  --rule: #cfd8dc;
  --runtime: #ffb300;
  --runtime-ink: #3e2723;
  --inbound: #1e88e5;
  --core: #e53935;
  --adapter: #43a047;
  --bundle: #455a64;
  --chip-ink: #ffffff;
${LINE_TONES.map((tone, index) => `  --route-${index}: ${tone.light};`).join("\n")}
}
@media (prefers-color-scheme: dark) {
  :root {
    --paper: #121619;
    --ink: #e3e9ec;
    --muted: #9fb2bc;
    --rule: #37474f;
    --inbound: #1976d2;
    --core: #d32f2f;
    --adapter: #388e3c;
    --bundle: #546e7a;
${LINE_TONES.map((tone, index) => `    --route-${index}: ${tone.dark};`).join("\n")}
    color-scheme: dark;
  }
}
`;

const ROUTE_STYLE = `
.route { font-family: system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif; }
.route-line { fill: none; stroke-width: 4; stroke-linecap: round; }
${LINE_TONES.map((_, index) => `.route-${index} { stroke: var(--route-${index}); }`).join("\n")}
.route-chip.runtime { fill: var(--runtime); }
.route-chip.inbound { fill: var(--inbound); }
.route-chip.core { fill: var(--core); }
.route-chip.adapter { fill: var(--adapter); }
.route-chip.bundle { fill: var(--bundle); }
.route-chip.own { fill: color-mix(in srgb, var(--tone) 18%, var(--paper)); stroke: var(--tone); stroke-width: 1.5; }
.route-text { fill: var(--chip-ink); font-size: 11px; font-weight: 700; text-anchor: middle; dominant-baseline: central; }
.route-text.runtime { fill: var(--runtime-ink); }
.route-text.own { fill: var(--ink); }
.route-text.product { font-size: 12px; }
.route-code { fill: var(--chip-ink); opacity: 0.85; font-size: 9px; text-anchor: middle; dominant-baseline: central; font-family: ui-monospace, "SFMono-Regular", Menlo, monospace; }
.route-code.own { fill: var(--muted); opacity: 1; font-family: inherit; }
.route-kind { fill: var(--ink); font-size: 12px; font-weight: 700; dominant-baseline: central; }
.route-pattern { fill: var(--muted); font-size: 10px; dominant-baseline: central; font-family: ui-monospace, "SFMono-Regular", Menlo, monospace; }
.route-side { fill: var(--muted); font-size: 11px; font-weight: 700; letter-spacing: 0.04em; dominant-baseline: central; }
.route-rule { stroke: var(--rule); stroke-width: 1; }
.route-terminal.external { fill: var(--adapter); }
.route-terminal.own { fill: color-mix(in srgb, var(--tone) 18%, var(--paper)); stroke: var(--tone); stroke-width: 2; }
.route-terminal.none { fill: var(--paper); stroke: var(--muted); stroke-width: 2; }
.route-end { fill: var(--ink); font-size: 12px; font-weight: 700; text-anchor: middle; dominant-baseline: central; }
.route-end.none { fill: var(--muted); }
.route-legend { fill: var(--muted); font-size: 11px; dominant-baseline: central; }
`;

const STANDALONE_STYLE = `
.route-paper { fill: var(--paper); }
`;

const PAGE_STYLE = `${ROUTE_VARIABLES}${ROUTE_STYLE}
.graph { display: grid; gap: 0.75rem; color: var(--ink); }
.graph h2 { font-size: 1rem; font-weight: 700; text-wrap: balance; }
.graph .lead, .graph .notes { font-size: 0.8125rem; color: var(--muted); line-height: 1.7; }
.graph .notes { padding-inline-start: 1.25rem; }
.graph .notes code { font-family: ui-monospace, "SFMono-Regular", Menlo, monospace; font-size: 0.75rem; }
.graph .scroll { overflow-x: auto; }
.graph .route { display: block; width: 100%; min-width: 42rem; max-width: 54rem; height: auto; margin-inline: auto; }
`;

const LEAD =
  "製品ごとに 1 列で、上の製品から下の帳簿の置き場まで、呼ばれる順に通るモジュールを縦の線で描いた。何列にもまたがるモジュールは、その列の製品が共通して使う。";

function prepared(modules, externals, ports) {
  validate(modules, externals, ports);
  return createModel(modules, externals, ports);
}

export function renderDependencyGraphSvg(modules, externals, ports) {
  return `${routeSvg(prepared(modules, externals, ports), modules, true)}\n`;
}

export function renderDependencyGraphNotes(modules, externals, ports) {
  const model = prepared(modules, externals, ports);
  return notesOf(model, modules, ports)
    .map((note) => `- ${noteMarkdown(note)}`)
    .join("\n");
}

export function renderDependencyGraphPage(modules, externals, ports) {
  const model = prepared(modules, externals, ports);
  const notes = notesOf(model, modules, ports)
    .map((note) => `<li>${noteHtml(note)}</li>`)
    .join("");
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>オープン会計 のモジュール</title>
<style>
* { box-sizing: border-box; margin: 0; padding: 0; }
${PAGE_STYLE}
body { background: var(--paper); color: var(--ink); font-family: system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif; padding-block: 0 1.5rem; padding-inline: 1rem; }
</style>
</head>
<body>
<div class="graph">
<h2>製品ごとの道すじ</h2>
<p class="lead">${escapeHtml(LEAD)}</p>
<div class="scroll">${routeSvg(model, modules, false)}</div>
<ul class="notes">${notes}</ul>
</div>
<script>
function postHeight() {
  window.parent.postMessage({ openkkGraphH: document.documentElement.scrollHeight }, "*");
}
window.addEventListener("load", postHeight);
window.addEventListener("resize", postHeight);
</script>
</body>
</html>
`;
}
