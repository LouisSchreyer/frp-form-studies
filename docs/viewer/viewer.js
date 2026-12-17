// Interactive viewer of forming simulation results, for GitHub Pages.
//
// Loads the files that simulation/NCF/hemisphere_0_90_web.py writes to data/<case>/ and shows the
// plies colored by a field, the tools, an animation over the punch stroke and a section plane that
// cuts the model.
//
// The URL keeps the state, so that a link shows the same: ?case=hemisphere_0_90 (default) or
// thermoforming, field=<key>, frame=<index> (else the frame of the case's manifest, else the last),
// cut=<x|y>,<position in mm>[,flip], and embed in a page.

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

// ---------------------------------------------------------
// Settings
// ---------------------------------------------------------
const PARAMS = new URLSearchParams(location.search);
const CASE = /^[\w-]+$/.test(PARAMS.get("case") ?? "") ? PARAMS.get("case") : "hemisphere_0_90";
const DATA = `data/${CASE}/`;
const FPS = 6; // frames per second at 1x speed
const VIEWS = { iso: [-60, 35], top: [-90, 89.9], front: [-90, 0], side: [0, 0] }; // azimuth, elevation [deg]
const FIT = 0.9; // the views show this share of the half diagonal of the plies, or tools, around their center [-]
const FOV = 30; // vertical field of view [deg]
// Sequential: one hue, light to dark. Diverging: blue (negative) to gray (0) to red (positive).
const SEQUENTIAL = ["#cce3fd", "#b6d5f8", "#9dc8f7", "#84b9f3", "#6aabf1", "#519ced", "#338ced",
  "#257de0", "#2370cd", "#1b64be", "#1757ac", "#0f4a96", "#0e3d7e"];
const DIVERGING = ["#0e3d7e", "#1757ac", "#2370cd", "#338ced", "#6aabf1", "#9dc8f7", "#cce3fd",
  "#efefef", "#fbd5d0", "#f6b2a9", "#f08b80", "#e8605a", "#d43d3e", "#b32a30", "#8c1c24"];
const TOOL_COLOR = "#7d858f"; // darker than the gray middle of the diverging colors

// ---------------------------------------------------------
// Page
// ---------------------------------------------------------
const $ = (id) => document.getElementById(id);
const viewport = $("viewport");
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const dark = matchMedia("(prefers-color-scheme: dark)");

function fmt(v) {
  // Number with about 3 significant digits.
  if (!Number.isFinite(v)) return "–";
  const a = Math.abs(v);
  if (a === 0) return "0";
  if (a >= 1e4 || a < 1e-3) return v.toExponential(2);
  return String(+v.toPrecision(3));
}

function suffix(field) {
  // Unit after a value, none for dimensionless fields.
  return field.unit === "–" ? "" : ` ${field.unit}`;
}

async function bin(name) {
  const r = await fetch(DATA + name);
  if (!r.ok) throw new Error(`${DATA + name}: HTTP ${r.status}`);
  return r.arrayBuffer();
}

function lut(stops, n = 256) {
  // n colors interpolated in sRGB between the hex stops: linear RGB for three.js (Float32Array).
  const rgb = stops.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255));
  const out = new Float32Array(3 * n), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * (stops.length - 1), k = Math.min(Math.floor(x), stops.length - 2), f = x - k;
    const [r, g, b] = [0, 1, 2].map((j) => rgb[k][j] + f * (rgb[k + 1][j] - rgb[k][j]));
    c.setRGB(r, g, b, THREE.SRGBColorSpace);
    out.set([c.r, c.g, c.b], 3 * i);
  }
  return out;
}
const LUTS = { sequential: lut(SEQUENTIAL), diverging: lut(DIVERGING) };
const GRADIENTS = {
  sequential: `linear-gradient(90deg, ${SEQUENTIAL.join(", ")})`,
  diverging: `linear-gradient(90deg, ${DIVERGING.join(", ")})`,
};

// ---------------------------------------------------------
// Scene
// ---------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.localClippingEnabled = true;
viewport.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(FOV, 1, 10, 10000); // near plane far enough for depth precision
camera.up.set(0, 0, 1);
scene.add(camera);
scene.add(new THREE.AmbientLight(0xffffff, 0.55 * Math.PI));
const headlight = new THREE.DirectionalLight(0xffffff, 0.5 * Math.PI);
headlight.position.set(0.4, 0.6, 1); // relative to the camera: shading follows the view
camera.add(headlight);

const controls = new OrbitControls(camera, renderer.domElement);
controls.minDistance = 40; // in front of the near plane
controls.addEventListener("change", render);
if (PARAMS.has("embed")) {
  // Embedded in a page: the wheel scrolls the page, and zooms only after a click into the view
  // until the pointer leaves it.
  const zoom = (on) => {
    controls.enableZoom = on;
    $("zoom-hint").hidden = on;
  };
  zoom(false);
  renderer.domElement.addEventListener("pointerdown", () => zoom(true));
  renderer.domElement.addEventListener("pointerleave", () => zoom(false));
}

const plane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 1e6); // far away while not cutting
const clipping = [plane];

// Coordinate system in the lower right corner: arrows along x, y and z in the colors of the
// rendered images, turned with the camera and drawn over the scene.
const CSYS_COLORS = ["#bf4d40", "#4d994d", "#4066bf"]; // x, y, z
const CSYS_SIZE = 130; // side of the square it is drawn in [px]
const CSYS_MARGIN = 6; // space to the corner of the view [px]
const axesScene = new THREE.Scene();
const axesCamera = new THREE.OrthographicCamera(-1.35, 1.35, 1.35, -1.35, 0.1, 10);
for (const [i, color] of CSYS_COLORS.entries()) {
  const material = new THREE.MeshBasicMaterial({ color });
  const axis = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.75, 12), material);
  shaft.position.y = 0.375;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.25, 16), material);
  head.position.y = 0.875;
  axis.add(shaft, head);
  const direction = new THREE.Vector3().setComponent(i, 1);
  axis.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction); // cylinders are along y
  const text = document.createElement("canvas");
  text.width = text.height = 64;
  const ctx = text.getContext("2d");
  ctx.font = "44px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("xyz"[i], 32, 30);
  const texture = new THREE.CanvasTexture(text);
  texture.colorSpace = THREE.SRGBColorSpace;
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false }));
  label.scale.setScalar(0.55);
  label.position.copy(direction).multiplyScalar(1.13);
  axesScene.add(axis, label);
}

function renderAxes() {
  axesCamera.quaternion.copy(camera.quaternion);
  axesCamera.position.copy(camera.position).sub(controls.target).setLength(5);
  const w = viewport.clientWidth, x = w - CSYS_SIZE - CSYS_MARGIN;
  renderer.autoClear = false;
  renderer.clearDepth();
  renderer.setScissorTest(true);
  renderer.setScissor(x, CSYS_MARGIN, CSYS_SIZE, CSYS_SIZE);
  renderer.setViewport(x, CSYS_MARGIN, CSYS_SIZE, CSYS_SIZE);
  renderer.render(axesScene, axesCamera);
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, w, viewport.clientHeight);
  renderer.autoClear = true;
}

let needsRender = false;
function render() {
  if (needsRender) return;
  needsRender = true;
  requestAnimationFrame(() => {
    needsRender = false;
    renderer.render(scene, camera);
    renderAxes();
  });
}

function setView(name) {
  const [az, el] = VIEWS[name].map((d) => THREE.MathUtils.degToRad(d));
  const { center, plies, tools } = state.bounds;
  const radius = FIT * (state.tools.some((t) => t.mesh.visible) ? tools : plies);
  const distance = radius / Math.sin(THREE.MathUtils.degToRad(FOV / 2));
  const dir = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el));
  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(dir, distance);
  controls.update();
  render();
}

function resize() {
  const { clientWidth: w, clientHeight: h } = viewport;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(h, 1);
  camera.updateProjectionMatrix();
  render();
}

// ---------------------------------------------------------
// State
// ---------------------------------------------------------
const state = {
  manifest: null,
  plies: [],
  tools: [],
  field: null,
  range: [0, 1],
  frame: 0,
  playing: false,
  speed: 1,
  cut: { on: false, axis: "x", pos: 0, flip: false },
  bounds: null, // center of the plies over all frames, half diagonals of the plies and tools [mm]
};

// ---------------------------------------------------------
// Plies and tools
// ---------------------------------------------------------
function makePly(info, tri, points) {
  const m = info.cells;
  const geo = new THREE.BufferGeometry();
  for (const name of ["position", "normal", "color"]) {
    geo.setAttribute(name, new THREE.BufferAttribute(new Float32Array(9 * m), 3).setUsage(THREE.DynamicDrawUsage));
  }
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({
    vertexColors: true, side: THREE.DoubleSide, clippingPlanes: clipping,
  }));
  scene.add(mesh);

  return { info, tri, points, mesh, nodeNormals: new Float32Array(3 * info.nodes), values: {} };
}

function updatePlyGeometry(p, f) {
  const { tri, points: P, nodeNormals: N, mesh } = p;
  const n = p.info.nodes, m = p.info.cells, o = 3 * n * f;
  N.fill(0);
  for (let c = 0; c < m; c++) { // area-weighted node normals
    const a = o + 3 * tri[3 * c], b = o + 3 * tri[3 * c + 1], d = o + 3 * tri[3 * c + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[d] - P[a], vy = P[d + 1] - P[a + 1], vz = P[d + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) {
      const i = 3 * tri[3 * c + k];
      N[i] += nx; N[i + 1] += ny; N[i + 2] += nz;
    }
  }
  for (let i = 0; i < 3 * n; i += 3) {
    const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
    N[i] /= l; N[i + 1] /= l; N[i + 2] /= l;
  }
  const pos = mesh.geometry.attributes.position, nor = mesh.geometry.attributes.normal;
  for (let c = 0; c < m; c++) {
    for (let k = 0; k < 3; k++) {
      const node = tri[3 * c + k], j = 9 * c + 3 * k;
      for (let x = 0; x < 3; x++) {
        pos.array[j + x] = P[o + 3 * node + x];
        nor.array[j + x] = N[3 * node + x];
      }
    }
  }
  pos.needsUpdate = nor.needsUpdate = true;
  mesh.geometry.computeBoundingSphere();
}

function valueAt(p, f, cell, corner) {
  // Field value of ply p in frame f at a corner (0-2) of a cell.
  const field = state.field, v = p.values[field.key];
  if (!v) return NaN;
  return field.location === "cell" ? v[f * p.info.cells + cell] : v[f * p.info.nodes + p.tri[3 * cell + corner]];
}

function colorPosition(v) {
  // Position 0-1 of the value v on the colors of the field over the color range. Diverging
  // colors keep 0 at the gray middle, each side scaled to its end of the range.
  const [lo, hi] = state.range;
  let t = (v - lo) / (hi - lo || 1);
  if (state.field.scale === "diverging" && lo < 0 && hi > 0) t = v < 0 ? 0.5 - (0.5 * v) / lo : 0.5 + (0.5 * v) / hi;
  return Math.min(Math.max(t, 0), 1);
}

function updatePlyColors(p, f) {
  const col = p.mesh.geometry.attributes.color, table = LUTS[state.field.scale];
  for (let c = 0; c < p.info.cells; c++) {
    for (let k = 0; k < 3; k++) {
      const t = colorPosition(valueAt(p, f, c, k));
      const i = 3 * Math.round(t * 255);
      col.array.set([table[i], table[i + 1], table[i + 2]], 9 * c + 3 * k);
    }
  }
  col.needsUpdate = true;
}

function makeTool(info, buffer) {
  const points = new Float32Array(buffer, 0, 3 * info.nodes);
  const tri = new Uint32Array(buffer, 12 * info.nodes, 3 * info.cells);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(points, 3));
  geo.setIndex(new THREE.BufferAttribute(tri, 1));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({
    color: TOOL_COLOR, side: THREE.DoubleSide, flatShading: true, clippingPlanes: clipping,
  }));
  mesh.visible = false;
  scene.add(mesh);
  return { info, points, tri, mesh };
}

// ---------------------------------------------------------
// Section
// ---------------------------------------------------------
const sectionLine = new THREE.LineSegments(
  new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x191919 }));
sectionLine.renderOrder = 1;
scene.add(sectionLine);

function updatePlane() {
  const { on, axis, pos, flip } = state.cut;
  const n = new THREE.Vector3(axis === "x" ? 1 : 0, axis === "y" ? 1 : 0, 0);
  if (!flip) n.negate(); // keep the side below the position along the axis
  plane.set(n, on ? (flip ? -pos : pos) : 1e6);
  writeUrl();
}

let urlTimer = 0;
function writeUrl() {
  // Keep the state in the URL, at most every 300 ms (browsers limit the rate of replaceState).
  clearTimeout(urlTimer);
  urlTimer = setTimeout(() => {
    if (!state.field) return;
    const q = new URLSearchParams({ case: CASE }); // always named, also the default
    if (PARAMS.has("embed")) q.set("embed", "");
    q.set("field", state.field.key);
    q.set("frame", state.frame);
    const { on, axis, pos, flip } = state.cut;
    if (on) q.set("cut", [axis, pos, ...(flip ? ["flip"] : [])].join(","));
    else q.delete("cut");
    history.replaceState(null, "", `?${q}`);
  }, 300);
}

function readUrl() {
  // Field, frame and section from the URL, where given and valid.
  const m = state.manifest;
  const field = m.fields.find((f) => f.key === PARAMS.get("field")) ?? m.fields[0];
  const frame = Number.parseInt(PARAMS.get("frame"), 10);
  const last = m.frames.length - 1;
  state.frame = Number.isInteger(frame) ? Math.min(Math.max(frame, 0), last) : (m.start ?? last);
  const [axis, pos, flip] = (PARAMS.get("cut") ?? "").split(",");
  if ((axis === "x" || axis === "y") && Number.isFinite(+pos)) {
    Object.assign(state.cut, { on: true, axis, pos: Math.round(+pos), flip: flip === "flip" });
    $("cut").checked = true;
    $("cut-controls").disabled = false;
    for (const b of document.querySelectorAll("[data-axis]")) b.setAttribute("aria-pressed", String(b.dataset.axis === axis));
    $("flip").checked = state.cut.flip;
    $("cut-pos").value = state.cut.pos;
    $("cut-pos-out").textContent = `${state.cut.pos} mm`;
    updatePlane();
  }
  $("field").value = field.key;
  return field.key;
}

function cutMesh(P, o, tri, cells, out) {
  // End points (x, y, z) of the segments in which the section plane cuts the triangles, from the
  // node positions P at offset o, appended to out.
  const a = state.cut.axis === "x" ? 0 : 1, pos = state.cut.pos;
  const d = [0, 0, 0], q = [0, 0, 0];
  for (let c = 0; c < cells; c++) {
    let above = 0;
    for (let k = 0; k < 3; k++) {
      q[k] = o + 3 * tri[3 * c + k];
      d[k] = P[q[k] + a] - pos;
      if (d[k] >= 0) above++;
    }
    if (above === 0 || above === 3) continue;
    for (let k = 0; k < 3; k++) {
      const j = (k + 1) % 3;
      if ((d[k] >= 0) === (d[j] >= 0)) continue;
      const t = d[k] / (d[k] - d[j]);
      for (let i = 0; i < 3; i++) out.push(P[q[k] + i] + t * (P[q[j] + i] - P[q[k] + i]));
    }
  }
}

function updateSection() {
  // The line in which the section plane cuts the visible plies.
  sectionLine.visible = state.cut.on;
  if (!state.cut.on) return;
  const line = [];
  for (const p of state.plies) {
    if (p.mesh.visible) cutMesh(p.points, 3 * p.info.nodes * state.frame, p.tri, p.info.cells, line);
  }
  sectionLine.geometry.setAttribute("position", new THREE.Float32BufferAttribute(line, 3));
  sectionLine.material.color.set(css("--ink"));
}

// ---------------------------------------------------------
// Updates
// ---------------------------------------------------------
function showFrame(f) {
  state.frame = f;
  for (const p of state.plies) {
    updatePlyGeometry(p, f);
    updatePlyColors(p, f);
  }
  for (const t of state.tools) t.mesh.position.set(...t.info.offsets[f]);
  const { t, stroke } = state.manifest.frames[f];
  $("frame").value = f;
  $("frame-out").textContent = `t = ${t.toFixed(3)} s · stroke ${stroke.toFixed(1)} mm (${Math.round((100 * stroke) / state.manifest.stroke)} %)`;
  updateSection();
  render();
  if (!state.playing) writeUrl();
}

function updateLegend() {
  const field = state.field, [lo, hi] = state.range;
  $("legend").hidden = false;
  $("legend-name").textContent = `${field.label} [${field.unit}]`;
  $("legend-where").textContent = field.location === "cell"
    ? "one value per element, drawn flat"
    : "one value per node, interpolated";
  $("legend-bar").style.background = GRADIENTS[field.scale];
  const ticks = [lo, ...(lo < 0 && hi > 0 && field.scale === "diverging" ? [0] : []), hi];
  $("legend-ticks").innerHTML = ticks
    .map((v) => `<span style="left:${colorPosition(v) * 100}%">${fmt(v)}</span>`)
    .join("");
  $("min").value = +lo.toPrecision(4);
  $("max").value = +hi.toPrecision(4);
  $("field-note").textContent = `Over all frames and plies: ${fmt(field.lo)} to ${fmt(field.hi)}${suffix(field)}. Values outside the color range take the end colors.${field.scale === "diverging" ? " 0 stays at the gray middle." : ""}`;
}

function setRange(lo, hi) {
  if (!(hi > lo)) return updateLegend();
  state.range = [lo, hi];
  updateLegend();
  for (const p of state.plies) updatePlyColors(p, state.frame);
  render();
}

async function setField(key) {
  const field = state.manifest.fields.find((x) => x.key === key);
  $("status").textContent = "Loading field…";
  $("status").hidden = false;
  await Promise.all(state.plies.map(async (p) => {
    if (p.values[key]) return;
    const q = new Uint16Array(await bin(`${p.info.name}_${key}.bin`));
    const v = new Float32Array(q.length), step = (field.hi - field.lo) / 65535;
    for (let i = 0; i < q.length; i++) v[i] = field.lo + q[i] * step;
    p.values[key] = v;
  }));
  $("status").hidden = true;
  state.field = field;
  $("tip").hidden = true; // its value is of the previous field
  state.range = [...field.range];
  updateLegend();
  showFrame(state.frame);
}

// ---------------------------------------------------------
// Playback
// ---------------------------------------------------------
let last = 0, carry = 0;
function tick(now) {
  if (!state.playing) return;
  carry += ((now - last) / 1000) * FPS * state.speed;
  last = now;
  if (carry >= 1) {
    const steps = Math.floor(carry);
    carry -= steps;
    showFrame((state.frame + steps) % state.manifest.frames.length);
  }
  requestAnimationFrame(tick);
}

function setPlaying(on) {
  state.playing = on;
  $("play").textContent = on ? "❚❚" : "▶";
  $("play").setAttribute("aria-label", on ? "Pause" : "Play");
  if (on) {
    if (state.frame === state.manifest.frames.length - 1) showFrame(0);
    last = performance.now();
    carry = 0;
    requestAnimationFrame(tick);
  } else writeUrl();
}

// ---------------------------------------------------------
// Hover on the plies
// ---------------------------------------------------------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let hoverQueued = false, lastEvent = null;

function hover() {
  hoverQueued = false;
  const tip = $("tip"), e = lastEvent;
  if (!e || e.buttons || !state.field) {
    tip.hidden = true;
    return;
  }
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const meshes = state.plies.filter((p) => p.mesh.visible).map((p) => p.mesh);
  const hit = raycaster.intersectObjects(meshes, false).find((h) => plane.distanceToPoint(h.point) >= 0);
  if (!hit) {
    tip.hidden = true;
    return;
  }
  const p = state.plies.find((x) => x.mesh === hit.object), c = hit.faceIndex;
  let v;
  if (state.field.location === "cell") v = valueAt(p, state.frame, c, 0);
  else { // barycentric interpolation of the node values
    const w = hit.barycoord ?? new THREE.Vector3(1 / 3, 1 / 3, 1 / 3);
    v = [w.x, w.y, w.z].reduce((sum, wk, k) => sum + wk * valueAt(p, state.frame, c, k), 0);
  }
  const { x, y, z } = hit.point;
  tip.innerHTML = `<b>${p.info.label}</b><br>${state.field.label}: ${fmt(v)}${suffix(state.field)}<br>`
    + `<span style="color:var(--ink-2)">x ${fmt(x)}, y ${fmt(y)}, z ${fmt(z)} mm</span>`;
  tip.hidden = false;
  const vx = e.clientX - viewport.getBoundingClientRect().left, vy = e.clientY - viewport.getBoundingClientRect().top;
  const flipX = vx + tip.offsetWidth + 24 > viewport.clientWidth;
  tip.style.left = `${flipX ? vx - tip.offsetWidth - 14 : vx + 14}px`;
  tip.style.top = `${Math.max(vy - tip.offsetHeight - 10, 4)}px`;
}

renderer.domElement.addEventListener("pointermove", (e) => {
  lastEvent = e;
  if (!hoverQueued) {
    hoverQueued = true;
    requestAnimationFrame(hover);
  }
});
renderer.domElement.addEventListener("pointerleave", () => { lastEvent = null; $("tip").hidden = true; });
renderer.domElement.addEventListener("pointerdown", () => { $("tip").hidden = true; });

// ---------------------------------------------------------
// Controls
// ---------------------------------------------------------
function buildControls() {
  const m = state.manifest;
  $("field").innerHTML = m.fields.map((f) => `<option value="${f.key}">${f.label} [${f.unit}]</option>`).join("");
  $("field").addEventListener("change", (e) => setField(e.target.value));
  $("min").addEventListener("change", () => setRange(+$("min").value, state.range[1]));
  $("max").addEventListener("change", () => setRange(state.range[0], +$("max").value));
  $("reset").addEventListener("click", () => setRange(...state.field.range));

  const parts = $("parts");
  const check = (label, swatch, checked, onChange) => {
    const row = document.createElement("label");
    row.innerHTML = `<input type="checkbox" ${checked ? "checked" : ""}><span class="swatch" style="background:${swatch}"></span>${label}`;
    row.querySelector("input").addEventListener("change", (e) => onChange(e.target.checked));
    parts.append(row);
  };
  for (const p of state.plies) {
    check(p.info.label, p.info.color, true, (on) => {
      p.mesh.visible = on;
      updateSection(); render();
    });
  }
  for (const t of state.tools) {
    check(t.info.label, TOOL_COLOR, false, (on) => { t.mesh.visible = on; render(); });
  }

  $("cut").addEventListener("change", (e) => {
    state.cut.on = e.target.checked;
    $("cut-controls").disabled = !state.cut.on;
    updatePlane(); updateSection(); render();
  });
  for (const b of document.querySelectorAll("[data-axis]")) {
    b.addEventListener("click", () => {
      state.cut.axis = b.dataset.axis;
      for (const o of document.querySelectorAll("[data-axis]")) o.setAttribute("aria-pressed", String(o === b));
      updatePlane(); updateSection(); render();
    });
  }
  $("flip").addEventListener("change", (e) => {
    state.cut.flip = e.target.checked;
    updatePlane(); render();
  });
  $("cut-pos").addEventListener("input", (e) => {
    state.cut.pos = +e.target.value;
    $("cut-pos-out").textContent = `${state.cut.pos} mm`;
    updatePlane(); updateSection(); render();
  });
  for (const b of document.querySelectorAll("[data-view]")) b.addEventListener("click", () => setView(b.dataset.view));

  $("frame").max = m.frames.length - 1;
  $("frame").addEventListener("input", (e) => { setPlaying(false); showFrame(+e.target.value); });
  $("play").addEventListener("click", () => setPlaying(!state.playing));
  $("speed").addEventListener("change", (e) => { state.speed = +e.target.value; });
  addEventListener("keydown", (e) => {
    if (e.target.closest("input, select, textarea")) return;
    if (e.key === " ") { e.preventDefault(); setPlaying(!state.playing); }
    else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      setPlaying(false);
      const n = m.frames.length, step = e.key === "ArrowRight" ? 1 : -1;
      showFrame((state.frame + step + n) % n);
    }
  });
  dark.addEventListener("change", () => { updateSection(); render(); });
  new ResizeObserver(resize).observe(viewport);
}

// ---------------------------------------------------------
// Start
// ---------------------------------------------------------
async function main() {
  const m = await (await fetch(DATA + "manifest.json")).json();
  state.manifest = m;
  document.title = m.title;
  $("title").textContent = m.title;
  state.plies = await Promise.all(m.plies.map(async (info) => {
    const [tri, points] = await Promise.all([bin(`${info.name}_mesh.bin`), bin(`${info.name}_points.bin`)]);
    return makePly(info, new Uint32Array(tri), new Float32Array(points));
  }));
  state.tools = await Promise.all(m.tools.map(async (info) => makeTool(info, await bin(`${info.name}.bin`))));

  // Bounds of the plies over all frames and of the tools in all their positions: views and the
  // range of the section plane
  const plyBox = new THREE.Box3(), toolBox = new THREE.Box3(), at = new THREE.Vector3();
  for (const p of state.plies) {
    for (let i = 0; i < p.points.length; i += 3) plyBox.expandByPoint(at.fromArray(p.points, i));
  }
  for (const t of state.tools) {
    t.mesh.geometry.computeBoundingBox();
    for (const offset of t.info.offsets) {
      toolBox.union(t.mesh.geometry.boundingBox.clone().translate(at.fromArray(offset)));
    }
  }
  const half = (box) => box.getSize(new THREE.Vector3()).length() / 2;
  state.bounds = { center: plyBox.getCenter(new THREE.Vector3()), plies: half(plyBox), tools: half(toolBox.union(plyBox)) };
  $("cut-pos").min = Math.floor(Math.min(plyBox.min.x, plyBox.min.y));
  $("cut-pos").max = Math.ceil(Math.max(plyBox.max.x, plyBox.max.y));

  buildControls();
  await setField(readUrl());
  setView("iso");
  resize();
}

main().catch((err) => {
  console.error(err);
  $("status").hidden = false;
  $("status").textContent = location.protocol === "file:"
    ? "The viewer loads its data over HTTP. In the repository root, run .venv/bin/python -m http.server -d docs and open http://localhost:8000/viewer/."
    : `Could not load the results: ${err.message}`;
});
